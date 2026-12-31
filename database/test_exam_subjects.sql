-- Local regression test. Run after migration on a disposable test DB with a populated class.
BEGIN;
DO $$
DECLARE
  eid int := -9001;
  sid int;
  second_id int;
  subjects text[] := ARRAY['GEN HINDI','BIO','CHEMISTRY','PHYSICS','ENGLISH'];
  paper text;
  idx int := 0;
  plan record;
BEGIN
  SELECT min(id),max(id) INTO sid,second_id FROM students
    WHERE coalesce(is_active,true) AND class_id IS NOT NULL
    GROUP BY class_id,section HAVING count(*)>=2 LIMIT 1;
  IF sid IS NULL THEN RAISE EXCEPTION 'Need two active classmates'; END IF;
  INSERT INTO exams(id,name,exam_type,class,section,class_id,academic_year,start_date,end_date)
    SELECT eid,'Regression',e.exam_type,s.class,s.section,s.class_id,'2026-27','2027-01-01','2027-01-10'
    FROM students s CROSS JOIN exams e WHERE s.id=sid LIMIT 1;
  DELETE FROM student_subjects WHERE student_id IN (sid,second_id);
  INSERT INTO student_subjects(id,student_id,subject) VALUES(-9001,sid,'BIO');
  FOREACH paper IN ARRAY subjects LOOP
    idx:=idx+1;
    INSERT INTO exam_schedule(id,exam_id,subject,exam_date,start_time,end_time,published)
      VALUES(eid-idx,eid,paper,date '2027-01-01'+idx,'09:30','12:45',true);
  END LOOP;
  IF (SELECT count(*) FROM exam_card_plan WHERE exam_id=eid AND student_id IN (sid,second_id)
      AND issue IS NULL AND jsonb_array_length(schedule)=5)<>2 THEN RAISE EXCEPTION 'Five-paper regression'; END IF;
  BEGIN
    INSERT INTO exam_schedule(id,exam_id,subject,exam_date,start_time,end_time,published)
      VALUES(-9011,eid,'History','2027-01-03','10:00','11:00',true);
    RAISE EXCEPTION USING ERRCODE='XX000', MESSAGE='Overlap accepted';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  INSERT INTO exam_schedule(id,exam_id,subject,exam_date,start_time,end_time,published)
    VALUES(-9010,eid,'Mathematics','2027-01-03','09:30','12:45',true);
  SELECT * INTO STRICT plan FROM exam_card_plan WHERE exam_id=eid AND student_id=second_id;
  IF plan.issue IS NULL THEN RAISE EXCEPTION 'Missing selection accepted'; END IF;
  INSERT INTO student_subjects(id,student_id,subject) VALUES(-9002,second_id,'MATHS');
  SELECT * INTO STRICT plan FROM exam_card_plan WHERE exam_id=eid AND student_id=sid;
  IF plan.issue IS NOT NULL OR jsonb_array_length(plan.schedule)<>5 OR plan.schedule->1->>'subject'<>'BIO'
  THEN RAISE EXCEPTION 'BIO assignment failed'; END IF;
  IF (SELECT count(*) FROM exam_result_subjects WHERE exam_id=eid AND student_id=second_id AND subject='Mathematics')<>1
  OR EXISTS (SELECT FROM exam_result_subjects WHERE exam_id=eid AND student_id=second_id AND subject='BIO')
  THEN RAISE EXCEPTION 'Wrong marks roster'; END IF;
  INSERT INTO admit_cards(id,exam_id,student_id,card_number,schedule_snapshot,published)
   VALUES(-9001,eid,sid,'REGRESSION',plan.schedule,true);
  UPDATE student_subjects SET subject='MATHS' WHERE student_id=sid;
  IF NOT EXISTS (SELECT FROM exam_student_papers WHERE exam_id=eid AND student_id=sid AND subject='BIO')
   THEN RAISE EXCEPTION 'Released card changed'; END IF;
  BEGIN
    DELETE FROM exam_schedule WHERE exam_id=eid;
    RAISE EXCEPTION USING ERRCODE='XX000', MESSAGE='Lock failed';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    DELETE FROM exams WHERE id=eid;
    RAISE EXCEPTION USING ERRCODE='XX000', MESSAGE='Delete accepted';
  EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
ROLLBACK;
