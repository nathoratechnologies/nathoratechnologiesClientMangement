import Link from "next/link";
import { listUsers } from "@/lib/db";
import { groupHours, listBugs, listEntries, listProjects, listRunning, listStaffProjects, requestTime } from "@/lib/portal";
import { requireUser } from "@/lib/auth";
import { createTask } from "@/lib/portal-actions";
import { OPEN_BUG_STATUSES } from "@/lib/portal-config";
import { PageTitle } from "@/components/dash/ui";
import { TaskForm } from "@/components/dash/PortalForms";
import { HoursSummary, WorkRow } from "@/components/dash/work-ui";

/** Admin: every task, with a form to give new ones. Staff: tasks and bugs assigned to them, each with a timer. */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ staff?: string; show?: string }> }) {
  const user = await requireUser(["ADMIN", "STAFF"]);
  const { staff: staffFilter, show } = await searchParams;
  const isAdmin = user.role === "ADMIN";

  const [items, running, entries, team, projects] = await Promise.all([
    listBugs(isAdmin ? {} : { assignedToId: user.id }),
    listRunning(isAdmin ? undefined : user.id),
    listEntries(isAdmin ? {} : { userId: user.id }),
    isAdmin ? listUsers().then((u) => u.filter((x) => x.active && x.role !== "USER")) : Promise.resolve([]),
    isAdmin ? listProjects() : listStaffProjects(user.id),
  ]);
  const now = await requestTime();
  const hours = Object.fromEntries(groupHours(entries.filter((e) => e.bugId), (e) => [e.bugId!, ""]).map((r) => [r.key, r.ms]));
  const runningOf = (userId: string | null) => (userId ? (running.find((r) => r.userId === userId) ?? null) : null);

  // Admin manages tasks here (bugs have their own page); staff see all their work.
  const scoped = (isAdmin ? items.filter((b) => b.kind === "TASK") : items).filter((b) => !staffFilter || b.assignedToId === staffFilter);
  const open = scoped.filter((b) => OPEN_BUG_STATUSES.includes(b.status));
  const list = show === "all" ? scoped : open;
  const link = (q: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ staff: staffFilter, show, ...q }).filter(([, v]) => v) as [string, string][]);
    return `/dashboard/tasks${p.size ? `?${p}` : ""}`;
  };
  const chip = (active: boolean) =>
    `rounded-full border px-4 py-2 text-sm font-medium whitespace-nowrap ${active ? "border-gold-500 bg-gold-500/15 text-gold-300" : "border-white/12 text-mist hover:border-white/30"}`;

  return (
    <>
      <PageTitle
        title={isAdmin ? "Tasks" : "My tasks & bugs"}
        sub={isAdmin ? `${open.length} open · give work to your staff and track time on each task` : "Press Start on what you are working on; only one timer runs at a time"}
      />
      <div className={`grid gap-6 ${isAdmin ? "lg:grid-cols-[1fr_380px]" : ""}`}>
        <div>
          {isAdmin && (
            <div className="mb-6 space-y-4">
              {projects
                .filter((p) => open.some((b) => b.projectId === p.id))
                .map((p) => (
                  <HoursSummary key={p.id} project={p} entries={entries.filter((e) => e.projectId === p.id)} tasks={items.filter((b) => b.kind === "TASK" && b.projectId === p.id)} now={now} />
                ))}
            </div>
          )}
          <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
            <Link href={link({ show: undefined })} className={chip(show !== "all")}>Open <span className="text-xs opacity-70">{open.length}</span></Link>
            <Link href={link({ show: "all" })} className={chip(show === "all")}>All <span className="text-xs opacity-70">{scoped.length}</span></Link>
            {isAdmin && <span className="mx-1 w-px bg-white/10" aria-hidden="true" />}
            {isAdmin && <Link href={link({ staff: undefined })} className={chip(!staffFilter)}>Everyone</Link>}
            {isAdmin && team.map((t) => <Link key={t.id} href={link({ staff: t.id })} className={chip(staffFilter === t.id)}>{t.name}</Link>)}
          </div>
          {list.length ? (
            <ul className="card divide-y divide-white/5 overflow-hidden">
              {list.map((b) => (
                <WorkRow
                  key={b.id}
                  item={b}
                  running={isAdmin ? runningOf(b.assignedToId) : runningOf(user.id)}
                  hoursMs={hours[b.id]}
                  admin={isAdmin}
                  forUserId={isAdmin ? (b.assignedToId ?? undefined) : undefined}
                  showAssignee={isAdmin}
                />
              ))}
            </ul>
          ) : (
            <div className="card p-10 text-center text-mist">{show === "all" ? "No tasks yet." : "Nothing open. 🎉"}</div>
          )}
          {isAdmin && <p className="mt-3 text-xs text-mist">Start on a row starts the timer for the person the task is assigned to.</p>}
        </div>
        {isAdmin && (
          <div className="card h-fit p-6">
            <h2 className="font-display mb-1 font-semibold">New task</h2>
            <p className="mb-5 text-sm text-mist">The staff member sees it under My tasks and is added to the project.</p>
            {projects.length ? (
              <TaskForm
                action={createTask.bind(null, null)}
                staff={team.map((t) => ({ id: t.id, name: t.name }))}
                projects={projects.map((p) => ({ id: p.id, label: `${p.clientName} · ${p.name}` })).sort((a, b) => a.label.localeCompare(b.label))}
                defaultAssignee={staffFilter}
              />
            ) : (
              <p className="text-sm text-mist">Create a project first.</p>
            )}
          </div>
        )}
      </div>
    </>
  );
}
