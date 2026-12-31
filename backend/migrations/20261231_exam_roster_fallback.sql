-- Rebuild the class roster view using the exam class ID and the stored class labels.
-- Some exam rows have a class_id that differs from the students' current class_id.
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
