-- PostgreSQL. Back up first. Run the complete file once in the ERP database before deploying the updated services.
-- This wraps the backend migration for manual execution. The startup migration is idempotent.
BEGIN;
SET LOCAL lock_timeout='10s';
-- PostgreSQL. Run as one transaction. Safe to reapply on backend startup.
ALTER TABLE students ADD COLUMN IF NOT EXISTS exam_stream text;
ALTER TABLE exam_schedule ADD COLUMN IF NOT EXISTS choice_group text;
ALTER TABLE exam_schedule ADD COLUMN IF NOT EXISTS target_stream text;
ALTER TABLE admit_cards ADD COLUMN IF NOT EXISTS schedule_snapshot jsonb;

CREATE OR REPLACE FUNCTION exam_subject_key(text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT CASE k WHEN 'biology' THEN 'bio' WHEN 'mathematics' THEN 'maths'
  WHEN 'math' THEN 'maths' WHEN 'general hindi' THEN 'gen hindi' ELSE k END
 FROM (SELECT lower(regexp_replace(btrim($1),'[[:space:]]+',' ','g')) k) t
$$;

-- NULL means automatic. Empty string is an explicit common paper.
CREATE OR REPLACE VIEW exam_papers AS
 SELECT p.*, exam_subject_key(p.subject) AS subject_key,
 CASE WHEN p.choice_group IS NOT NULL THEN nullif(lower(trim(p.choice_group)),'')
 WHEN exam_subject_key(p.subject) IN ('bio','maths') AND EXISTS (
  SELECT 1 FROM exam_schedule other WHERE other.exam_id=p.exam_id
  AND other.choice_group IS NULL AND other.target_stream IS NOT DISTINCT FROM p.target_stream
  AND exam_subject_key(other.subject) IN ('bio','maths')
  AND exam_subject_key(other.subject)<>exam_subject_key(p.subject)
 ) THEN 'bio / maths' END AS effective_group
 FROM exam_schedule p;

CREATE OR REPLACE VIEW exam_roster AS
 SELECT e.id exam_id,s.id student_id,s.section,s.roll_number,u.name student_name,
 lower(trim(coalesce(s.exam_stream,a.stream,''))) AS stream,a.choices
 FROM exams e JOIN students s ON coalesce(s.is_active,true)
 JOIN users u ON u.id=s.user_id
 LEFT JOIN classes c ON c.id=s.class_id
 CROSS JOIN LATERAL (
   SELECT max(ss.stream) AS stream,coalesce(array_agg(DISTINCT exam_subject_key(ss.subject)),ARRAY[]::text[]) choices
   FROM student_subjects ss WHERE ss.student_id=s.id
 ) a
 WHERE (CASE WHEN e.class_id IS NOT NULL THEN e.class_id=s.class_id
 ELSE lower(trim(e.class)) IN (lower(trim(s.class)),lower(trim(c.grade)),lower(trim(c.class_name)),lower(trim('Class '||s.class))) END)
 AND (nullif(trim(e.section),'') IS NULL OR lower(trim(s.section))=lower(trim(e.section)));

CREATE OR REPLACE VIEW exam_applicable AS
 SELECT r.student_id,p.*,p.effective_group IS NULL OR p.subject_key=ANY(r.choices) AS selected
 FROM exam_roster r JOIN exam_papers p ON p.exam_id=r.exam_id
 WHERE p.target_stream IS NULL OR lower(trim(p.target_stream))=r.stream;

CREATE OR REPLACE VIEW exam_card_plan AS
 SELECT r.*,coalesce(s.schedule,'[]'::jsonb) schedule,
 CASE
 WHEN EXISTS (SELECT FROM exam_papers p WHERE p.exam_id=r.exam_id AND NOT p.published)
 THEN 'Publish all date sheet entries'
 WHEN EXISTS (SELECT FROM exam_papers p WHERE p.exam_id=r.exam_id AND p.target_stream IS NOT NULL)
 AND NOT EXISTS (SELECT FROM exam_papers p WHERE p.exam_id=r.exam_id AND lower(trim(p.target_stream))=r.stream)
 THEN 'Select a matching stream'
 WHEN g.invalid IS NOT NULL THEN 'Choose exactly one subject for '||g.invalid
 WHEN s.schedule IS NULL THEN 'No matching papers'
 WHEN s.clash THEN 'Overlapping papers'
 WHEN s.duplicate THEN 'Duplicate subject'
 WHEN EXISTS (SELECT FROM exam_papers p WHERE p.exam_id=r.exam_id AND p.subject_key IN ('bio','maths'))
 AND EXISTS (SELECT FROM unnest(r.choices) k WHERE k IN ('bio','maths')
 AND NOT EXISTS (SELECT FROM exam_applicable p WHERE p.exam_id=r.exam_id AND p.student_id=r.student_id AND p.subject_key=k))
 THEN 'BIO or MATHS assignment does not match this date sheet'
 END AS issue
 FROM exam_roster r
 CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('id',id,'subject',subject,'exam_date',exam_date,
    'start_time',start_time,'end_time',end_time,'room',room,'instructions',instructions)
    ORDER BY exam_date,start_time,id) AS schedule,
    bool_or(start_time < previous_end OR start_time>=end_time) clash,
    count(*)<>count(DISTINCT subject_key) duplicate
  FROM (SELECT p.*,max(end_time) OVER (PARTITION BY exam_date ORDER BY start_time,id
   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) previous_end
   FROM exam_applicable p WHERE p.exam_id=r.exam_id AND p.student_id=r.student_id AND selected AND published) q
 ) s
 LEFT JOIN LATERAL (
  SELECT effective_group invalid FROM exam_applicable p WHERE p.exam_id=r.exam_id AND p.student_id=r.student_id
  AND effective_group IS NOT NULL GROUP BY effective_group HAVING count(*) FILTER(WHERE selected)<>1 LIMIT 1
 ) g ON true;

-- Freeze valid legacy batches at migration time. Never change release or fee status.
UPDATE admit_cards a SET schedule_snapshot=p.schedule FROM exam_card_plan p
 WHERE p.exam_id=a.exam_id AND p.student_id=a.student_id AND p.issue IS NULL
 AND a.schedule_snapshot IS NULL AND EXISTS (SELECT FROM admit_cards b WHERE b.exam_id=a.exam_id AND b.published);

CREATE OR REPLACE VIEW exam_student_papers AS
 SELECT ac.exam_id,ac.student_id,x.* FROM admit_cards ac
 CROSS JOIN LATERAL jsonb_to_recordset(ac.schedule_snapshot) AS x(id int,subject text,exam_date date,start_time time,end_time time,room text,instructions text)
 WHERE ac.schedule_snapshot IS NOT NULL
 UNION ALL
 SELECT p.exam_id,p.student_id,p.id,p.subject,p.exam_date,p.start_time,p.end_time,p.room,p.instructions
 FROM exam_applicable p WHERE p.selected AND p.published
 AND NOT EXISTS (SELECT FROM admit_cards a WHERE a.exam_id=p.exam_id AND a.student_id=p.student_id AND a.schedule_snapshot IS NOT NULL);

CREATE OR REPLACE FUNCTION guard_exam_changes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target integer; current_status text;
BEGIN
 IF TG_TABLE_NAME='exams' THEN
   IF TG_OP='DELETE' THEN
     IF EXISTS (SELECT FROM exam_schedule WHERE exam_id=OLD.id)
       OR EXISTS (SELECT FROM admit_cards WHERE exam_id=OLD.id)
       OR EXISTS (SELECT FROM results WHERE exam_id=OLD.id)
       OR EXISTS (SELECT FROM question_papers WHERE exam_id=OLD.id)
       OR EXISTS (SELECT FROM result_submissions WHERE exam_id=OLD.id)
     THEN RAISE EXCEPTION 'Cannot delete an exam with linked records'; END IF;
     RETURN OLD;
   END IF;
   IF (NEW.class,NEW.section,NEW.academic_year) IS DISTINCT FROM (OLD.class,OLD.section,OLD.academic_year)
      AND (EXISTS (SELECT FROM admit_cards WHERE exam_id=OLD.id) OR EXISTS (SELECT FROM results WHERE exam_id=OLD.id))
   THEN RAISE EXCEPTION 'Cannot move an exam with cards or marks'; END IF;
   IF (NEW.name,NEW.start_date,NEW.end_date,NEW.exam_type) IS NOT DISTINCT FROM (OLD.name,OLD.start_date,OLD.end_date,OLD.exam_type) THEN RETURN NEW; END IF;
   target:=OLD.id; current_status:=OLD.status;
 ELSE
   IF TG_OP='UPDATE' AND NEW.exam_id<>OLD.exam_id THEN RAISE EXCEPTION 'Cannot move a paper between exams'; END IF;
   target:=CASE WHEN TG_OP='DELETE' THEN OLD.exam_id ELSE NEW.exam_id END;
   SELECT status INTO current_status FROM exams WHERE id=target FOR UPDATE;
 END IF;
 IF current_status IN ('submitted','approved','result_published') OR EXISTS (SELECT FROM admit_cards WHERE exam_id=target AND published)
 THEN RAISE EXCEPTION 'Exam locked. Unpublish cards before editing. Submitted results stay locked.'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF TG_TABLE_NAME='exam_schedule' THEN
   IF EXISTS (SELECT FROM exam_schedule p WHERE p.exam_id=target AND p.id<>NEW.id
    AND (p.target_stream IS NULL OR NEW.target_stream IS NULL OR lower(p.target_stream)=lower(NEW.target_stream))
    AND (exam_subject_key(p.subject)=exam_subject_key(NEW.subject) OR
     (p.exam_date=NEW.exam_date AND p.start_time<NEW.end_time AND p.end_time>NEW.start_time
      AND NOT ((nullif(lower(p.choice_group),'') IS NOT NULL AND lower(p.choice_group)=coalesce(lower(NEW.choice_group),''))
      OR (p.choice_group IS NULL AND NEW.choice_group IS NULL AND exam_subject_key(p.subject) IN ('bio','maths') AND exam_subject_key(NEW.subject) IN ('bio','maths'))))))
   THEN RAISE EXCEPTION 'Duplicate subject or overlapping papers. Check the choice group and stream.'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_papers ON exam_schedule;
CREATE TRIGGER guard_papers BEFORE INSERT OR UPDATE OR DELETE ON exam_schedule FOR EACH ROW EXECUTE FUNCTION guard_exam_changes();
DROP TRIGGER IF EXISTS guard_exam ON exams;
CREATE TRIGGER guard_exam BEFORE UPDATE OR DELETE ON exams FOR EACH ROW EXECUTE FUNCTION guard_exam_changes();


-- Unscheduled legacy assessments retain the class subject list.
CREATE OR REPLACE VIEW exam_result_subjects AS
 SELECT p.exam_id,p.student_id,p.subject FROM exam_student_papers p
 UNION
 SELECT e.id,r.student_id,subjects.subject FROM exams e JOIN exam_roster r ON r.exam_id=e.id
 CROSS JOIN LATERAL (
   SELECT ts.subject FROM teacher_subjects ts WHERE lower(trim(ts.class_name))=lower(trim(e.class))
    AND lower(trim(ts.section))=lower(trim(r.section))
   UNION SELECT tt.subject FROM timetable tt WHERE tt.class_id=e.class_id
   UNION SELECT m.subject FROM results m WHERE m.exam_id=e.id
 ) subjects
 WHERE NOT EXISTS (SELECT FROM exam_schedule WHERE exam_id=e.id);

CREATE OR REPLACE FUNCTION guard_exam_marks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.exam_id IS NOT NULL AND EXISTS (SELECT FROM exam_schedule WHERE exam_id=NEW.exam_id)
 AND NOT EXISTS (SELECT FROM exam_student_papers p WHERE p.exam_id=NEW.exam_id AND p.student_id=NEW.student_id
    AND lower(trim(p.subject))=lower(trim(NEW.subject)))
 THEN RAISE EXCEPTION 'Subject does not belong to this student and exam: %',NEW.subject; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_marks ON results;
CREATE TRIGGER guard_marks BEFORE INSERT OR UPDATE OF subject,student_id,exam_id,marks_obtained ON results
 FOR EACH ROW EXECUTE FUNCTION guard_exam_marks();

COMMIT;

-- Upgrade for installations that already recorded the original exam migration.
CREATE OR REPLACE VIEW exam_roster AS
 SELECT e.id exam_id,s.id student_id,s.section,s.roll_number,u.name student_name,
 lower(trim(coalesce(s.exam_stream,a.stream,''))) AS stream,a.choices
 FROM exams e JOIN students s ON coalesce(s.is_active,true)
 JOIN users u ON u.id=s.user_id
 LEFT JOIN classes c ON c.id=s.class_id
 CROSS JOIN LATERAL (
   SELECT max(ss.stream) AS stream,
     coalesce(array_agg(DISTINCT exam_subject_key(ss.subject)),ARRAY[]::text[]) choices
   FROM student_subjects ss WHERE ss.student_id=s.id
 ) a
 WHERE (
   (e.class_id IS NOT NULL AND e.class_id=s.class_id)
   OR lower(trim(e.class)) IN (
     lower(trim(s.class)),lower(trim(c.grade)),lower(trim(c.class_name)),
     lower(trim('Class '||s.class))
   )
 )
 AND (nullif(trim(e.section),'') IS NULL OR lower(trim(s.section))=lower(trim(e.section)));

COMMIT;
