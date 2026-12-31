const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const pool = require("../config/db");
const { getExamClearance } = require("../services/feeClearanceService");

const isValidDateString = (value) => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  if (year < 1900 || year > 2100) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const dateOnly = (value) =>
  value instanceof Date ? [value.getFullYear(),String(value.getMonth()+1).padStart(2,"0"),String(value.getDate()).padStart(2,"0")].join("-") : String(value || "").slice(0,10);

const getExaminationAdmin = async (_req, res) => {
  try {
    const [exams, schedule, papers, cards] = await Promise.all([
      pool.query("SELECT *,start_date::text AS start_date,end_date::text AS end_date FROM exams ORDER BY created_at DESC"),
      pool.query(
        `SELECT es.*,es.exam_date::text AS exam_date,e.name AS exam_name,e.class,e.section,e.academic_year
         FROM exam_papers es JOIN exams e ON e.id=es.exam_id
         ORDER BY es.exam_date,es.start_time`,
      ),
      pool.query(
        `SELECT qp.*,e.name AS exam_name,e.class,e.section
         FROM question_papers qp JOIN exams e ON e.id=qp.exam_id
         ORDER BY qp.created_at DESC`,
      ),
      pool.query(
        `SELECT ac.exam_id,e.name AS exam_name,e.class,e.section,
                COUNT(ac.id)::int AS card_count,
                COUNT(ac.id) FILTER(WHERE ac.published)::int AS published_count
         FROM admit_cards ac JOIN exams e ON e.id=ac.exam_id
         GROUP BY ac.exam_id,e.id ORDER BY e.created_at DESC`,
      ),
    ]);
    res.json({
      exams: exams.rows,
      schedule: schedule.rows,
      question_papers: papers.rows,
      admit_card_batches: cards.rows,
    });
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    console.error("getExaminationAdmin:", error);
    res.status(500).json({ message: "Failed to load examination management" });
  }
};

const saveSchedule = async (req, res) => {
  const {
    exam_id,
    subject,
    exam_date,
    start_time,
    end_time,
    room,
    instructions,
    published = false,
  } = req.body;
  if (!exam_id || !subject?.trim() || !exam_date || !start_time || !end_time) {
    return res.status(400).json({
      message: "Exam, subject, date, start time, and end time are required",
    });
  }
  if (!isValidDateString(exam_date)) {
    return res
      .status(400)
      .json({ message: "Exam date must be a valid YYYY-MM-DD date" });
  }
  if (start_time >= end_time) {
    return res
      .status(400)
      .json({ message: "End time must be after start time" });
  }
  try {
    const exam = await pool.query(
      "SELECT id,start_date,end_date,status FROM exams WHERE id=$1",
      [exam_id],
    );
    if (!exam.rows.length) {
      return res.status(404).json({ message: "Exam not found" });
    }
    const { start_date: examStart, end_date: examEnd } = exam.rows[0];
    const start = dateOnly(examStart);
    const end = dateOnly(examEnd);
    if (!start || !end) {
      return res.status(409).json({
        message: "Set the exam start and end dates before creating its date sheet",
      });
    }
    if (exam_date < start || exam_date > end) {
      return res.status(400).json({
        message: `Exam date must be between ${start} and ${end}`,
      });
    }
    if (["submitted", "approved", "result_published"].includes(exam.rows[0].status)) {
      return res.status(409).json({
        message: "Date sheet cannot be changed after the class result is submitted",
      });
    }
    if (req.params.id) {
      const releasedCards = await pool.query(
        `SELECT COUNT(*)::int AS count
           FROM admit_cards ac
           JOIN exam_schedule es ON es.exam_id=ac.exam_id
          WHERE es.id=$1 AND ac.published=TRUE`,
        [req.params.id],
      );
      if (releasedCards.rows[0].count) {
        return res.status(409).json({
          message:
            "This date sheet is locked because admit cards are already published. Unpublish the admit cards first.",
        });
      }
    }
    const values = [
      exam_id,
      subject.trim(),
      exam_date,
      start_time,
      end_time,
      room || null,
      instructions || null,
      Boolean(published),
      req.body.choice_group?.trim() ?? null,
      req.body.target_stream?.trim() || null,
    ];
    const result = req.params.id
      ? await pool.query(
          `UPDATE exam_schedule SET exam_id=$1,subject=$2,exam_date=$3,
             start_time=$4,end_time=$5,room=$6,instructions=$7,published=$8,
             choice_group=$9,target_stream=$10,updated_at=NOW() WHERE id=$11 RETURNING *`,
          [...values, req.params.id],
        )
      : await pool.query(
          `INSERT INTO exam_schedule
             (exam_id,subject,exam_date,start_time,end_time,room,instructions,published,choice_group,target_stream)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          values,
        );
    if (!result.rows.length) {
      return res.status(404).json({ message: "Schedule entry not found" });
    }
    res.status(req.params.id ? 200 : 201).json(result.rows[0]);
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    console.error("saveSchedule:", error);
    if (error.code === "23505") {
      return res
        .status(409)
        .json({ message: "Subject is already scheduled on this date" });
    }
    res.status(500).json({ message: "Failed to save examination schedule" });
  }
};

const deleteSchedule = async (req, res) => {
  try {
    const releasedCards = await pool.query(
      `SELECT COUNT(*)::int AS count
         FROM admit_cards ac
         JOIN exam_schedule es ON es.exam_id=ac.exam_id
        WHERE es.id=$1 AND ac.published=TRUE`,
      [req.params.id],
    );
    if (releasedCards.rows[0].count) {
      return res.status(409).json({
        message:
          "This date sheet is locked because admit cards are already published. Unpublish the admit cards first.",
      });
    }
    const result = await pool.query(
      "DELETE FROM exam_schedule WHERE id=$1 RETURNING id",
      [req.params.id],
    );
    if (!result.rows.length) {
      return res.status(404).json({ message: "Schedule entry not found" });
    }
    res.json({ message: "Schedule entry deleted" });
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    console.error("deleteSchedule:", error);
    res.status(500).json({ message: "Failed to delete schedule entry" });
  }
};

const uploadQuestionPaper = async (req, res) => {
  if (!req.file)
    return res.status(400).json({ message: "Question paper file is required" });
  const { exam_id, subject, title, access_status, release_at } = req.body;
  if (!exam_id || !subject?.trim() || !title?.trim()) {
    fs.unlink(req.file.path, () => {});
    return res
      .status(400)
      .json({ message: "Exam, subject, and title are required" });
  }
  try {
    const exam = await pool.query(
      "SELECT start_date,end_date FROM exams WHERE id=$1",
      [exam_id],
    );
    if (!exam.rows.length) {
      fs.unlink(req.file.path, () => {});
      return res.status(404).json({ message: "Exam not found" });
    }
    if (release_at) {
      const releaseDate = String(release_at).slice(0, 10);
      const start = dateOnly(exam.rows[0].start_date);
      const end = dateOnly(exam.rows[0].end_date);
      if ((start && releaseDate < start) || (end && releaseDate > end)) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({
          message: `Question-paper release must be between ${start} and ${end}`,
        });
      }
    }
    const result = await pool.query(
      `INSERT INTO question_papers
         (exam_id,subject,title,file_name,file_url,mime_type,access_status,
          release_at,uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        exam_id,
        subject.trim(),
        title.trim(),
        req.file.originalname,
        `/uploads/question-papers/${req.file.filename}`,
        req.file.mimetype,
        access_status || "Restricted",
        release_at || null,
        req.user.id,
      ],
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    fs.unlink(req.file.path, () => {});
    console.error("uploadQuestionPaper:", error);
    res.status(500).json({ message: "Failed to upload question paper" });
  }
};

const updateQuestionPaper = async (req, res) => {
  try {
    if (req.body.release_at) {
      const paper = await pool.query(
        `SELECT e.start_date,e.end_date
           FROM question_papers qp JOIN exams e ON e.id=qp.exam_id
          WHERE qp.id=$1`,
        [req.params.id],
      );
      if (!paper.rows.length) {
        return res.status(404).json({ message: "Question paper not found" });
      }
      const releaseDate = String(req.body.release_at).slice(0, 10);
      const start = dateOnly(paper.rows[0].start_date);
      const end = dateOnly(paper.rows[0].end_date);
      if ((start && releaseDate < start) || (end && releaseDate > end)) {
        return res.status(400).json({
          message: `Question-paper release must be between ${start} and ${end}`,
        });
      }
    }
    const result = await pool.query(
      `UPDATE question_papers SET access_status=COALESCE($1,access_status),
         release_at=$2,title=COALESCE($3,title)
       WHERE id=$4 RETURNING *`,
      [
        req.body.access_status || null,
        req.body.release_at || null,
        req.body.title || null,
        req.params.id,
      ],
    );
    if (!result.rows.length) {
      return res.status(404).json({ message: "Question paper not found" });
    }
    res.json(result.rows[0]);
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    console.error("updateQuestionPaper:", error);
    res.status(500).json({ message: "Failed to update question paper" });
  }
};

const deleteQuestionPaper = async (req, res) => {
  try {
    const result = await pool.query(
      "DELETE FROM question_papers WHERE id=$1 RETURNING file_url",
      [req.params.id],
    );
    if (!result.rows.length) {
      return res.status(404).json({ message: "Question paper not found" });
    }
    const filePath = path.resolve(
      __dirname,
      "..",
      result.rows[0].file_url.replace(/^\/+/, ""),
    );
    const uploadRoot = path.resolve(__dirname, "../uploads/question-papers");
    if (filePath.startsWith(uploadRoot)) fs.unlink(filePath, () => {});
    res.json({ message: "Question paper deleted" });
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    console.error("deleteQuestionPaper:", error);
    res.status(500).json({ message: "Failed to delete question paper" });
  }
};

const planSql = "SELECT student_id AS id,student_name,roll_number,schedule,issue FROM exam_card_plan WHERE exam_id=$1 ORDER BY student_name";
const checkAdmitCards = async (req,res) => {
  try {
    const result = await pool.query(planSql,[req.params.examId]);
    res.json(result.rows);
  } catch (error) {
    console.error("checkAdmitCards",error);
    res.status(500).json({message:"Could not check this exam"});
  }
};
async function validatedPlan(client, examId) {
  await client.query("SELECT id FROM exams WHERE id=$1 FOR UPDATE",[examId]);
  const locked = await client.query("SELECT FROM admit_cards WHERE exam_id=$1 AND published LIMIT 1",[examId]);
  if (locked.rowCount) throw new Error("Unpublish cards before refreshing this batch");
  const plan = await client.query(planSql,[examId]);
  if (!plan.rowCount) throw new Error("No active students in this class");
  const issues = plan.rows.filter(r => r.issue);
  if (issues.length) throw new Error(issues.length + " invalid cards. Use Check. " + issues[0].student_name + " - " + issues[0].issue);
  return plan;
}

const generateAdmitCards = async (req, res) => {
  const examId = req.params.examId;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const exam = await client.query("SELECT * FROM exams WHERE id=$1", [
      examId,
    ]);
    if (!exam.rows.length) throw new Error("Exam not found");
    const schedule = await client.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE published=TRUE)::int AS published
         FROM exam_schedule WHERE exam_id=$1`,
      [examId],
    );
    if (!schedule.rows[0].total) {
      throw new Error(
        "Create and publish the complete date sheet before generating admit cards",
      );
    }
    if (schedule.rows[0].published !== schedule.rows[0].total) {
      throw new Error(
        "Publish every date-sheet entry before generating admit cards",
      );
    }
    const students = await validatedPlan(client,examId);
    let generated = 0;
    for (const student of students.rows) {
      const cardNumber = `AC-${examId}-${student.id}-${crypto
        .randomBytes(3)
        .toString("hex")
        .toUpperCase()}`;
      const result = await client.query(
        `INSERT INTO admit_cards(exam_id,student_id,card_number,generated_by)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT(exam_id,student_id) DO UPDATE SET generated_at=NOW(),generated_by=excluded.generated_by,schedule_snapshot=NULL RETURNING id`,
        [examId, student.id, cardNumber, req.user.id],
      );
      generated += result.rowCount;
    }
    await client.query("COMMIT");
    res.json({
      message: `${generated} admit cards generated or refreshed`,
      generated,
      total_students: students.rows.length,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("generateAdmitCards:", error);
    res
      .status(400)
      .json({ message: error.message || "Failed to generate admit cards" });
  } finally {
    client.release();
  }
};

const publishAdmitCards = async (req, res) => {
  try {
    const shouldPublish = req.body.published !== false;
    if (!shouldPublish) {
      const result = await pool.query(
        "WITH locked AS (SELECT id FROM exams WHERE id=$1 FOR UPDATE) UPDATE admit_cards SET published=FALSE,schedule_snapshot=NULL WHERE exam_id IN (SELECT id FROM locked) RETURNING id",
        [req.params.examId],
      );
      return res.json({
        updated: result.rowCount,
        message: "Admit cards unpublished. The date sheet can now be updated.",
      });
    }
    const schedule = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE published=TRUE)::int AS published
         FROM exam_schedule WHERE exam_id=$1`,
      [req.params.examId],
    );
    if (
      !schedule.rows[0].total ||
      schedule.rows[0].published !== schedule.rows[0].total
    ) {
      return res.status(409).json({
        message: "Publish the complete date sheet before releasing admit cards",
      });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const plan = await validatedPlan(client,req.params.examId);
      const clearance = await getExamClearance(req.params.examId,client);
      const eligibleIds = clearance.rows.filter(r => r.result_eligible).map(r => r.student_id);
      const frozen = await client.query(
        `UPDATE admit_cards a SET schedule_snapshot=p.schedule,published=(a.student_id=ANY($2::int[]))
         FROM jsonb_to_recordset($3::jsonb) p(id int,schedule jsonb)
         WHERE a.exam_id=$1 AND a.student_id=p.id RETURNING a.published`,
        [req.params.examId,eligibleIds,JSON.stringify(plan.rows)]);
      if (frozen.rowCount !== plan.rowCount) throw new Error("Generate cards for the current class first");
      const result = { rowCount:frozen.rows.filter(r => r.published).length };
      if (!result.rowCount) throw new Error("No students cleared for release. Check fee clearance.");
      await client.query("COMMIT");
      res.json({
        updated: result.rowCount,
        blocked: clearance.summary.blocked,
        message: `${result.rowCount} admit card(s) released${
          clearance.summary.blocked
            ? `; ${clearance.summary.blocked} held for fee clearance`
            : ""
        }`,
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    if (!error.code) return res.status(409).json({message:error.message});
    console.error("publishAdmitCards:", error);
    res.status(500).json({ message: "Failed to publish admit cards" });
  }
};

const deleteAdmitCards = async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const exam = await client.query(
      "SELECT id FROM exams WHERE id=$1 FOR UPDATE",
      [req.params.examId],
    );
    if (!exam.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "Exam not found" });
    }

    const released = await client.query(
      "SELECT COUNT(*)::int AS count FROM admit_cards WHERE exam_id=$1 AND published=TRUE",
      [req.params.examId],
    );
    if (released.rows[0].count) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "Unpublish this exam's admit cards before deleting the batch.",
      });
    }

    const deleted = await client.query(
      "DELETE FROM admit_cards WHERE exam_id=$1 AND published=FALSE RETURNING id",
      [req.params.examId],
    );
    await client.query("COMMIT");
    res.json({
      deleted: deleted.rowCount,
      message: `${deleted.rowCount} held admit card(s) deleted. Generate cards again for the current class roster.`,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("deleteAdmitCards:", error);
    res.status(500).json({ message: "Failed to delete admit-card batch" });
  } finally {
    client.release();
  }
};

const getTeacherAdmitCards = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ac.*,e.name AS exam_name,e.exam_type,e.academic_year,e.class,COALESCE(e.section,s.section) AS section,
              e.start_date,e.end_date,u.name AS student_name,s.roll_number,
              s.photo_url,s.student_id,s.guardian_name,s.date_of_birth::text AS date_of_birth,
              coalesce(ac.schedule_snapshot,es.schedule) schedule,
              CASE WHEN es.student_id IS NULL AND ac.schedule_snapshot IS NULL THEN 'Check class and section assignment' ELSE es.issue END issue,
              (ac.schedule_snapshot IS NOT NULL) AS frozen
         FROM teachers t
         JOIN exams e ON TRUE
         LEFT JOIN classes c ON c.id=e.class_id
         JOIN admit_cards ac ON ac.exam_id=e.id
         JOIN students s ON s.id=ac.student_id
         JOIN users u ON u.id=s.user_id
         LEFT JOIN exam_card_plan es ON es.exam_id=e.id AND es.student_id=s.id AND ac.schedule_snapshot IS NULL
        WHERE t.user_id=$1
          AND COALESCE(c.teacher_id,e.class_teacher_id)=t.id
        ORDER BY e.start_date DESC,u.name`,
      [req.user.id],
    );
    res.json(result.rows);
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    console.error("getTeacherAdmitCards:", error);
    res.status(500).json({ message: "Failed to load class admit cards" });
  }
};

const getAdmitCards = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ac.*,e.name AS exam_name,e.exam_type,e.academic_year,e.class,COALESCE(e.section,s.section) AS section,
              e.start_date,e.end_date,u.name AS student_name,s.roll_number,
              s.photo_url,s.student_id,s.guardian_name,s.date_of_birth::text AS date_of_birth,
              coalesce(ac.schedule_snapshot,es.schedule) schedule,
              CASE WHEN es.student_id IS NULL AND ac.schedule_snapshot IS NULL THEN 'Check class and section assignment' ELSE es.issue END issue,
              (ac.schedule_snapshot IS NOT NULL) AS frozen
       FROM admit_cards ac
       JOIN exams e ON e.id=ac.exam_id
       JOIN students s ON s.id=ac.student_id
       JOIN users u ON u.id=s.user_id
       LEFT JOIN exam_card_plan es ON es.exam_id=e.id AND es.student_id=s.id AND ac.schedule_snapshot IS NULL
       WHERE ac.exam_id=$1 ORDER BY u.name`,
      [req.params.examId],
    );
    res.json(result.rows);
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    console.error("getAdmitCards:", error);
    res.status(500).json({ message: "Failed to load admit cards" });
  }
};

const getStudentExaminations = async (req, res) => {
  try {
    const studentResult = await pool.query(
      `SELECT s.*,s.date_of_birth::text AS date_of_birth,u.name,c.grade,c.class_name
       FROM students s
       JOIN users u ON u.id=s.user_id
       LEFT JOIN classes c ON c.id=s.class_id
       WHERE s.user_id=$1`,
      [req.user.id],
    );
    if (!studentResult.rows.length) {
      return res.status(404).json({ message: "Student not found" });
    }
    const student = studentResult.rows[0];
    const [schedule, papers, cards] = await Promise.all([
      pool.query(
        `SELECT p.*,p.exam_date::text AS exam_date,e.name exam_name,e.academic_year FROM exam_student_papers p JOIN exams e ON e.id=p.exam_id
         WHERE p.student_id=$1 ORDER BY p.exam_date,p.start_time`, [student.id]),
      pool.query(
        `SELECT qp.id,qp.exam_id,qp.subject,qp.title,qp.file_url,qp.release_at,e.name exam_name
         FROM question_papers qp JOIN exams e ON e.id=qp.exam_id
         JOIN exam_roster r ON r.exam_id=e.id AND r.student_id=$1
         WHERE qp.access_status='Published' AND (qp.release_at IS NULL OR qp.release_at<=NOW())
         AND (NOT EXISTS (SELECT FROM exam_schedule WHERE exam_id=e.id) OR EXISTS
           (SELECT FROM exam_student_papers p WHERE p.student_id=$1 AND p.exam_id=e.id AND exam_subject_key(p.subject)=exam_subject_key(qp.subject)))
         ORDER BY qp.created_at DESC`, [student.id]),
      pool.query(
        `SELECT ac.*,e.name exam_name,e.exam_type,e.academic_year,e.class,e.section,
                e.start_date,e.end_date,ac.schedule_snapshot schedule
         FROM admit_cards ac JOIN exams e ON e.id=ac.exam_id
         WHERE ac.student_id=$1 AND ac.published AND ac.schedule_snapshot IS NOT NULL ORDER BY e.start_date DESC`, [student.id]),
    ]);
    res.json({
      student,
      schedule: schedule.rows,
      question_papers: papers.rows,
      admit_cards: cards.rows,
    });
  } catch (error) {
    if (error.code === "P0001") return res.status(409).json({ message: error.message });
    console.error("getStudentExaminations:", error);
    res.status(500).json({ message: "Failed to load examinations" });
  }
};

module.exports = {
  getExaminationAdmin,
  saveSchedule,
  deleteSchedule,
  uploadQuestionPaper,
  updateQuestionPaper,
  deleteQuestionPaper,
  checkAdmitCards,
  generateAdmitCards,
  publishAdmitCards,
  deleteAdmitCards,
  getAdmitCards,
  getTeacherAdmitCards,
  getStudentExaminations,
};
