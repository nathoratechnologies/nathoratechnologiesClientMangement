"use client";

import { useActionState, useState } from "react";
import { CalendarPlus, ExternalLink } from "lucide-react";
import type { FormState } from "@/lib/actions";
import { scheduleMeeting } from "@/lib/meeting-actions";

type Person = { id: string; name: string; sub: string; hasPhone: boolean };

export function MeetingForm({
  staff,
  clients,
  projects,
  today,
  google,
  whatsapp,
}: {
  staff: Person[];
  clients: Person[];
  projects: { id: string; label: string }[];
  today: string;
  /** Google Calendar connected: the Meet link is created automatically. */
  google: boolean;
  /** WhatsApp Cloud API connected: invitations can go out automatically. */
  whatsapp: boolean;
}) {
  const [state, run, pending] = useActionState<FormState, FormData>(scheduleMeeting, undefined);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allStaff = staff.length > 0 && staff.every((p) => picked.has(p.id));

  const group = (title: string, people: Person[], extra?: React.ReactNode) =>
    people.length > 0 && (
      <fieldset className="grid gap-1">
        <legend className="mb-1 flex w-full items-center justify-between text-sm font-semibold">
          {title}
          {extra}
        </legend>
        <div className="grid max-h-56 gap-1 overflow-y-auto rounded-xl border border-white/10 p-2">
          {people.map((p) => (
            <label key={p.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/[0.04]">
              <input type="checkbox" name="attendees" value={p.id} checked={picked.has(p.id)} onChange={() => toggle(p.id)} className="h-4 w-4 accent-[#d4a24c]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{p.name}</span>
                <span className={`block truncate text-xs ${p.hasPhone ? "text-mist" : "text-red-300"}`}>{p.hasPhone ? p.sub : `${p.sub} · no WhatsApp number`}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    );

  return (
    <form action={run} className="grid gap-4">
      <div>
        <label className="label" htmlFor="mt-title">Meeting title</label>
        <input id="mt-title" name="title" className="input" required minLength={3} placeholder="e.g. Weekly team sync" />
      </div>
      <div className="grid grid-cols-[1fr_1fr_100px] gap-3">
        <div>
          <label className="label" htmlFor="mt-date">Date</label>
          <input id="mt-date" name="date" type="date" className="input" min={today} defaultValue={today} required />
        </div>
        <div>
          <label className="label" htmlFor="mt-time">Time (IST)</label>
          <input id="mt-time" name="time" type="time" className="input" required />
        </div>
        <div>
          <label className="label" htmlFor="mt-dur">Minutes</label>
          <select id="mt-dur" name="duration" className="input" defaultValue="30">
            {[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
      </div>
      {projects.length > 0 && (
        <div>
          <label className="label" htmlFor="mt-project">Project (optional)</label>
          <select id="mt-project" name="projectId" className="input" defaultValue="">
            <option value="">—</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
      )}
      <div>
        <label className="label" htmlFor="mt-agenda">Agenda (optional)</label>
        <textarea id="mt-agenda" name="agenda" rows={3} className="input resize-y" placeholder="What will you discuss?" />
      </div>

      {group(
        "Staff",
        staff,
        <button
          type="button"
          className="text-xs font-semibold text-gold-300 hover:underline"
          onClick={() =>
            setPicked((s) => {
              const n = new Set(s);
              staff.forEach((p) => (allStaff ? n.delete(p.id) : n.add(p.id)));
              return n;
            })
          }
        >
          {allStaff ? "Clear staff" : "Select all staff"}
        </button>,
      )}
      {group("Clients (optional)", clients)}
      <p className="-mt-2 text-xs text-mist">{picked.size ? `${picked.size} selected` : "Select who to invite"}</p>

      <div>
        <label className="label" htmlFor="mt-url">Google Meet link {google ? "(leave empty to create one automatically)" : ""}</label>
        <input id="mt-url" name="meetUrl" type="url" className="input" placeholder="https://meet.google.com/…" required={!google} />
        {!google && (
          <a href="https://meet.new" target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm text-gold-300 hover:underline">
            <ExternalLink size={14} aria-hidden="true" /> Get a link from meet.new, then paste it here
          </a>
        )}
      </div>
      {whatsapp && (
        <label className="flex items-center gap-2 text-sm text-mist">
          <input type="checkbox" name="send" value="1" defaultChecked className="h-4 w-4 accent-[#d4a24c]" />
          Send the invitation on WhatsApp now
        </label>
      )}
      {state?.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
      <button className="btn-gold" disabled={pending || !picked.size}>
        <CalendarPlus size={16} aria-hidden="true" /> {pending ? "Scheduling…" : "Schedule meeting"}
      </button>
    </form>
  );
}
