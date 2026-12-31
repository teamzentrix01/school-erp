"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Award,
  CalendarDays,
  CreditCard,
  Eye,
  FileQuestion,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import CardsModal from "@/components/CardBatch";
import {
  ConfirmDialog,
  ToastMessage,
} from "@/components/ActionFeedback";
import { apiFetch, getMediaUrl } from "@/lib/api";

const emptySchedule = {
  exam_id: "",
  subject: "",
  exam_date: "",
  start_time: "09:00",
  end_time: "12:00",
  room: "",
  instructions: "",
  published: false,
};

export default function ExaminationsPage() {
  const [data, setData] = useState({
    exams: [],
    schedule: [],
    question_papers: [],
    admit_card_batches: [],
    classes: [],
  });
  const [tab, setTab] = useState("exams");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [scheduleModal, setScheduleModal] = useState(null);
  const [paperForm, setPaperForm] = useState({
    exam_id: "",
    subject: "",
    title: "",
    access_status: "Restricted",
    release_at: "",
  });
  const [paperFile, setPaperFile] = useState(null);
  const [checks,setChecks] = useState(null);
  const checkCards = async id => {
    try { setChecks(await apiFetch("/examinations/admit-cards/" + id + "/check")); }
    catch (err) { notify(err.message,"error"); }
  };
  const [cards, setCards] = useState([]);
  const [toast, setToast] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [examModal, setExamModal] = useState(false);

  const notify = useCallback((message, type = "success") => {
    setToast({ message, type });
    window.setTimeout(() => setToast(null), 3500);
  }, []);

  const requestConfirmation = (options) =>
    new Promise((resolve) => setConfirmation({ ...options, resolve }));

  const closeConfirmation = (answer) => {
    confirmation?.resolve(answer);
    setConfirmation(null);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [examinationData, classes] = await Promise.all([
        apiFetch("/examinations"),
        apiFetch("/admin/classes"),
      ]);
      setData({
        ...examinationData,
        classes: Array.isArray(classes) ? classes : [],
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const saveSchedule = async (form) => {
    await apiFetch(
      `/examinations/schedule${scheduleModal?.id ? `/${scheduleModal.id}` : ""}`,
      {
        method: scheduleModal?.id ? "PUT" : "POST",
        body: JSON.stringify(form),
      },
    );
    setScheduleModal(null);
    notify("Date-sheet entry saved successfully.");
    load();
  };

  const deleteSchedule = async (id) => {
    const approved = await requestConfirmation({
      title: "Delete date-sheet entry?",
      message: "This subject schedule will be removed from the exam.",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await apiFetch(`/examinations/schedule/${id}`, { method: "DELETE" });
      notify("Date-sheet entry deleted.");
      load();
    } catch (error) {
      notify(error.message, "error");
    }
  };

  const uploadPaper = async () => {
    if (!paperFile) return setError("Choose a question paper file.");
    const body = new FormData();
    Object.entries(paperForm).forEach(([key, value]) => {
      if (value) body.append(key, value);
    });
    body.append("file", paperFile);
    await apiFetch("/examinations/question-papers", { method: "POST", body });
    setPaperFile(null);
    setPaperForm((current) => ({ ...current, title: "", subject: "" }));
    notify("Question paper uploaded successfully.");
    load();
  };

  const togglePaper = async (paper) => {
    await apiFetch(`/examinations/question-papers/${paper.id}`, {
      method: "PUT",
      body: JSON.stringify({
        access_status:
          paper.access_status === "Published" ? "Restricted" : "Published",
        release_at: paper.release_at,
      }),
    });
    load();
  };

  const deletePaper = async (id) => {
    const approved = await requestConfirmation({
      title: "Delete question paper?",
      message: "The uploaded question paper will be removed permanently.",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await apiFetch(`/examinations/question-papers/${id}`, {
        method: "DELETE",
      });
      notify("Question paper deleted.");
      load();
    } catch (error) {
      notify(error.message, "error");
    }
  };

  const generateCards = async (examId) => {
    try {
      const result = await apiFetch(
        `/examinations/admit-cards/${examId}/generate`,
        { method: "POST", body: "{}" },
      );
      notify(result.message);
      load();
    } catch (error) {
      notify(error.message, "error");
    }
  };

  const publishCards = async (examId, published = true) => {
    const approved = await requestConfirmation({
      title: published ? "Release admit cards?" : "Unpublish admit cards?",
      message: published
        ? "Eligible students will immediately see and print their admit cards. Fee-pending students will remain on hold."
        : "Students will no longer be able to access these admit cards.",
      confirmLabel: published ? "Release Cards" : "Unpublish",
    });
    if (!approved) return;
    setActionBusy(true);
    try {
      const result = await apiFetch(
        `/examinations/admit-cards/${examId}/publish`,
        {
          method: "PUT",
          body: JSON.stringify({ published }),
        },
      );
      notify(result.message || "Admit-card status updated.");
      load();
    } catch (error) {
      notify(error.message, "error");
    } finally {
      setActionBusy(false);
    }
  };

  const deleteCards = async (exam, batch) => {
    const approved = await requestConfirmation({
      title: "Delete admit-card batch?",
      message: `This permanently deletes all ${batch.card_count} unreleased admit cards for ${exam.class}${exam.section ? `-${exam.section}` : ""}. You can generate a fresh batch afterward.`,
      confirmLabel: "Delete cards",
      tone: "danger",
    });
    if (!approved) return;
    setActionBusy(true);
    try {
      const result = await apiFetch(`/examinations/admit-cards/${exam.id}`, {
        method: "DELETE",
      });
      setCards([]);
      notify(result.message || "Admit-card batch deleted.");
      load();
    } catch (error) {
      notify(error.message, "error");
    } finally {
      setActionBusy(false);
    }
  };

  const viewCards = async (examId) => {
    try {
      const list = await apiFetch(`/examinations/admit-cards/${examId}`);
      if (!list.length) notify("No current cards. Check the class roster.","error");
      setCards(list);
    } catch (err) { notify(err.message,"error"); }
  };

  return (
    <div className="portal-saffron flex min-h-screen bg-gray-50">
      <Sidebar />
      <main className="min-w-0 flex-1">
        <header className="border-b border-orange-100 bg-orange-50/90 px-5 py-5 lg:px-8">
          <div className="flex items-center justify-between gap-4 pl-10 lg:pl-0">
            <div>
              <h1 className="text-xl font-bold text-gray-900">
                Examination Management
              </h1>
              <p className="mt-1 text-sm text-gray-500">
                Date sheets, question papers, and admit cards.
              </p>
            </div>
            <button
              onClick={load}
              className="rounded-lg border border-orange-200 p-2.5 text-orange-700"
            >
              <RefreshCw size={17} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </header>
        <div className="space-y-5 p-5 lg:p-8">
          {error && (
            <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex overflow-x-auto border-b border-orange-200">
            {[
              ["exams", "Exams", Award],
              ["schedule", "Date Sheet", CalendarDays],
              ["papers", "Question Papers", FileQuestion],
              ["cards", "Admit Cards", CreditCard],
            ].map(([key, label, Icon]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold ${
                  tab === key
                    ? "border-orange-600 text-orange-700"
                    : "border-transparent text-gray-500"
                }`}
              >
                <Icon size={15} /> {label}
              </button>
            ))}
          </div>
          {loading ? (
            <div className="flex justify-center py-24">
              <Loader2 className="animate-spin text-orange-600" />
            </div>
          ) : tab === "exams" ? (
            <ExamManagement
              exams={data.exams}
              onCreate={() => setExamModal(true)}
              onRelease={async (exam) => {
                try {
                  const result = await apiFetch(
                    `/admin/results/exams/${exam.id}/release`,
                    { method: "POST" },
                  );
                  notify(result.message || "Exam released to class teacher.");
                  load();
                } catch (err) {
                  notify(err.message, "error");
                }
              }}
              onDelete={async (exam) => {
                const approved = await requestConfirmation({
                  title: "Delete exam record?",
                  message: `Delete ${exam.name} for ${exam.class}${exam.section ? `-${exam.section}` : ""} (Exam #${exam.id})? This works only after its date-sheet entries, question papers, admit cards, and results are removed.`,
                  confirmLabel: "Delete exam",
                  tone: "danger",
                });
                if (!approved) return;
                setActionBusy(true);
                try {
                  const result = await apiFetch(`/exams/${exam.id}`, {
                    method: "DELETE",
                  });
                  notify(result.message || "Exam deleted.");
                  load();
                } catch (err) {
                  notify(err.message, "error");
                } finally {
                  setActionBusy(false);
                }
              }}
            />
          ) : tab === "schedule" ? (
            <>
              <div className="flex justify-end">
                <button
                  onClick={() => setScheduleModal({})}
                  className="flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white"
                >
                  <Plus size={15} /> Add Date-Sheet Entry
                </button>
              </div>
              <div className="overflow-x-auto rounded-lg border border-orange-200 bg-white">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="bg-orange-50 text-xs text-gray-600">
                    <tr>
                      {[
                        "Exam",
                        "Class",
                        "Subject",
                        "Date",
                        "Time",
                        "Room",
                        "Status",
                        "Actions",
                      ].map((heading) => (
                        <th key={heading} className="px-4 py-3 text-left">
                          {heading}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-orange-100">
                    {data.schedule.map((item) => (
                      <tr key={item.id}>
                        <td className="px-4 py-3 font-semibold">
                          {item.exam_name}
                          <span className="mt-1 block text-[11px] font-normal text-gray-400">Exam #{item.exam_id}</span>
                        </td>
                        <td className="px-4 py-3">
                          {item.class}
                          {item.section ? `-${item.section}` : ""}
                        </td>
                        <td className="px-4 py-3">{item.subject}
                          <div className="text-xs text-gray-500">{item.target_stream || "All streams"} / {item.effective_group || "Compulsory"}</div>
                        </td>
                        <td className="px-4 py-3">
                          {item.exam_date?.slice(0, 10)}
                        </td>
                        <td className="px-4 py-3">
                          {item.start_time?.slice(0, 5)}-
                          {item.end_time?.slice(0, 5)}
                        </td>
                        <td className="px-4 py-3">{item.room || "-"}</td>
                        <td className="px-4 py-3">
                          {item.published ? "Published" : "Draft"}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => setScheduleModal(item)}
                            className="px-2 py-1 text-xs text-orange-700"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => deleteSchedule(item.id)}
                            className="p-2 text-red-500"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!data.schedule.length && (
                  <p className="py-16 text-center text-sm text-gray-500">
                    No date-sheet entries.
                  </p>
                )}
              </div>
            </>
          ) : tab === "papers" ? (
            <>
              <section className="grid gap-3 rounded-lg border border-orange-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
                <select
                  value={paperForm.exam_id}
                  onChange={(event) =>
                    setPaperForm((value) => ({
                      ...value,
                      exam_id: event.target.value,
                    }))
                  }
                  className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm"
                >
                  <option value="">Select exam</option>
                  {data.exams.map((exam) => (
                    <option key={exam.id} value={exam.id}>
                      {exam.name} | {exam.class}
                      {exam.section ? `-${exam.section}` : ""}
                      {` (Exam #${exam.id})`}
                    </option>
                  ))}
                </select>
                <input
                  value={paperForm.subject}
                  onChange={(event) =>
                    setPaperForm((value) => ({
                      ...value,
                      subject: event.target.value,
                    }))
                  }
                  placeholder="Subject"
                  className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm"
                />
                <input
                  value={paperForm.title}
                  onChange={(event) =>
                    setPaperForm((value) => ({
                      ...value,
                      title: event.target.value,
                    }))
                  }
                  placeholder="Paper title"
                  className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm"
                />
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(event) =>
                    setPaperFile(event.target.files?.[0] || null)
                  }
                  className="self-center text-sm"
                />
                <button
                  onClick={uploadPaper}
                  className="flex items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white"
                >
                  <Upload size={15} /> Upload
                </button>
              </section>
              <div className="overflow-x-auto rounded-lg border border-orange-200 bg-white">
                <table className="w-full min-w-[850px] text-sm">
                  <thead className="bg-orange-50 text-xs text-gray-600">
                    <tr>
                      {[
                        "Exam",
                        "Subject",
                        "Title",
                        "Release",
                        "Status",
                        "Actions",
                      ].map((heading) => (
                        <th key={heading} className="px-4 py-3 text-left">
                          {heading}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-orange-100">
                    {data.question_papers.map((paper) => (
                      <tr key={paper.id}>
                        <td className="px-4 py-3">{paper.exam_name}</td>
                        <td className="px-4 py-3">{paper.subject}</td>
                        <td className="px-4 py-3">
                          <a
                            href={getMediaUrl(paper.file_url)}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-orange-700"
                          >
                            {paper.title}
                          </a>
                        </td>
                        <td className="px-4 py-3">
                          {paper.release_at
                            ? new Date(paper.release_at).toLocaleString("en-IN")
                            : "Immediate"}
                        </td>
                        <td className="px-4 py-3">{paper.access_status}</td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => togglePaper(paper)}
                            className="rounded-lg bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700"
                          >
                            {paper.access_status === "Published"
                              ? "Restrict"
                              : "Publish"}
                          </button>
                          <button
                            onClick={() => deletePaper(paper.id)}
                            className="p-2 text-red-500"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-orange-200 bg-white">
              <table className="w-full min-w-[850px] text-sm">
                <thead className="bg-orange-50 text-xs text-gray-600">
                  <tr>
                    {["Exam", "Class", "Generated", "Published", "Actions"].map(
                      (heading) => (
                        <th key={heading} className="px-4 py-3 text-left">
                          {heading}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-orange-100">
                  {data.exams.map((exam) => {
                    const batch = data.admit_card_batches.find(
                      (item) => Number(item.exam_id) === Number(exam.id),
                    );
                    return (
                      <tr key={exam.id}>
                        <td className="px-4 py-3 font-semibold">{exam.name}<span className="mt-1 block text-[11px] font-normal text-gray-400">Exam #{exam.id}</span></td>
                        <td className="px-4 py-3">
                          {exam.class}
                          {exam.section ? `-${exam.section}` : ""}
                        </td>
                        <td className="px-4 py-3">{batch?.card_count || 0}</td>
                        <td className="px-4 py-3">
                          {batch?.published_count || 0} released
                          {batch?.card_count > batch?.published_count && (
                            <p className="mt-1 text-xs text-amber-600">
                              {batch.card_count - batch.published_count} held
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex gap-2">
                            <button className="rounded-lg border px-3 text-xs" onClick={() => checkCards(exam.id)}>Check</button>
                            <button disabled={Boolean(batch?.published_count)}
                              onClick={() => generateCards(exam.id)}
                              className="rounded-lg bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700"
                            >
                              Generate
                            </button>
                            <button
                              onClick={() =>
                                publishCards(
                                  exam.id,
                                  !Boolean(batch?.published_count),
                                )
                              }
                              disabled={!batch?.card_count}
                              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40 ${
                                batch?.published_count
                                  ? "bg-gray-600"
                                  : "bg-green-600"
                              }`}
                            >
                              <Send size={12} />{" "}
                              {batch?.published_count
                                ? "Unpublish"
                                : "Release"}
                            </button>
                            <button
                              onClick={() => viewCards(exam.id)}
                              disabled={!batch?.card_count}
                              className="p-2 text-gray-500 disabled:opacity-40"
                            >
                              <Eye size={15} />
                            </button>
                            <button
                              onClick={() => deleteCards(exam, batch)}
                              disabled={!batch?.card_count || Boolean(batch?.published_count) || actionBusy}
                              title={batch?.published_count ? "Unpublish released cards first" : "Delete unreleased admit cards"}
                              className="flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Trash2 size={13} /> Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!data.exams.length && (
                <p className="py-16 text-center text-sm text-gray-500">
                  Create an exam in Results first.
                </p>
              )}
            </div>
          )}
        </div>
      </main>
      {scheduleModal && (
        <ScheduleModal
          exams={data.exams}
          initial={scheduleModal.id ? scheduleModal : emptySchedule}
          onClose={() => setScheduleModal(null)}
          onSave={saveSchedule}
        />
      )}
      {examModal && (
        <ExamCycleModal
          classes={data.classes}
          onClose={() => setExamModal(false)}
          onSaved={() => {
            setExamModal(false);
            notify("Exam cycle created successfully.");
            load();
          }}
        />
      )}
      {checks && <div className="fixed inset-0 z-50 overflow-auto bg-black/50 p-6">
        <section className="mx-auto max-w-3xl rounded-xl bg-white p-5">
          <button className="float-right" onClick={() => setChecks(null)}>Close</button>
          <h2 className="font-bold">Current assignments ({checks.length})</h2>
          <p className="my-3 text-sm">{checks.filter(r => r.issue).length} need attention. Released cards keep their saved schedule.</p>
          {checks.map(r => <div key={r.id} className="border-t py-2 text-sm">
            <strong>{r.student_name} ({r.roll_number})</strong>
            <p className="text-red-700">{r.issue}</p>
            {r.schedule.map(p => p.subject).join(", ")}
          </div>)}
        </section>
      </div>}
      {!!cards.length && (
        <CardsModal cards={cards} onClose={() => setCards([])} />
      )}
      <ToastMessage toast={toast} onClose={() => setToast(null)} />
      <ConfirmDialog
        {...confirmation}
        open={Boolean(confirmation)}
        busy={actionBusy}
        onCancel={() => closeConfirmation(false)}
        onConfirm={() => closeConfirmation(true)}
      />
    </div>
  );
}

function ExamManagement({ exams, onCreate, onRelease, onDelete }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-bold text-gray-900">Exam Management</h2>
          <p className="text-xs text-gray-500">
            Create the exam first, publish its date sheet, then release it to class teachers.
          </p>
        </div>
        <button onClick={onCreate} className="flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white">
          <Plus size={15} /> Create Exam
        </button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-orange-200 bg-white">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-orange-50 text-xs text-gray-600">
            <tr>
              {["Exam", "Academic Year", "Class", "Dates", "Status", "Action"].map((heading) => (
                <th key={heading} className="px-4 py-3 text-left">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-orange-100">
            {exams.map((exam) => (
              <tr key={exam.id}>
                <td className="px-4 py-3 font-semibold">{exam.name}<span className="mt-1 block text-[11px] font-normal text-gray-400">Exam #{exam.id}</span></td>
                <td className="px-4 py-3">{exam.academic_year}</td>
                <td className="px-4 py-3">{exam.class}{exam.section ? `-${exam.section}` : ""}</td>
                <td className="px-4 py-3">{exam.start_date?.slice(0, 10) || "-"} to {exam.end_date?.slice(0, 10) || "-"}</td>
                <td className="px-4 py-3 capitalize">{exam.status?.replaceAll("_", " ")}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    {exam.status === "draft" ? (
                      <button onClick={() => onRelease(exam)} className="flex items-center gap-1 rounded-lg bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700">
                        <Send size={12} /> Release
                      </button>
                    ) : <span className="text-xs text-gray-400">Managed by workflow</span>}
                    <button onClick={() => onDelete(exam)} className="flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-700">
                      <Trash2 size={12} /> Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!exams.length && <p className="py-16 text-center text-sm text-gray-500">No exams created yet.</p>}
      </div>
    </div>
  );
}

function ExamCycleModal({ classes, onClose, onSaved }) {
  const now = new Date();
  const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const [form, setForm] = useState({
    name: "", exam_type: "Annual", academic_year: `${startYear}-${String(startYear + 1).slice(-2)}`,
    start_date: "", end_date: "", default_total_marks: 100, class_ids: [],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const toggleClass = (id) => setForm((current) => ({
    ...current,
    class_ids: current.class_ids.includes(id)
      ? current.class_ids.filter((item) => item !== id)
      : [...current.class_ids, id],
  }));
  const submit = async () => {
    if (!form.name.trim() || !form.start_date || !form.end_date || !form.class_ids.length) {
      return setError("Name, dates and at least one class-section are required.");
    }
    setSaving(true);
    setError("");
    try {
      await apiFetch("/admin/results/exams", {
        method: "POST",
        body: JSON.stringify(form),
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b p-5">
          <div><h2 className="font-bold">Create Exam Cycle</h2><p className="text-xs text-gray-500">One assigned exam is created per selected class-section.</p></div>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        <div className="grid gap-3 p-5 sm:grid-cols-2">
          <input value={form.name} onChange={(e) => setForm({...form,name:e.target.value})} placeholder="Exam name" className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm" />
          <select value={form.exam_type} onChange={(e) => setForm({...form,exam_type:e.target.value})} className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm">
            {["Unit Test","Monthly","Quarterly","Half Yearly","Annual"].map((item) => <option key={item}>{item}</option>)}
          </select>
          <input value={form.academic_year} onChange={(e) => setForm({...form,academic_year:e.target.value})} placeholder="Academic year" className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm" />
          <input type="number" min="1" value={form.default_total_marks} onChange={(e) => setForm({...form,default_total_marks:Number(e.target.value)})} className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm" />
          <input type="date" value={form.start_date} onChange={(e) => setForm({...form,start_date:e.target.value})} className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm" />
          <input type="date" min={form.start_date || undefined} value={form.end_date} onChange={(e) => setForm({...form,end_date:e.target.value})} className="rounded-lg border border-orange-200 px-3 py-2.5 text-sm" />
          <div className="sm:col-span-2 grid max-h-56 gap-2 overflow-y-auto rounded-xl border border-orange-200 p-3 sm:grid-cols-2">
            {classes.map((item) => {
              const id = Number(item.dbId || item.id);
              return <label key={id} className="flex cursor-pointer gap-2 rounded-lg border border-orange-100 p-3 text-sm">
                <input type="checkbox" checked={form.class_ids.includes(id)} onChange={() => toggleClass(id)} />
                <span><strong>{item.grade || item.class_name}-{item.section}</strong><span className="block text-xs text-gray-500">{item.classTeacher || item.teacher_name || "Class teacher not assigned"}</span></span>
              </label>;
            })}
          </div>
          {error && <p className="sm:col-span-2 text-sm text-red-600">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t p-4"><button onClick={onClose} className="rounded-lg border px-4 py-2">Cancel</button><button onClick={submit} disabled={saving} className="rounded-lg bg-orange-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{saving ? "Creating..." : "Create Exam"}</button></div>
      </div>
    </div>
  );
}

function ScheduleModal({ exams, initial, onClose, onSave }) {
  const [form, setForm] = useState({ ...emptySchedule, ...initial });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (key, value) =>
    setForm((current) => ({ ...current, [key]: value }));
  const selectedExam = exams.find(
    (exam) => Number(exam.id) === Number(form.exam_id),
  );
  const examStart = selectedExam?.start_date?.slice(0, 10) || "";
  const examEnd = selectedExam?.end_date?.slice(0, 10) || "";
  const submit = async () => {
    if (!selectedExam) {
      setError("Select an exam.");
      return;
    }
    if (!examStart || !examEnd) {
      setError("Set the exam start and end dates before adding its date sheet.");
      return;
    }
    if (!form.exam_date || form.exam_date < examStart || form.exam_date > examEnd) {
      setError(`Date must be between ${examStart} and ${examEnd}.`);
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (form.choice_group !== null && form.choice_group !== undefined && form.choice_group !== "" && !form.choice_group.trim()) throw new Error("Enter the group name");
      await onSave(form);
    } catch (err) {
      setError(err.message || "Failed to save examination entry");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[94vh] overflow-auto w-full max-w-xl rounded-lg bg-white">
        <div className="flex items-center justify-between border-b p-4">
          <h2 className="font-bold">Date-Sheet Entry</h2>
          <button onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="grid gap-3 p-5 sm:grid-cols-2">
          <select
            disabled={Boolean(initial.id)}
            value={form.exam_id}
            onChange={(event) => {
              const nextExam = exams.find(
                (exam) => Number(exam.id) === Number(event.target.value),
              );
              const nextStart = nextExam?.start_date?.slice(0, 10) || "";
              const nextEnd = nextExam?.end_date?.slice(0, 10) || "";
              setForm((current) => ({
                ...current,
                exam_id: event.target.value,
                exam_date:
                  current.exam_date &&
                  nextStart &&
                  nextEnd &&
                  current.exam_date >= nextStart &&
                  current.exam_date <= nextEnd
                    ? current.exam_date
                    : "",
              }));
              setError("");
            }}
            className="sm:col-span-2 rounded-lg border border-orange-200 px-3 py-2.5 text-sm"
          >
            <option value="">Select exam</option>
            {exams.map((exam) => (
              <option key={exam.id} value={exam.id}>
                {exam.name} | {exam.class}
                {exam.section ? `-${exam.section}` : ""}
                {` (Exam #${exam.id})`}
              </option>
            ))}
          </select>
          <label className="text-xs font-semibold">Paper applies to
            <select className="field-input" value={form.choice_group == null ? "auto" : form.choice_group === "" ? "all" : "choice"}
              onChange={event => set("choice_group",event.target.value === "auto" ? null : event.target.value === "all" ? "" : "Group 1")}>
              <option value="auto">Auto (BIO / MATHS pair only)</option>
              <option value="all">Compulsory</option>
              <option value="choice">Choose one from group</option>
            </select>
          </label>
          <label className="text-xs font-semibold">Stream
            <select className="field-input" value={form.target_stream || ""} onChange={e => set("target_stream",e.target.value)}>
              <option value="">All streams</option><option>Science</option><option>Arts</option><option>Commerce</option>
            </select>
          </label>
          {form.choice_group !== null && form.choice_group !== undefined && form.choice_group !== "" &&
            <label className="sm:col-span-2 text-xs">Use the same group name for alternatives
              <input className="field-input" value={form.choice_group} onChange={e => set("choice_group",e.target.value || " ")} />
            </label>}
          {[
            ["subject", "Subject", "text"],
            ["exam_date", "Date", "date"],
            ["start_time", "Start Time", "time"],
            ["end_time", "End Time", "time"],
            ["room", "Room", "text"],
          ].map(([key, label, type]) => (
            <label key={key} className="text-xs font-semibold text-gray-500">
              {label}
              <input
                type={type}
                min={type === "date" ? examStart || "1900-01-01" : undefined}
                max={type === "date" ? examEnd || "2100-12-31" : undefined}
                value={form[key] ?? ""}
                onChange={(event) => set(key, event.target.value)}
                className="mt-1 w-full rounded-lg border border-orange-200 px-3 py-2.5 text-sm"
              />
              {key === "exam_date" && selectedExam && (
                <span className="mt-1 block text-[11px] font-normal text-orange-600">
                  Allowed: {examStart || "start date missing"} to{" "}
                  {examEnd || "end date missing"}
                </span>
              )}
            </label>
          ))}
          <label className="flex items-center gap-2 self-end py-2 text-sm">
            <input
              type="checkbox"
              checked={Boolean(form.published)}
              onChange={(event) => set("published", event.target.checked)}
            />
            Publish to students
          </label>
          <textarea
            value={form.instructions || ""}
            onChange={(event) => set("instructions", event.target.value)}
            placeholder="Instructions"
            className="sm:col-span-2 rounded-lg border border-orange-200 px-3 py-2.5 text-sm"
          />
        </div>
        <div className="flex justify-end gap-2 border-t p-4">
          {error && (
            <p className="mr-auto self-center text-sm text-red-600">{error}</p>
          )}
          <button
            onClick={onClose}
            className="rounded-lg border px-4 py-2 text-sm"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={saving}
            className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save Entry"}
          </button>
        </div>
      </div>
    </div>
  );
}
