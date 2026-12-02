import Link from "next/link";
import { Bug as BugIcon, ListChecks } from "lucide-react";
import { entryMs, totalMs, type Bug, type Project, type TimeEntry } from "@/lib/portal";
import { updateBug } from "@/lib/portal-actions";
import { amountFor, fmtDuration, fmtMoney, statusChoices, statusLabels } from "@/lib/portal-config";
import { BugStatusBadge, PriorityBadge } from "./portal-ui";
import { LiveClock, StatusSelect } from "./Live";
import { StopTimerForm } from "./TimerControl";
import { TaskHoursForm, TimerStartForm } from "./PortalForms";

/** Hours logged on a project so far, and what still has no hours, so nothing is added twice or missed. */
export function HoursSummary({ project, entries, tasks, now }: { project: Project; entries: TimeEntry[]; tasks: Bug[]; now: number }) {
  const total = totalMs(entries, now);
  const general = totalMs(entries.filter((e) => !e.bugId), now);
  const byDay = new Map<string, number>();
  for (const e of entries) {
    const d = e.startedAt.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    byDay.set(d, (byDay.get(d) ?? 0) + entryMs(e, now));
  }
  const timed = new Set(entries.map((e) => e.bugId));
  // New / Active tasks have not been worked on yet, so missing hours are expected there.
  const missing = tasks.filter((t) => !timed.has(t.id) && !["REPORTED", "ASSIGNED", "CLOSED"].includes(t.status));
  const stat = (label: string, ms: number) => (
    <div>
      <p className="text-xs text-mist">{label}</p>
      <p className="font-display text-xl font-bold tabular-nums">{fmtDuration(ms)}</p>
    </div>
  );
  return (
    <section className="card p-5" aria-label={`Hours so far on ${project.name}`}>
      <h2 className="font-display mb-3 font-semibold">Hours so far · {project.name}</h2>
      <div className="flex flex-wrap gap-x-8 gap-y-3">
        {stat("Total", total)}
        {stat("On tasks / bugs", total - general)}
        {stat("Not on any task", general)}
        {project.hourlyRate > 0 && (
          <div>
            <p className="text-xs text-mist">Amount</p>
            <p className="font-display text-xl font-bold tabular-nums">{fmtMoney(amountFor(total, project.hourlyRate), project.currency)}</p>
          </div>
        )}
      </div>
      {byDay.size > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-gold-300 hover:underline">Day by day</summary>
          <ul className="mt-2 max-w-xs space-y-1">
            {[...byDay.entries()].sort().map(([d, ms]) => (
              <li key={d} className="flex justify-between gap-3 text-mist"><span>{d}</span><span className="tabular-nums">{fmtDuration(ms)}</span></li>
            ))}
          </ul>
        </details>
      )}
      {general > 0 && (
        <p className="mt-3 text-sm text-mist">
          {fmtDuration(general)} is already billed as general work. Before adding hours to a task, check whether it belongs there:{" "}
          <Link href={`/dashboard/projects/${project.id}?tab=billing`} className="text-gold-300 hover:underline">Hours &amp; billing</Link> › Edit time › choose the task.
        </p>
      )}
      {missing.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="font-semibold">No hours yet ({missing.length})</p>
          <ul className="mt-1 list-disc pl-5 text-mist">
            {missing.map((t) => <li key={t.id}><Link href={`/dashboard/bugs/${t.id}`} className="hover:underline">{t.title}</Link></li>)}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * A task or bug with its own Start / Stop timer.
 * `running` is the timer of the person the row is for; `forUserId` (admin) starts it for that staff member.
 */
export function WorkRow({
  item,
  running,
  hoursMs,
  forUserId,
  admin,
  showProject = true,
  showAssignee,
}: {
  item: Bug;
  running: TimeEntry | null;
  hoursMs?: number;
  forUserId?: string;
  admin: boolean;
  showProject?: boolean;
  showAssignee?: boolean;
}) {
  const active = running?.bugId === item.id;
  const closed = item.status === "CLOSED" || item.status === "FIXED";
  const Icon = item.kind === "TASK" ? ListChecks : BugIcon;
  return (
    <li className={`flex flex-wrap items-center gap-3 px-5 py-4 ${active ? "bg-emerald-500/[0.06]" : ""}`}>
      <Icon size={18} className={`shrink-0 ${item.kind === "TASK" ? "text-gold-400" : "text-mist"}`} aria-label={item.kind === "TASK" ? "Task" : "Bug"} />
      <Link href={`/dashboard/bugs/${item.id}`} className="min-w-0 flex-1 hover:underline">
        <p className="truncate font-semibold">{item.title}</p>
        <p className="truncate text-sm text-mist">
          {[showProject ? item.projectName : "", showAssignee ? (item.assignedToName ? `→ ${item.assignedToName}` : "Not assigned") : "", hoursMs ? fmtDuration(hoursMs) : ""].filter(Boolean).join(" · ")}
        </p>
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <PriorityBadge priority={item.priority} />
        <BugStatusBadge status={item.status} kind={item.kind} />
        {item.kind === "TASK" && (
          <StatusSelect
            action={updateBug.bind(null, item.id)}
            value={item.status}
            label={`Status of ${item.title}`}
            options={statusChoices(item.kind, item.status).map((s) => ({ value: s, label: statusLabels(item.kind)[s] }))}
          />
        )}
      </div>
      {active ? (
        <div className="flex items-center gap-3">
          <LiveClock startedAt={running!.startedAt.toISOString()} className="text-emerald-200" />
          <StopTimerForm entryId={running!.id} admin={false} compact />
        </div>
      ) : (
        !closed && (forUserId || !admin) && <TimerStartForm projectId={item.projectId} bugId={item.id} forUserId={forUserId} compact />
      )}
      {admin && item.kind === "TASK" && <div className="w-full pl-8"><TaskHoursForm taskId={item.id} /></div>}
    </li>
  );
}
