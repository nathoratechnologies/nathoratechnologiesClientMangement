import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FolderKanban, Pencil, Phone, X } from "lucide-react";
import { getUserById, listUsers } from "@/lib/db";
import { entryMs, groupHours, listBugs, listEntries, listProjects, listRunning, requestTime } from "@/lib/portal";
import { requireUser } from "@/lib/auth";
import { addManualTime, addStaffToProject, createTask, removeFromTeam } from "@/lib/portal-actions";
import { OPEN_BUG_STATUSES, fmtDuration } from "@/lib/portal-config";
import { msSince, periodStarts } from "@/lib/periods";
import { Stat } from "@/components/dash/portal-ui";
import { ManualTimeForm, PickForm, TaskForm, TimerStartForm } from "@/components/dash/PortalForms";
import { StopTimerForm } from "@/components/dash/TimerControl";
import { TimeTable } from "@/components/dash/TimeTable";
import { ConfirmButton, LiveClock } from "@/components/dash/Live";
import { WorkRow } from "@/components/dash/work-ui";

/** Admin view of one staff member: their projects, tasks & bugs (with timers the admin can run for them) and hours. */
export default async function StaffDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ show?: string }> }) {
  const [{ id }, { show }] = await Promise.all([params, searchParams]);
  await requireUser(["ADMIN"]);
  const person = await getUserById(id);
  if (!person || person.role === "USER") notFound();

  const [work, entries, running, projects, team] = await Promise.all([
    listBugs({ assignedToId: id }),
    listEntries({ userId: id }),
    listRunning(id).then((r) => r[0] ?? null),
    listProjects(),
    listUsers().then((u) => u.filter((x) => x.active && x.role !== "USER")),
  ]);
  const now = await requestTime();
  const p = periodStarts(now);
  const viaWork = new Set(work.map((b) => b.projectId));
  const theirs = projects.filter((x) => x.team[id] || viaWork.has(x.id));
  const others = projects.filter((x) => !theirs.includes(x));
  const hours = Object.fromEntries(groupHours(entries.filter((e) => e.bugId), (e) => [e.bugId!, ""], now).map((r) => [r.key, r.ms]));
  const perProject = Object.fromEntries(groupHours(entries, (e) => [e.projectId, ""], now).map((r) => [r.key, r.ms]));
  const visible = (show === "all" ? work : work.filter((b) => OPEN_BUG_STATUSES.includes(b.status)));
  const label = (x: { clientName: string; name: string }) => `${x.clientName} · ${x.name}`;

  return (
    <>
      <Link href="/dashboard/staff" className="mb-6 inline-flex items-center gap-2 text-sm text-mist hover:text-white">
        <ArrowLeft size={16} aria-hidden="true" /> All staff
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-mist">{person.role === "ADMIN" ? "Admin" : "Staff"}{person.active ? "" : " · disabled"}</p>
          <h1 className="font-display text-2xl font-bold sm:text-3xl">{person.name}</h1>
          <p className="mt-1 text-sm text-mist">{person.phone ?? "No phone saved"} · {person.email}</p>
        </div>
        <div className="flex gap-2">
          {person.phone && <a href={`tel:${person.phone}`} className="btn-ghost"><Phone size={16} aria-hidden="true" /> Call</a>}
          <Link href={`/dashboard/users/${id}`} className="btn-ghost"><Pencil size={16} aria-hidden="true" /> Edit</Link>
        </div>
      </div>

      {running && (
        <div className="card mb-6 flex flex-wrap items-center gap-4 border-emerald-400/40 bg-emerald-500/[0.06] p-5">
          <span className="h-3 w-3 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-mist">Working now on</p>
            <Link href={running.bugId ? `/dashboard/bugs/${running.bugId}` : `/dashboard/projects/${running.projectId}`} className="font-semibold hover:underline">
              {running.bugTitle ? `${running.bugTitle} · ` : ""}{running.projectName}
            </Link>
          </div>
          <LiveClock startedAt={running.startedAt.toISOString()} className="text-3xl font-bold text-emerald-200" />
          <StopTimerForm entryId={running.id} admin compact />
        </div>
      )}

      <div className="mb-10 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Today" value={fmtDuration(msSince(entries, p.day, now))} />
        <Stat label="This week" value={fmtDuration(msSince(entries, p.week, now))} />
        <Stat label="This month" value={fmtDuration(msSince(entries, p.month, now))} />
        <Stat label="All time" value={fmtDuration(entries.reduce((s, e) => s + entryMs(e, now), 0))} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-8">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold">Projects &amp; work</h2>
            <Link href={`/dashboard/staff/${id}${show === "all" ? "" : "?show=all"}`} scroll={false} className="text-sm font-semibold text-gold-400 hover:underline">
              {show === "all" ? "Show open only" : "Show done too"}
            </Link>
          </div>
          {theirs.length ? (
            theirs.map((proj) => {
              const items = visible.filter((b) => b.projectId === proj.id);
              const general = running && running.projectId === proj.id && !running.bugId;
              return (
                <section key={proj.id} className="card overflow-hidden">
                  <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-5 py-4">
                    <FolderKanban size={18} className="text-gold-400" aria-hidden="true" />
                    <Link href={`/dashboard/projects/${proj.id}`} className="min-w-0 flex-1 hover:underline">
                      <p className="truncate font-semibold">{proj.name}</p>
                      <p className="truncate text-xs text-mist">{proj.clientName} · {fmtDuration(perProject[proj.id] ?? 0)} logged</p>
                    </Link>
                    {!general && <TimerStartForm projectId={proj.id} forUserId={id} compact />}
                    {proj.team[id] && (
                      <form action={removeFromTeam.bind(null, proj.id, id)}>
                        <ConfirmButton message={`Remove ${person.name} from ${proj.name}? Their assigned tasks stay.`} className="flex h-9 w-9 items-center justify-center rounded-full text-mist hover:bg-red-500/10 hover:text-red-200">
                          <X size={15} aria-label="Remove from project" />
                        </ConfirmButton>
                      </form>
                    )}
                  </div>
                  {items.length ? (
                    <ul className="divide-y divide-white/5">
                      {items.map((b) => <WorkRow key={b.id} item={b} running={running} hoursMs={hours[b.id]} forUserId={id} admin showProject={false} />)}
                    </ul>
                  ) : (
                    <p className="px-5 py-4 text-sm text-mist">No {show === "all" ? "" : "open "}tasks or bugs here. Start above logs general project work.</p>
                  )}
                </section>
              );
            })
          ) : (
            <div className="card p-8 text-center text-sm text-mist">Not on any project yet. Add one on the right.</div>
          )}

          <section>
            <h2 className="font-display mb-4 text-lg font-semibold">Recent time</h2>
            <TimeTable entries={entries.slice(0, 60)} now={now} showProject canDelete />
          </section>
        </div>

        <div className="space-y-6">
          {others.length > 0 && (
            <div className="card p-5">
              <PickForm action={addStaffToProject.bind(null, id)} name="projectId" label="Add to a project" options={others.map((x) => ({ id: x.id, label: label(x) }))} submit="Add" />
            </div>
          )}
          {projects.length > 0 && (
            <div className="card p-5">
              <h2 className="font-display mb-4 font-semibold">Give a task</h2>
              <TaskForm
                action={createTask.bind(null, null)}
                staff={team.map((t) => ({ id: t.id, name: t.name }))}
                defaultAssignee={id}
                projects={[...theirs, ...others].map((x) => ({ id: x.id, label: label(x) }))}
              />
            </div>
          )}
          {theirs.length > 0 && (
            <details className="card p-5">
              <summary className="font-display cursor-pointer font-semibold">Forgot the timer? Add time for {person.name.split(" ")[0]}</summary>
              <p className="mt-2 mb-4 text-sm text-mist">Enter when they started and finished, e.g. 07:30 → 10:15.</p>
              <ManualTimeForm
                action={addManualTime.bind(null, "")}
                people={[{ id, name: person.name }]}
                meId={id}
                projects={theirs.map((x) => ({ id: x.id, label: label(x) }))}
                bugs={work.filter((b) => b.status !== "CLOSED").map((b) => ({ id: b.id, title: `${b.title} (${b.projectName})`, kind: b.kind }))}
              />
            </details>
          )}
        </div>
      </div>
    </>
  );
}
