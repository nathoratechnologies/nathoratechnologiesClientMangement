"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/lib/actions";
import { fmtDuration } from "@/lib/portal-config";

type Action = (state: FormState, f: FormData) => Promise<FormState>;

/** Shares the time already logged between two dates equally over the chosen tasks. Days and amounts do not change. */
export function SplitHoursForm({
  action,
  undo,
  entries,
  tasks,
  from: from0,
  today,
}: {
  action: Action;
  /** Present when there is a split that can be undone. */
  undo?: Action;
  /** Finished, unpaid time on the project. */
  entries: { day: string; ms: number; onTask: boolean }[];
  tasks: { id: string; title: string; picked: boolean }[];
  from: string;
  today: string;
}) {
  const [from, setFrom] = useState(from0);
  const [to, setTo] = useState(today);
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState(() => new Set(tasks.filter((t) => t.picked).map((t) => t.id)));
  const [state, run, pending] = useActionState<FormState, FormData>(action, undefined);

  const inRange = entries.filter((e) => e.day >= from && e.day <= to);
  const total = inRange.reduce((s, e) => s + e.ms, 0);
  const onTask = inRange.filter((e) => e.onTask).reduce((s, e) => s + e.ms, 0);
  const share = all ? total : total - onTask;
  const chosen = tasks.filter((t) => picked.has(t.id));
  const each = chosen.length ? share / chosen.length : 0;

  const toggle = (id: string) =>
    setPicked((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="space-y-4">
      <form
        action={run}
        className="space-y-4"
        onSubmit={(e) => {
          if (!confirm(`Share ${fmtDuration(share)} equally over ${chosen.length} task(s)?`)) e.preventDefault();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="split-from">From</label>
            <input id="split-from" name="from" type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} required className="input" />
          </div>
          <div>
            <label className="label" htmlFor="split-to">To</label>
            <input id="split-to" name="to" type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} required className="input" />
          </div>
        </div>
        <p className="text-sm text-mist">
          Logged and unpaid: <span className="font-semibold text-white">{fmtDuration(total)}</span> · not on any task {fmtDuration(total - onTask)} · already on tasks {fmtDuration(onTask)}
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="all" value="1" checked={all} onChange={(e) => setAll(e.target.checked)} />
          Also share out the time already on tasks and bugs
        </label>
        <fieldset>
          <legend className="label">Tasks to share it over, in the order they were done</legend>
          <ul className="space-y-1 text-sm">
            {tasks.map((t) => (
              <li key={t.id}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="taskId" value={t.id} checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
                  <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  {picked.has(t.id) && <span className="text-mist tabular-nums">{fmtDuration(each)}</span>}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <button className="btn-gold w-full" disabled={pending || !chosen.length || share < 60_000}>
          {pending ? "Sharing…" : chosen.length ? `Split ${fmtDuration(share)} → ${fmtDuration(each)} each` : "Choose tasks"}
        </button>
        {state?.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
        {state?.ok && <p role="status" className="text-sm text-emerald-300">{state.message}</p>}
      </form>
      {undo && <UndoSplit action={undo} />}
    </div>
  );
}

function UndoSplit({ action }: { action: Action }) {
  const [state, run, pending] = useActionState<FormState, FormData>(action, undefined);
  return (
    <form
      action={run}
      onSubmit={(e) => {
        if (!confirm("Undo the last split and bring back the original time entries?")) e.preventDefault();
      }}
    >
      <button className="btn-ghost !min-h-10 !px-4 !py-2 text-sm" disabled={pending}>{pending ? "Undoing…" : "Undo last split"}</button>
      {state?.error && <p role="alert" className="mt-2 text-sm text-red-300">{state.error}</p>}
    </form>
  );
}
