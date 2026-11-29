import Link from "next/link";
import { listUsers } from "@/lib/db";
import { listBugs, listEntries, listProjects, listRunning, requestTime } from "@/lib/portal";
import { requireUser } from "@/lib/auth";
import { OPEN_BUG_STATUSES, fmtDuration } from "@/lib/portal-config";
import { msSince, periodStarts } from "@/lib/periods";
import { PageTitle } from "@/components/dash/ui";
import { Badge } from "@/components/dash/portal-ui";
import { LiveClock } from "@/components/dash/Live";
import { AddUserForm } from "../users/AddUserForm";

export default async function StaffPage() {
  await requireUser(["ADMIN"]);
  const [users, bugs, entries, running, projects] = await Promise.all([listUsers(), listBugs(), listEntries(), listRunning(), listProjects()]);
  const now = await requestTime();
  const p = periodStarts(now);
  const staff = users.filter((u) => u.role === "STAFF").sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));

  return (
    <>
      <PageTitle title="Staff" sub="Projects, tasks, timers and hours of each team member" />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        {staff.length ? (
          <ul className="card h-fit divide-y divide-white/5 overflow-hidden">
            {staff.map((s) => {
              const mine = entries.filter((e) => e.userId === s.id);
              const run = running.find((r) => r.userId === s.id);
              const work = bugs.filter((b) => b.assignedToId === s.id && OPEN_BUG_STATUSES.includes(b.status));
              const projectIds = new Set([...projects.filter((x) => x.team[s.id]).map((x) => x.id), ...bugs.filter((b) => b.assignedToId === s.id).map((b) => b.projectId)]);
              return (
                <li key={s.id}>
                  <Link href={`/dashboard/staff/${s.id}`} className="flex flex-wrap items-center gap-4 px-5 py-4 hover:bg-white/[0.04]">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">
                        {s.name} {!s.active && <span className="text-xs font-normal text-red-300">(disabled)</span>}
                      </p>
                      <p className="truncate text-sm text-mist">
                        {projectIds.size} project{projectIds.size === 1 ? "" : "s"} · {work.filter((b) => b.kind === "TASK").length} open tasks · {work.filter((b) => b.kind === "BUG").length} open bugs
                      </p>
                      {run && (
                        <p className="mt-1 flex items-center gap-2 truncate text-xs text-emerald-200">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
                          {run.bugTitle ?? run.projectName} · <LiveClock startedAt={run.startedAt.toISOString()} />
                        </p>
                      )}
                    </div>
                    <div className="text-right text-sm tabular-nums">
                      <p className="font-semibold">{fmtDuration(msSince(mine, p.day, now))}</p>
                      <p className="text-xs text-mist">today</p>
                    </div>
                    {run ? <Badge tone="green">Working</Badge> : <Badge tone="muted">Idle</Badge>}
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="card p-10 text-center text-mist">No staff yet. Add someone with the form.</div>
        )}
        <div className="card h-fit p-6">
          <h2 className="font-display mb-5 font-semibold">Add a staff member</h2>
          <AddUserForm />
        </div>
      </div>
    </>
  );
}
