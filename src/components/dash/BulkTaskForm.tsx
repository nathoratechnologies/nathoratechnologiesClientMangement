"use client";

import { useActionState, useState } from "react";
import { Plus, X } from "lucide-react";
import type { FormState } from "@/lib/actions";
import { fmtMoney } from "@/lib/portal-config";

type Row = { key: number; title: string; done: boolean; date: string; hours: string };
let nextKey = 1;
const blank = (r: Partial<Row> = {}): Row => ({ title: "", done: true, date: "", hours: "", ...r, key: nextKey++ });

const LINE = /^\s*\d+[.)]?\s*[\t|]\s*(.+?)\s*[\t|]\s*(\d+(?:\.\d+)?)\s*(?:[\t|]\s*(.*?)\s*)?$/;

/** Reads lines copied from a task table ("1 <tab> Task <tab> 3 <tab> Done"); headings and totals are skipped. */
function parse(text: string) {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = line.match(LINE);
    if (!m) return [];
    const done = /^(done|completed?|finished)$/i.test(m[3] ?? "");
    // The list's hours are estimates, so they are not filled in as time worked.
    return [{ title: m[1], done }];
  });
}

/** Adds many tasks at once. Hours are logged on the day they were worked, so each day's bill follows from them. */
export function BulkTaskForm({
  action,
  staff,
  meId,
  rate,
  currency,
  today,
  logged,
}: {
  action: (state: FormState, f: FormData) => Promise<FormState>;
  staff: { id: string; name: string }[];
  meId: string;
  rate: number;
  currency: string;
  today: string;
  /** Hours already logged on this project (timers included), by day. */
  logged: Record<string, number>;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [text, setText] = useState("");
  const [person, setPerson] = useState(meId);
  const [state, run, pending] = useActionState<FormState, FormData>(async (prev, f) => {
    const r = await action(prev, f);
    if (r?.ok) setRows([]);
    return r;
  }, undefined);

  const set = (key: number, data: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...data } : r)));
  const addDay = (row: Row) => {
    const extra = blank({ title: row.title });
    setRows((all) => all.flatMap((r) => (r.key === row.key ? [r, extra] : [r])));
  };

  const days = new Map<string, number>(Object.entries(logged));
  for (const r of rows) if (r.done && r.date) days.set(r.date, (days.get(r.date) ?? 0) + (Number(r.hours) || 0));
  const total = [...days.values()].reduce((s, h) => s + h, 0);
  const line = (h: number) => `${Math.round(h * 100) / 100} h${rate > 0 ? ` · ${fmtMoney(h * rate, currency)}` : ""}`;

  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor="bulk-paste">Paste a task list</label>
        <textarea id="bulk-paste" value={text} onChange={(e) => setText(e.target.value)} rows={3} className="input resize-y" placeholder="1 | Project takeover | 3 | Done" />
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-ghost !min-h-10 !px-4 !py-2 text-sm"
            disabled={!parse(text).length}
            onClick={() => {
              const found = parse(text).map((p) => blank(p));
              setRows((all) => [...all, ...found]);
              setText("");
            }}
          >
            Fill the rows
          </button>
          <button
            type="button"
            className="btn-ghost !min-h-10 !px-4 !py-2 text-sm"
            onClick={() => {
              const row = blank();
              setRows((all) => [...all, row]);
            }}
          >
            <Plus size={16} aria-hidden="true" /> Add a row
          </button>
        </div>
      </div>

      {rows.length > 0 && (
        <form action={run} className="space-y-4">
          <input type="hidden" name="rows" value={JSON.stringify(rows.map((r) => ({ title: r.title, done: r.done, date: r.date, hours: r.hours })))} />
          <div>
            <label className="label" htmlFor="bulk-person">Who did the work</label>
            <select id="bulk-person" name="userId" value={person} onChange={(e) => setPerson(e.target.value)} className="input">
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <ul className="space-y-3">
            {rows.map((r) => (
              <li key={r.key} className="grid gap-2 rounded-2xl border border-white/10 p-3 sm:grid-cols-2">
                <input aria-label="Task" value={r.title} onChange={(e) => set(r.key, { title: e.target.value })} required minLength={3} maxLength={200} className="input sm:col-span-2" placeholder="Task" />
                <select aria-label="Status" value={r.done ? "1" : ""} onChange={(e) => set(r.key, { done: !!e.target.value })} className="input">
                  <option value="1">Done</option>
                  <option value="">To do</option>
                </select>
                <div className="flex items-center justify-end gap-1">
                  {r.done && (
                    <button type="button" onClick={() => addDay(r)} className="inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-sm text-mist hover:bg-white/10 hover:text-white">
                      <Plus size={16} aria-hidden="true" /> Another day
                    </button>
                  )}
                  <button type="button" onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))} aria-label="Remove row" className="flex h-9 w-9 items-center justify-center rounded-full text-mist hover:bg-red-500/10 hover:text-red-200">
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
                {r.done ? (
                  <>
                    <input aria-label="Day worked" type="date" max={today} value={r.date} onChange={(e) => set(r.key, { date: e.target.value })} required={!!r.hours} className="input" />
                    <input aria-label="Hours that day" type="number" min="0.25" max="16" step="0.25" value={r.hours} onChange={(e) => set(r.key, { hours: e.target.value })} required={!!r.date} className="input" placeholder="Extra hours (optional)" />
                  </>
                ) : (
                  <p className="text-xs text-mist sm:col-span-2">Not done yet, nothing billed</p>
                )}
              </li>
            ))}
          </ul>
          <div className="rounded-2xl border border-gold-500/20 bg-gold-500/[0.05] p-4 text-sm">
            <p className="mb-2 font-semibold">Bill by day, with time already logged</p>
            {[...days.entries()].sort().map(([d, h]) => (
              <p key={d} className="flex justify-between gap-3 text-mist"><span>{d}</span><span className="tabular-nums">{line(h)}</span></p>
            ))}
            <p className="mt-2 flex justify-between gap-3 border-t border-white/10 pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{line(total)}</span></p>
          </div>
          <button className="btn-gold w-full" disabled={pending}>{pending ? "Adding…" : "Add tasks"}</button>
        </form>
      )}
      {state?.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
      {state?.ok && <p role="status" className="text-sm text-emerald-300">{state.message}</p>}
    </div>
  );
}
