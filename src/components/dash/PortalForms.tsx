"use client";

import { useActionState } from "react";
import type { FormState } from "@/lib/actions";
import { Loader2, Play } from "lucide-react";
import { addTaskHours, adminCreateClient, startTimer } from "@/lib/portal-actions";
import { CURRENCIES, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, PRIORITIES, PROJECT_STATUSES, PROJECT_STATUS_LABEL, TASK_STATUSES, TASK_STATUS_LABEL, UPDATE_KINDS, UPDATE_KIND_LABEL } from "@/lib/portal-config";

type Action = (state: FormState, f: FormData) => Promise<FormState>;

function Result({ state }: { state: FormState }) {
  if (state?.error) return <p role="alert" className="text-sm text-red-300">{state.error}</p>;
  if (state?.ok) return <p role="status" className="text-sm break-words text-emerald-300">{state.message}</p>;
  return null;
}

/** Wraps a form so it resets after a successful submit and shows the result. */
function useForm(action: Action) {
  const [state, run, pending] = useActionState<FormState, FormData>(action, undefined);
  return { state, run, pending, key: state?.ok ? state.message : "form" };
}

export function AddClientForm() {
  const { state, run, pending, key } = useForm(adminCreateClient);
  return (
    <form action={run} className="grid gap-4" key={key}>
      <div>
        <label className="label" htmlFor="c-name">Contact name</label>
        <input id="c-name" name="name" className="input" required />
      </div>
      <div>
        <label className="label" htmlFor="c-company">Company</label>
        <input id="c-company" name="company" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="c-username">Username (for login)</label>
        <input id="c-username" name="username" className="input" required minLength={3} autoCapitalize="none" spellCheck={false} placeholder="e.g. acme" />
      </div>
      <div>
        <label className="label" htmlFor="c-pass">Password</label>
        <input id="c-pass" name="password" type="text" className="input" required minLength={6} autoComplete="off" />
      </div>
      <div>
        <label className="label" htmlFor="c-email">Email (optional)</label>
        <input id="c-email" name="email" type="email" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="c-phone">Phone / WhatsApp (optional)</label>
        <input id="c-phone" name="phone" type="tel" className="input" />
      </div>
      <Result state={state} />
      <button className="btn-gold" disabled={pending}>{pending ? "Creating…" : "Create client login"}</button>
    </form>
  );
}

export function ResetPasswordForm({ action }: { action: Action }) {
  const { state, run, pending, key } = useForm(action);
  return (
    <form action={run} className="grid gap-3" key={key}>
      <label className="label !mb-0" htmlFor="rp-pass">New password</label>
      <div className="flex gap-2">
        <input id="rp-pass" name="password" type="text" className="input" required minLength={6} autoComplete="off" />
        <button className="btn-ghost !px-4 whitespace-nowrap" disabled={pending}>{pending ? "…" : "Set"}</button>
      </div>
      <Result state={state} />
    </form>
  );
}

type ProjectDefaults = { name: string; description: string; status: string; hourlyRate: number; currency: string; liveUrl: string | null };

export function ProjectForm({ action, defaults, submit }: { action: Action; defaults?: ProjectDefaults; submit: string }) {
  const [state, run, pending] = useActionState<FormState, FormData>(action, undefined);
  const d = defaults ?? { name: "", description: "", status: "PLANNING", hourlyRate: 0, currency: "INR", liveUrl: "" };
  return (
    <form action={run} className="grid gap-4">
      <div>
        <label className="label" htmlFor="p-name">Project name</label>
        <input id="p-name" name="name" className="input" required defaultValue={d.name} />
      </div>
      <div>
        <label className="label" htmlFor="p-desc">Description</label>
        <textarea id="p-desc" name="description" rows={3} className="input resize-none" defaultValue={d.description} />
      </div>
      <div>
        <label className="label" htmlFor="p-status">Status</label>
        <select id="p-status" name="status" className="input" defaultValue={d.status}>
          {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-[1fr_110px] gap-3">
        <div>
          <label className="label" htmlFor="p-rate">Rate per hour</label>
          <input id="p-rate" name="hourlyRate" type="number" min={0} step="0.01" inputMode="decimal" className="input" defaultValue={d.hourlyRate || ""} placeholder="0" />
        </div>
        <div>
          <label className="label" htmlFor="p-cur">Currency</label>
          <select id="p-cur" name="currency" className="input" defaultValue={d.currency}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="p-url">Live / staging URL (optional)</label>
        <input id="p-url" name="liveUrl" type="url" className="input" defaultValue={d.liveUrl ?? ""} placeholder="https://" />
      </div>
      <Result state={state} />
      <button className="btn-gold" disabled={pending}>{pending ? "Saving…" : submit}</button>
    </form>
  );
}

export function ReportBugForm({ action }: { action: Action }) {
  const [state, run, pending] = useActionState<FormState, FormData>(action, undefined);
  return (
    <form action={run} className="grid gap-4">
      <div>
        <label className="label" htmlFor="b-title">What&apos;s wrong? (short title)</label>
        <input id="b-title" name="title" className="input" required minLength={4} placeholder="e.g. Checkout button does nothing" />
      </div>
      <div>
        <label className="label" htmlFor="b-desc">Details</label>
        <textarea
          id="b-desc"
          name="description"
          rows={5}
          className="input resize-y"
          required
          minLength={10}
          placeholder={"Which page? What did you do? What happened, and what did you expect?\nYou can paste links to screenshots here."}
        />
      </div>
      <div>
        <label className="label" htmlFor="b-pri">How urgent?</label>
        <select id="b-pri" name="priority" className="input" defaultValue="MEDIUM">
          {PRIORITIES.map((p) => <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</option>)}
        </select>
      </div>
      <Result state={state} />
      <button className="btn-gold" disabled={pending}>{pending ? "Sending…" : "Report bug"}</button>
    </form>
  );
}

export function PostUpdateForm({ action }: { action: Action }) {
  const { state, run, pending, key } = useForm(action);
  return (
    <form action={run} className="grid gap-4" key={key}>
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <div>
          <label className="label" htmlFor="u-kind">Type</label>
          <select id="u-kind" name="kind" className="input" defaultValue="FEATURE">
            {UPDATE_KINDS.map((k) => <option key={k} value={k}>{UPDATE_KIND_LABEL[k]}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="u-title">What changed?</label>
          <input id="u-title" name="title" className="input" required minLength={3} placeholder="e.g. Added online payment page" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="u-body">Details (optional)</label>
        <textarea id="u-body" name="body" rows={3} className="input resize-y" />
      </div>
      <Result state={state} />
      <button className="btn-gold justify-self-start" disabled={pending}>{pending ? "Posting…" : "Post update"}</button>
    </form>
  );
}

/**
 * Start-timer form. "Started at" lets you back-date it when you forgot to press Start.
 * `forUserId` (admin only) starts the timer for that staff member instead of yourself.
 */
export function TimerStartForm({ projectId, bugId, compact, forUserId }: { projectId: string; bugId?: string | null; compact?: boolean; forUserId?: string }) {
  const [state, run, pending] = useActionState<FormState, FormData>(startTimer, undefined);
  const id = `${forUserId ?? "me"}-${bugId ?? projectId}`;
  const button = (
    <button className={compact ? "btn-gold !min-h-10 !px-4 !py-2 text-sm" : "btn-gold w-full"} disabled={pending} aria-busy={pending}>
      {pending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Play size={compact ? 12 : 16} fill="currentColor" aria-hidden="true" />}
      {pending ? "Starting…" : compact ? "Start" : "Start timer"}
    </button>
  );
  return (
    <form action={run} className={compact ? "grid justify-items-end gap-1" : "grid gap-3"}>
      <input type="hidden" name="projectId" value={projectId} />
      {bugId && <input type="hidden" name="bugId" value={bugId} />}
      {forUserId && <input type="hidden" name="userId" value={forUserId} />}
      {!compact && (
        <>
          <label htmlFor={`note-${id}`} className="sr-only">What are you working on?</label>
          <input id={`note-${id}`} name="note" className="input" placeholder="What are you working on? (optional)" />
          <div className="flex items-center gap-3">
            <label htmlFor={`start-${id}`} className="text-sm whitespace-nowrap text-mist">Started at</label>
            <input id={`start-${id}`} name="startAt" type="time" className="input !py-2" aria-describedby={`start-help-${id}`} />
          </div>
          <p id={`start-help-${id}`} className="-mt-1 text-xs text-mist/70">Leave empty to start now. Forgot to press Start? Enter when you began, e.g. 07:30.</p>
        </>
      )}
      {button}
      {state?.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
    </form>
  );
}

/** Adds the hours worked on a task on one day, for work done without a timer. */
export function TaskHoursForm({ taskId }: { taskId: string }) {
  const { state, run, pending, key } = useForm(addTaskHours.bind(null, taskId));
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-gold-300 hover:underline">Add hours</summary>
      <form action={run} key={key} className="mt-2 flex flex-wrap items-center gap-2">
        <input type="date" name="date" aria-label="Day worked" required className="input !w-44" />
        <input type="number" name="hours" aria-label="Hours worked that day" required min="0.25" max="16" step="0.25" placeholder="Hours" className="input !w-28" />
        <button className="btn-ghost !min-h-10 !px-4 !py-2 text-sm" disabled={pending}>{pending ? "Adding…" : "Add"}</button>
        <Result state={state} />
      </form>
    </details>
  );
}

/** Inline editor for a finished time entry (values are in India time). */
export function EditTimeForm({ action, date, from, to, note, hours, tasks, bugId }: { action: Action; date: string; from: string; to: string; note: string; hours?: number; tasks?: { id: string; title: string }[]; bugId?: string | null }) {
  const { state, run, pending } = useForm(action);
  return (
    <details className="mt-1 print:hidden">
      <summary className="cursor-pointer text-xs text-gold-300 hover:underline">Edit time</summary>
      <form action={run} className="mt-2 grid max-w-xs gap-2" key={`${date}${from}${to}${note}${bugId}`}>
        <input type="date" name="date" aria-label="Date" defaultValue={date} required className="input" />
        {hours !== undefined ? (
          <input type="number" name="hours" aria-label="Hours" defaultValue={hours} min="0.01" max="16" step="0.01" required className="input" />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <input type="time" name="from" aria-label="From" defaultValue={from} required className="input" />
            <input type="time" name="to" aria-label="To" defaultValue={to} required className="input" />
          </div>
        )}
        {tasks && (
          <select name="bugId" aria-label="Task" defaultValue={bugId ?? ""} className="input">
            <option value="">General work (no task)</option>
            {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        )}
        <input name="note" aria-label="Note" defaultValue={note} maxLength={300} placeholder="Note" className="input" />
        <Result state={state} />
        <button className="btn-gold !min-h-10 !py-2 text-sm" disabled={pending}>{pending ? "Saving…" : "Save time"}</button>
      </form>
    </details>
  );
}

export function ManualTimeForm({
  action,
  people,
  bugs,
  meId,
  defaultBugId,
  projects,
}: {
  action: Action;
  people?: { id: string; name: string }[];
  bugs: { id: string; title: string; kind?: string }[];
  /** Pre-selected person (the admin's own id, or the staff member whose page this is). */
  meId: string;
  defaultBugId?: string;
  /** Lets the person pick the project (when the form isn't bound to one). Tasks then list their project. */
  projects?: { id: string; label: string }[];
}) {
  const { state, run, pending, key } = useForm(action);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  return (
    <form action={run} className="grid gap-4" key={key}>
      <div className={`grid gap-3 ${people?.length ? "sm:grid-cols-2" : ""}`}>
        {people && people.length > 0 && (
          <div>
            <label className="label" htmlFor="m-user">Who worked</label>
            <select id="m-user" name="userId" className="input" defaultValue={meId}>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="m-date">Date</label>
          <input id="m-date" name="date" type="date" className="input" defaultValue={today} max={today} required />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="m-from">From</label>
          <input id="m-from" name="from" type="time" className="input" required />
        </div>
        <div>
          <label className="label" htmlFor="m-to">To</label>
          <input id="m-to" name="to" type="time" className="input" required />
        </div>
      </div>
      {projects && (
        <div>
          <label className="label" htmlFor="m-project">Project (used when no task / bug is chosen)</label>
          <select id="m-project" name="projectId" className="input" defaultValue={projects[0]?.id}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
      )}
      {defaultBugId ? (
        <input type="hidden" name="bugId" value={defaultBugId} />
      ) : (
        <div>
          <label className="label" htmlFor="m-bug">Task / bug (optional)</label>
          <select id="m-bug" name="bugId" className="input" defaultValue="">
            <option value="">General project work</option>
            {bugs.map((b) => <option key={b.id} value={b.id}>{b.kind === "TASK" ? "Task" : "Bug"}: {b.title}</option>)}
          </select>
        </div>
      )}
      <div>
        <label className="label" htmlFor="m-note">Note</label>
        <input id="m-note" name="note" className="input" placeholder="What was done" />
      </div>
      <Result state={state} />
      <button className="btn-ghost justify-self-start" disabled={pending}>{pending ? "Adding…" : "Add time"}</button>
    </form>
  );
}

type UserDetails = { name: string; email: string; username: string; phone: string; company: string; address: string; notes: string };

/** Admin form for all of a person's details. */
export function EditUserForm({ action, user, isClient }: { action: Action; user: UserDetails; isClient: boolean }) {
  const [state, run, pending] = useActionState<FormState, FormData>(action, undefined);
  return (
    <form action={run} className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="e-name">{isClient ? "Contact name" : "Name"}</label>
          <input id="e-name" name="name" className="input" required defaultValue={user.name} />
        </div>
        <div>
          <label className="label" htmlFor="e-company">Company</label>
          <input id="e-company" name="company" className="input" defaultValue={user.company} />
        </div>
        <div>
          <label className="label" htmlFor="e-username">Username (login)</label>
          <input id="e-username" name="username" className="input" defaultValue={user.username} autoCapitalize="none" spellCheck={false} />
        </div>
        <div>
          <label className="label" htmlFor="e-email">Email (login)</label>
          <input id="e-email" name="email" type="email" className="input" defaultValue={user.email} />
        </div>
        <div>
          <label className="label" htmlFor="e-phone">Phone / WhatsApp</label>
          <input id="e-phone" name="phone" type="tel" className="input" defaultValue={user.phone} placeholder="+91 98765 43210" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="e-address">Address</label>
        <textarea id="e-address" name="address" rows={2} className="input resize-y" defaultValue={user.address} />
      </div>
      <div>
        <label className="label" htmlFor="e-notes">Other details</label>
        <textarea id="e-notes" name="notes" rows={4} className="input resize-y" defaultValue={user.notes} placeholder="GST number, website, other contacts, anything you want to remember" />
      </div>
      <Result state={state} />
      <button className="btn-gold justify-self-start" disabled={pending}>{pending ? "Saving…" : "Save details"}</button>
    </form>
  );
}

/** Inline "rate per hour" editor (accepts 1,500 or ₹1500 as well as 1500). */
export function RateForm({ action, rate, currency }: { action: Action; rate: number; currency: string }) {
  const [state, run, pending] = useActionState<FormState, FormData>(action, undefined);
  return (
    <form action={run} className="grid gap-2">
      <label className="label !mb-0" htmlFor="rate-input">Rate per hour</label>
      <div className="flex flex-wrap gap-2">
        <select name="currency" defaultValue={currency} className="input !w-24 !py-2" aria-label="Currency">
          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input id="rate-input" name="hourlyRate" inputMode="decimal" defaultValue={rate || ""} placeholder="e.g. 500" className="input !w-36 !py-2" required />
        <button className="btn-gold !min-h-10 !px-5 !py-2" disabled={pending}>{pending ? "Saving…" : "Save rate"}</button>
      </div>
      <Result state={state} />
    </form>
  );
}

/**
 * Record a payment received. Pass `projects` to let the admin choose which project it is for.
 * "Work from / to" marks those work days paid; saving opens the invoice.
 */
export function PaymentForm({
  action,
  today,
  projects,
  defaults,
}: {
  action: Action;
  today: string;
  projects?: { id: string; label: string }[];
  defaults?: { amount?: string; from?: string; to?: string; note?: string };
}) {
  const { state, run, pending, key } = useForm(action);
  return (
    <form action={run} className="grid gap-4" key={key}>
      {projects && (
        <div>
          <label className="label" htmlFor="pay-project">Project</label>
          <select id="pay-project" name="projectId" className="input" required defaultValue="">
            <option value="" disabled>Choose a project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="pay-amount">Amount received</label>
          <input id="pay-amount" name="amount" inputMode="decimal" className="input" required placeholder="e.g. 14400" defaultValue={defaults?.amount} />
        </div>
        <div>
          <label className="label" htmlFor="pay-date">Date</label>
          <input id="pay-date" name="paidOn" type="date" className="input" defaultValue={today} max={today} required />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="pay-method">Paid by</label>
          <select id="pay-method" name="method" className="input" defaultValue="UPI">
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pay-ref">Reference (optional)</label>
          <input id="pay-ref" name="reference" className="input" placeholder="UPI / UTR no." />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="pay-note">What it is for (optional)</label>
        <input id="pay-note" name="note" className="input" placeholder="e.g. Phase 1 advance (30%)" defaultValue={defaults?.note} />
      </div>
      <fieldset className="grid gap-2 rounded-xl border border-white/10 p-3">
        <legend className="px-1 text-sm text-mist">Pays for work done (optional)</legend>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="pay-from">From</label>
            <input id="pay-from" name="coversFrom" type="date" className="input" max={today} defaultValue={defaults?.from} />
          </div>
          <div>
            <label className="label" htmlFor="pay-to">To</label>
            <input id="pay-to" name="coversTo" type="date" className="input" max={today} defaultValue={defaults?.to} />
          </div>
        </div>
        <p className="text-xs text-mist/70">Work days in this range are marked paid and listed on the invoice.</p>
      </fieldset>
      <Result state={state} />
      <button className="btn-gold" disabled={pending}>{pending ? "Saving…" : "Record payment & make invoice"}</button>
    </form>
  );
}

/** Admin: give a task to a staff member. Pass `projects` when the project isn't fixed by the page. */
export function TaskForm({
  action,
  staff,
  projects,
  defaultAssignee,
}: {
  action: Action;
  staff: { id: string; name: string }[];
  projects?: { id: string; label: string }[];
  defaultAssignee?: string;
}) {
  const { state, run, pending, key } = useForm(action);
  return (
    <form action={run} className="grid gap-4" key={key}>
      {projects && (
        <div>
          <label className="label" htmlFor="t-project">Project</label>
          <select id="t-project" name="projectId" className="input" required defaultValue="">
            <option value="" disabled>Choose a project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
      )}
      <div>
        <label className="label" htmlFor="t-title">Task</label>
        <input id="t-title" name="title" className="input" required minLength={3} placeholder="e.g. Build the login page" />
      </div>
      <div>
        <label className="label" htmlFor="t-desc">Details (optional)</label>
        <textarea id="t-desc" name="description" rows={3} className="input resize-y" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="t-assignee">Assign to</label>
          <select id="t-assignee" name="assignedToId" className="input" defaultValue={defaultAssignee ?? ""}>
            <option value="">Not assigned</option>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="t-pri">Priority</label>
          <select id="t-pri" name="priority" className="input" defaultValue="MEDIUM">
            {PRIORITIES.map((p) => <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="t-status">Status</label>
        <select id="t-status" name="status" className="input" defaultValue="">
          <option value="">Automatic (New / Active)</option>
          {TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      <fieldset className="grid grid-cols-2 gap-3">
        <legend className="mb-2 text-sm text-mist">Already worked on it? (optional, adds to that day&apos;s bill)</legend>
        <input type="date" name="date" aria-label="Day worked" className="input" />
        <input type="number" name="hours" aria-label="Hours worked that day" min="0.25" max="16" step="0.25" placeholder="Hours" className="input" />
      </fieldset>
      <Result state={state} />
      <button className="btn-gold" disabled={pending}>{pending ? "Creating…" : "Create task"}</button>
    </form>
  );
}

/** One-select form: add a staff member to a project (or a project to a staff member). */
export function PickForm({ action, name, label, options, submit }: { action: Action; name: string; label: string; options: { id: string; label: string }[]; submit: string }) {
  const { state, run, pending, key } = useForm(action);
  if (!options.length) return null;
  return (
    <form action={run} className="grid gap-2" key={key}>
      <label className="label !mb-0" htmlFor={`pick-${name}`}>{label}</label>
      <div className="flex gap-2">
        <select id={`pick-${name}`} name={name} className="input" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <button className="btn-ghost !px-4 whitespace-nowrap" disabled={pending}>{pending ? "…" : submit}</button>
      </div>
      <Result state={state} />
    </form>
  );
}
