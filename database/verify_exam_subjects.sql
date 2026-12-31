-- Read-only. Change 29 below if your PRE BOARD exam has a different ID.
SELECT id,name,class,section,academic_year,status FROM exams
WHERE id=29 OR name ILIKE '%PRE%BOARD%' ORDER BY id;

SELECT exam_id,subject,exam_date,start_time,end_time,published,
       coalesce(target_stream,'All streams') stream,
       coalesce(effective_group,'Compulsory') paper_group
FROM exam_papers WHERE exam_id=29 ORDER BY exam_date,start_time;

-- Compare current choices with frozen cards. No frozen card is expected before release.
SELECT p.roll_number,p.student_name,p.choices,p.stream,
       jsonb_array_length(p.schedule) paper_count,
       jsonb_path_query_array(p.schedule,'$[*].subject') current_papers,
       p.issue,a.published,jsonb_path_query_array(a.schedule_snapshot,'$[*].subject') frozen_papers
FROM exam_card_plan p LEFT JOIN admit_cards a ON a.exam_id=p.exam_id AND a.student_id=p.student_id
WHERE p.exam_id=29 ORDER BY p.issue NULLS LAST,p.student_name;

-- Any released cards that need review before printing.
SELECT a.exam_id,a.card_number,p.issue
FROM admit_cards a LEFT JOIN exam_card_plan p ON p.exam_id=a.exam_id AND p.student_id=a.student_id
WHERE a.published AND a.schedule_snapshot IS NULL;

-- Review other possible electives. Automatic pairing only covers BIO / MATHS.
SELECT e.id,e.name,e.class,e.section,e.academic_year,
       array_agg(DISTINCT p.subject ORDER BY p.subject) AS common_papers
FROM exams e JOIN exam_papers p ON p.exam_id=e.id
WHERE p.effective_group IS NULL AND p.target_stream IS NULL
GROUP BY e.id ORDER BY e.id DESC;
