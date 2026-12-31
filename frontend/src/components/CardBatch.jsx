'use client';

import { useState } from "react";
import AdmitCardSheet from "./AdmitCardSheet";

export async function printAdmitCards(id) {
  const root = document.getElementById(id);
  if (!root) return;
  try {
    await document.fonts.ready;
    if (!root.querySelectorAll("article").length ||
        root.querySelectorAll(".admit-card-qr").length !== root.querySelectorAll("article").length) {
      throw new Error("QR codes are still loading. Please retry.");
    }
    await Promise.all(Array.from(root.querySelectorAll("img"), image => image.decode()));
    if (root.isConnected) window.print();
  } catch (error) {
    window.alert(error.name === "EncodingError" ? "A photo or QR code failed to load. Check the preview before printing." : error.message);
  }
}

export default function CardBatch({cards,onClose}) {
  const [released,setReleased] = useState(cards.some(c => c.published));
  const [single,setSingle] = useState(cards.some(c => c.schedule?.length > 5 || c.student_name?.length > 25));
  const batch = cards.filter(c => Boolean(c.published) === released);
  const invalid = batch.filter(c => c.issue || !c.schedule?.length || (c.published && !c.schedule_snapshot));
  const size = single ? 1 : 2;
  const pages = Array.from({length:Math.ceil(batch.length/size)},(_,i) => batch.slice(i*size,(i+1)*size));
  return <div className="admit-cards-modal fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4">
    <div className="mx-auto max-w-4xl">
      <div className="print:hidden mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-white p-3 text-sm">
        <select value={released ? "released" : "held"} onChange={e => setReleased(e.target.value === "released")}>
          <option value="released">Released ({cards.filter(c => c.published).length})</option>
          <option value="held">On hold - preview only ({cards.filter(c => !c.published).length})</option>
        </select>
        <label><input type="checkbox" checked={single} onChange={e => setSingle(e.target.checked)} /> One per A4</label>
        <button disabled={!released || !batch.length || !!invalid.length} onClick={() => printAdmitCards("admit-cards-print")}
          className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-40">Print released ({released ? batch.length : 0})</button>
        <button className="ml-auto" onClick={onClose}>Close</button>
        {invalid.map(c => <p className="w-full text-red-700" key={c.id}>{c.student_name} - {c.issue || "Review and regenerate this card"}</p>)}
      </div>
      <div id={released && !invalid.length ? "admit-cards-print" : undefined} className={single ? "single-card-pages" : "two-admit-cards-per-page"}>
        {pages.map(page => <section key={page[0].id} className="admit-card-print-page">
          {page.map(card => <div key={card.id} className="admit-card-print-slot">
            <AdmitCardSheet card={card} status={released ? "Released" : "On Hold"} />
          </div>)}
        </section>)}
      </div>
    </div>
  </div>;
}
