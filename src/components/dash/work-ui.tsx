import Link from "next/link";
import { Bug as BugIcon, ListChecks } from "lucide-react";
import type { Bug, TimeEntry } from "@/lib/portal";
import { fmtDuration } from "@/lib/portal-config";
import { BugStatusBadge, PriorityBadge } from "./portal-ui";
import { LiveClock } from "./Live";
import { StopTimerForm } from "./TimerControl";
import { TimerStartForm } from "./PortalForms";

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
      </div>
      {active ? (
        <div className="flex items-center gap-3">
          <LiveClock startedAt={running!.startedAt.toISOString()} className="text-emerald-200" />
          <StopTimerForm entryId={running!.id} admin={false} compact />
        </div>
      ) : (
        !closed && (forUserId || !admin) && <TimerStartForm projectId={item.projectId} bugId={item.id} forUserId={forUserId} compact />
      )}
    </li>
  );
}
