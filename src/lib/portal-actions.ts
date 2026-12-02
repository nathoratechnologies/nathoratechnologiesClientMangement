"use server";

import bcrypt from "bcryptjs";
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import * as db from "./db";
import * as portal from "./portal";
import { requireUser, canAccessBug, ownsProject, type CurrentUser } from "./auth";
import { notifyAdmin, sendText, whatsAppConfigured } from "./whatsapp";
import { buildDayBill, buildInvoice, buildRangeBill, dayOf, isDay, ledgerOf, inRange } from "./bill";
import {
  TASK_STATUSES,
  statusChoices,
  statusLabels,
  CURRENCIES,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL,
  PRIORITIES,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABEL,
  UPDATE_KINDS,
  fmtDuration,
  fmtMoney,
} from "./portal-config";
import type { FormState } from "./actions";
import { site } from "./site";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const refresh = () => revalidatePath("/dashboard", "layout");

/* ---------- Clients (admin) ---------- */

const clientSchema = z.object({
  name: z.string().min(2, "Enter the client's name"),
  company: z.string().optional(),
  username: z
    .string()
    .min(3, "Username needs at least 3 characters")
    .max(32, "Username is too long")
    .regex(/^[a-z0-9._-]+$/, "Username: use only letters, numbers, dot, dash or underscore"),
  email: z.union([z.literal(""), z.string().email("Enter a valid email or leave it blank")]),
  phone: z.string().optional(),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export async function adminCreateClient(_: FormState, f: FormData): Promise<FormState> {
  await requireUser(["ADMIN"]);
  const parsed = clientSchema.safeParse({
    name: str(f, "name"),
    company: str(f, "company") || undefined,
    username: str(f, "username").toLowerCase(),
    email: str(f, "email").toLowerCase(),
    phone: str(f, "phone") || undefined,
    password: str(f, "password"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, company, username, email, phone, password } = parsed.data;
  const created = await db.createUser({
    name,
    company: company ?? null,
    username,
    // Email is optional for clients; a placeholder keeps the account unique.
    email: email || `${username}@client.nathora.local`,
    phone: phone ?? null,
    password: await bcrypt.hash(password, 10),
    role: "USER",
  });
  if (!created) return { error: "That username or email is already in use" };
  refresh();
  return { ok: true, message: `Client ${name} created. Login: ${username} / ${password}` };
}


export async function adminResetPassword(id: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const password = str(f, "password");
  if (password.length < 6) return { error: "Password must be at least 6 characters" };
  if (id === me.id) return { error: "Change your own password in Profile" };
  await db.updateUser(id, { password: await bcrypt.hash(password, 10) });
  return { ok: true, message: `New password set: ${password}` };
}

/* ---------- Projects ---------- */

const projectSchema = z.object({
  name: z.string().min(2, "Enter a project name"),
  description: z.string().default(""),
  status: z.enum(PROJECT_STATUSES),
  hourlyRate: z.coerce.number().min(0, "Rate can't be negative").max(1_000_000),
  currency: z.enum(CURRENCIES),
  liveUrl: z.union([z.literal(""), z.string().url("Enter a full URL, e.g. https://…")]),
});

const readProject = (f: FormData) =>
  projectSchema.safeParse({
    name: str(f, "name"),
    description: str(f, "description"),
    status: str(f, "status") || "PLANNING",
    hourlyRate: str(f, "hourlyRate") || "0",
    currency: str(f, "currency") || "INR",
    liveUrl: str(f, "liveUrl"),
  });

export async function createProject(clientId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const client = await db.getUserById(clientId);
  if (!client || client.role !== "USER") return { error: "Client not found" };
  const parsed = readProject(f);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const p = await portal.createProject({ ...parsed.data, liveUrl: parsed.data.liveUrl || null, clientId, clientName: client.company || client.name });
  await portal.addUpdate(p.id, { kind: "NOTE", title: "Project created", body: `Status: ${PROJECT_STATUS_LABEL[p.status]}`, authorName: me.name });
  refresh();
  redirect(`/dashboard/projects/${p.id}`);
}

export async function updateProject(id: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const p = await portal.getProject(id);
  if (!p) return { error: "Project not found" };
  const parsed = readProject(f);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  await portal.updateProject(id, { ...parsed.data, liveUrl: parsed.data.liveUrl || null });
  if (parsed.data.status !== p.status) {
    await portal.addUpdate(id, {
      kind: parsed.data.status === "LIVE" ? "DEPLOYMENT" : "NOTE",
      title: `Status: ${PROJECT_STATUS_LABEL[parsed.data.status]}`,
      body: "",
      authorName: me.name,
    });
  }
  refresh();
  return { ok: true, message: "Project saved" };
}

export async function deleteProject(id: string) {
  await requireUser(["ADMIN"]);
  const p = await portal.getProject(id);
  await portal.deleteProject(id);
  refresh();
  redirect(p ? `/dashboard/clients/${p.clientId}` : "/dashboard/projects");
}

/** Staff can post updates on projects they are on the team of, or have a task / bug assigned on. */
async function canWorkOnProject(user: CurrentUser, projectId: string) {
  if (user.role === "ADMIN") return true;
  if (user.role !== "STAFF") return false;
  const p = await portal.getProject(projectId);
  return !!p && (await portal.canViewProject(user, p));
}

/* ---------- Project team & tasks (admin) ---------- */

async function staffMember(id: string) {
  const u = id ? await db.getUserById(id) : null;
  return u && u.active && u.role !== "USER" ? u : null;
}

/** Put a staff member on a project, so they can see it and log time on it. */
export async function addToTeam(projectId: string, _: FormState, f: FormData): Promise<FormState> {
  await requireUser(["ADMIN"]);
  const p = await portal.getProject(projectId || str(f, "projectId"));
  if (!p) return { error: "Choose a project" };
  const s = await staffMember(str(f, "userId"));
  if (!s) return { error: "Choose a staff member" };
  if (p.team[s.id]) return { error: `${s.name} is already on ${p.name}` };
  await portal.setProjectTeam(p.id, s.id, s.name);
  refresh();
  return { ok: true, message: `${s.name} added to ${p.name}` };
}

export async function removeFromTeam(projectId: string, userId: string) {
  await requireUser(["ADMIN"]);
  await portal.setProjectTeam(projectId, userId, null);
  refresh();
}

const taskSchema = z.object({
  title: z.string().min(3, "Give the task a short title"),
  description: z.string().max(6000),
  priority: z.enum(PRIORITIES),
});

/** Checks hours worked on a day before they are logged (and billed). Blank date and hours mean "nothing to log". */
async function readHours(person: { id: string; name: string }, projectId: string, date: string, hours: string) {
  if (!date && !hours) return { log: null } as const;
  const start = isDay(date) ? atIST(date, "00:00") : new Date(NaN);
  const ms = Math.round(Number(hours) * 60) * 60_000;
  if (Number.isNaN(start.getTime())) return { error: "Choose the day of the work" } as const;
  if (!(ms >= 60_000)) return { error: "Enter the hours worked that day" } as const;
  const end = new Date(start.getTime() + ms);
  if (end.getTime() > Date.now()) return { error: "That day has not had that many hours yet" } as const;
  if ((await portal.listBillDays(projectId)).get(date)?.paid) return { error: "That day is already marked paid. Mark it not paid before adding hours." } as const;
  const dayMs = (await portal.listEntries({ userId: person.id })).filter((e) => dayOf(e.startedAt) === date).reduce((s, e) => s + portal.entryMs(e), 0);
  if (dayMs + ms > 16 * 3_600_000) return { error: `${person.name} would have more than 16 hours on that day (${fmtDuration(dayMs)} already logged)` } as const;
  return { log: { startedAt: start, endedAt: end } } as const;
}

async function logHours(task: portal.Bug, person: { id: string; name: string }, log: { startedAt: Date; endedAt: Date }, by: string) {
  await portal.addManualEntry({
    projectId: task.projectId,
    projectName: task.projectName,
    clientId: task.clientId,
    bugId: task.id,
    bugTitle: task.title,
    bugKind: task.kind,
    userId: person.id,
    userName: person.name,
    note: "",
    ...log,
    hoursOnly: true,
  });
  await portal.addBugNote(task.id, { system: true, body: `${person.name}: ${fmtDuration(portal.entryMs(log))} on ${dayOf(log.startedAt)} added by ${by}` });
}

/** Admin adds the hours worked on a task on one day, without a timer. */
export async function addTaskHours(taskId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const task = await portal.getBug(taskId);
  if (!task) return { error: "Task not found" };
  const person = task.assignedToId ? await staffMember(task.assignedToId) : { id: me.id, name: me.name };
  if (!person) return { error: "The person this is assigned to is not active" };
  const r = await readHours(person, task.projectId, str(f, "date"), str(f, "hours"));
  if ("error" in r) return { error: r.error };
  if (!r.log) return { error: "Enter the day and the hours" };
  await logHours(task, person, r.log, me.name);
  refresh();
  return { ok: true, message: `Added ${fmtDuration(portal.entryMs(r.log))} for ${person.name}` };
}

/** Admin gives a task to a staff member. The project comes from the bound id or a "projectId" field. */
export async function createTask(boundProjectId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const p = await portal.getProject(boundProjectId ?? str(f, "projectId"));
  if (!p) return { error: "Choose the project for this task" };
  const parsed = taskSchema.safeParse({ title: str(f, "title"), description: str(f, "description"), priority: str(f, "priority") || "MEDIUM" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const assignee = await staffMember(str(f, "assignedToId"));
  const person = assignee ?? { id: me.id, name: me.name };
  const hours = await readHours(person, p.id, str(f, "date"), str(f, "hours"));
  if ("error" in hours) return { error: hours.error };
  const status = str(f, "status");
  const task = await portal.createTask({
    ...parsed.data,
    title: parsed.data.title.slice(0, 200),
    projectId: p.id,
    projectName: p.name,
    clientId: p.clientId,
    assignedToId: assignee?.id ?? null,
    assignedToName: assignee?.name ?? null,
    reportedById: me.id,
    reportedByName: me.name,
  }, (TASK_STATUSES as readonly string[]).includes(status) ? status : undefined);
  if (hours.log) await logHours(task, person, hours.log, me.name);
  await portal.addBugNote(task.id, { system: true, body: `Task created by ${me.name}${assignee ? ` · Assigned to ${assignee.name}` : ""}` });
  if (assignee) {
    if (!p.team[assignee.id]) await portal.setProjectTeam(p.id, assignee.id, assignee.name);
    if (assignee.phone && assignee.id !== me.id && whatsAppConfigured()) {
      await sendText(assignee.phone, `New task for you on ${p.name}:\n[${task.priority}] ${task.title}\n\n${task.description.slice(0, 500)}\n\n${site.url}/dashboard/bugs/${task.id}`, "MANUAL");
    }
  }
  refresh();
  return { ok: true, message: `Task “${task.title}” created${assignee ? ` for ${assignee.name}` : ""}` };
}

const bulkRows = z
  .array(z.object({ title: z.string().trim().min(3, "Every task needs a title").max(200), done: z.boolean(), date: z.string(), hours: z.string() }))
  .min(1, "Add at least one task")
  .max(100, "Add at most 100 rows at a time");

/** Admin adds a list of tasks with the hours worked on each day; the day-wise bill follows from those hours. */
export async function addTaskList(projectId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const project = await portal.getProject(projectId);
  if (!project) return { error: "Project not found" };
  const person = await staffMember(str(f, "userId"));
  if (!person) return { error: "Choose who did the work" };
  let raw: unknown;
  try {
    raw = JSON.parse(str(f, "rows"));
  } catch {
    return { error: "Could not read the task list" };
  }
  const parsed = bulkRows.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const [existing, mine, status] = await Promise.all([portal.listBugs({ projectId }), portal.listEntries({ userId: person.id }), portal.listBillDays(projectId)]);
  const perDay = new Map<string, number>();
  for (const e of mine) perDay.set(dayOf(e.startedAt), (perDay.get(dayOf(e.startedAt)) ?? 0) + portal.entryMs(e));
  const tasks = new Map<string, portal.BulkTask>();
  const seen = new Set<string>();
  let total = 0;

  for (const r of parsed.data) {
    const key = r.title.toLowerCase();
    const old = existing.find((b) => b.kind === "TASK" && b.title.trim().toLowerCase() === key);
    const task: portal.BulkTask = tasks.get(key) ?? { title: old?.title ?? r.title, existingId: old?.id ?? null, done: true, logs: [] };
    tasks.set(key, task);
    if (!r.done) {
      if (old) return { error: `“${r.title}” is already on this project. Remove that row.` };
      task.done = false;
      continue;
    }
    // Done, but its time is already on the timers: nothing more to bill.
    if (!r.date && !r.hours) continue;
    const start = isDay(r.date) ? atIST(r.date, "00:00") : new Date(NaN);
    const ms = Math.round(Number(r.hours) * 60) * 60_000;
    if (Number.isNaN(start.getTime())) return { error: `Choose the day for “${r.title}”` };
    if (!(ms >= 60_000)) return { error: `Enter the hours for “${r.title}”` };
    const end = new Date(start.getTime() + ms);
    if (end.getTime() > Date.now()) return { error: `“${r.title}”: ${r.date} has not had that many hours yet` };
    if (status.get(r.date)?.paid) return { error: `${r.date} is already marked paid. Mark it not paid before adding hours.` };
    // Sending the same list twice must not bill it twice.
    if (seen.has(`${key}|${r.date}`) || (old && mine.some((e) => e.hoursOnly && e.bugId === old.id && dayOf(e.startedAt) === r.date))) {
      return { error: `“${r.title}” already has hours on ${r.date}` };
    }
    seen.add(`${key}|${r.date}`);
    const dayMs = (perDay.get(r.date) ?? 0) + ms;
    if (dayMs > 16 * 3_600_000) return { error: `${person.name} would have more than 16 hours on ${r.date}` };
    perDay.set(r.date, dayMs);
    task.logs.push({ startedAt: start, endedAt: end });
    total += ms;
  }

  await portal.addTasksWithHours(project, person, me, [...tasks.values()]);
  refresh();
  return { ok: true, message: `Added ${tasks.size} task(s) with ${fmtDuration(total)}. See Hours & billing for the bill of each day.` };
}

export async function postUpdate(projectId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN", "STAFF"]);
  if (!(await canWorkOnProject(me, projectId))) return { error: "Not allowed" };
  const title = str(f, "title");
  const kind = str(f, "kind");
  if (title.length < 3) return { error: "Write a short title for the update" };
  await portal.addUpdate(projectId, {
    kind: (UPDATE_KINDS as readonly string[]).includes(kind) ? kind : "NOTE",
    title: title.slice(0, 200),
    body: str(f, "body").slice(0, 4000),
    authorName: me.name,
  });
  refresh();
  return { ok: true, message: "Update posted. The client can see it now." };
}

export async function deleteUpdate(projectId: string, updateId: string) {
  await requireUser(["ADMIN"]);
  await portal.deleteUpdate(projectId, updateId);
  refresh();
}

/* ---------- Bugs ---------- */

const bugSchema = z.object({
  title: z.string().min(4, "Give the bug a short title"),
  description: z.string().min(10, "Describe what went wrong (10+ characters)"),
  priority: z.enum(PRIORITIES),
});

export async function reportBug(projectId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["USER", "ADMIN"]);
  const p = await portal.getProject(projectId);
  if (!p || !ownsProject(me, p)) return { error: "Project not found" };
  const parsed = bugSchema.safeParse({ title: str(f, "title"), description: str(f, "description"), priority: str(f, "priority") || "MEDIUM" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const bug = await portal.createBug({
    ...parsed.data,
    title: parsed.data.title.slice(0, 200),
    description: parsed.data.description.slice(0, 6000),
    projectId: p.id,
    projectName: p.name,
    clientId: p.clientId,
    reportedById: me.id,
    reportedByName: me.name,
  });
  await portal.addBugNote(bug.id, { system: true, body: `Bug reported by ${me.name}` });
  if (me.role === "USER") {
    await notifyAdmin(`New bug on ${p.name} (${p.clientName})\n[${bug.priority}] ${bug.title}\n\n${bug.description.slice(0, 500)}`);
  }
  refresh();
  redirect(`/dashboard/bugs/${bug.id}`);
}

export async function updateBug(id: string, f: FormData) {
  const me = await requireUser(["ADMIN", "STAFF"]);
  const b = await portal.getBug(id);
  if (!b || !canAccessBug(me, b)) return;

  const data: Partial<Pick<portal.Bug, "status" | "priority" | "assignedToId" | "assignedToName">> = {};
  const notes: string[] = [];

  if (me.role === "ADMIN" && f.has("assignedToId")) {
    const a = str(f, "assignedToId") || null;
    if (a !== b.assignedToId) {
      const staff = a ? await db.getUserById(a) : null;
      data.assignedToId = staff && staff.role !== "USER" ? staff.id : null;
      data.assignedToName = staff && staff.role !== "USER" ? staff.name : null;
      notes.push(data.assignedToName ? `Assigned to ${data.assignedToName}` : "Unassigned");
      if (staff && data.assignedToId) {
        const p = await portal.getProject(b.projectId);
        if (p && !p.team[staff.id]) await portal.setProjectTeam(p.id, staff.id, staff.name);
      }
    }
  }
  if (me.role === "ADMIN") {
    const priority = str(f, "priority");
    if ((PRIORITIES as readonly string[]).includes(priority) && priority !== b.priority) {
      data.priority = priority;
      notes.push(`Priority set to ${priority.toLowerCase()}`);
    }
  }
  let status = str(f, "status") || b.status;
  // Assigning someone while the bug is still "Reported" moves it to "Assigned".
  if (b.status === "REPORTED" && status === "REPORTED" && data.assignedToId) status = "ASSIGNED";
  if (statusChoices(b.kind).includes(status) && status !== b.status) {
    data.status = status;
    notes.push(`Status: ${statusLabels(b.kind)[status]}`);
  }
  if (!Object.keys(data).length) return;

  await portal.updateBug(id, data);
  await portal.addBugNote(id, { system: true, body: `${notes.join(" · ")} by ${me.name}` });
  if (data.status === "FIXED" && b.kind === "BUG") {
    await portal.addUpdate(b.projectId, { kind: "FIX", title: `Fixed: ${b.title}`, body: "", authorName: me.name });
  }
  refresh();
}

export async function addBugComment(id: string, f: FormData) {
  const me = await requireUser();
  const b = await portal.getBug(id);
  const body = str(f, "body");
  if (!b || !body || !canAccessBug(me, b)) return;
  await portal.addBugNote(id, { body: body.slice(0, 4000), authorName: me.name, authorRole: me.role });
  refresh();
}

export async function deleteBug(id: string) {
  await requireUser(["ADMIN"]);
  const b = await portal.getBug(id);
  await portal.deleteBug(id);
  refresh();
  redirect(b?.kind === "TASK" ? "/dashboard/tasks" : b ? `/dashboard/projects/${b.projectId}` : "/dashboard/bugs");
}

/* ---------- Time tracking ---------- */

const IST = "+05:30";
const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const clock = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
/** "2026-11-24" + "07:30" in India time. */
const atIST = (date: string, time: string) => new Date(`${date}T${time}:00${IST}`);

/**
 * Who may log time where:
 * admin anywhere; staff on projects they work on, and on a bug only if it is assigned to them.
 */
async function timeTarget(me: CurrentUser, projectId: string, bugId: string | null) {
  const bug = bugId ? await portal.getBug(bugId) : null;
  if (bugId && !bug) return { error: "That task / bug no longer exists" } as const;
  if (bug && me.role === "STAFF" && bug.assignedToId !== me.id) return { error: `This ${bug.kind === "TASK" ? "task" : "bug"} is assigned to someone else` } as const;
  const project = await portal.getProject(bug ? bug.projectId : projectId);
  if (!project) return { error: "Project not found" } as const;
  if (!(await portal.canViewProject(me, project))) return { error: "You don't have access to this project" } as const;
  return { project, bug } as const;
}

/**
 * Start a timer. Optional `startAt` (HH:MM, today) back-dates it for "I forgot to press start".
 * The admin can pass `userId` to start it for a staff member who forgot.
 */
export async function startTimer(_: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser();
  if (me.role === "USER") return { error: "Only the Nathora team can track time" };
  const t = await timeTarget(me, str(f, "projectId"), str(f, "bugId") || null);
  if ("error" in t) return { error: t.error };
  const forId = me.role === "ADMIN" ? str(f, "userId") : "";
  const person = forId && forId !== me.id ? await staffMember(forId) : { id: me.id, name: me.name };
  if (!person) return { error: "Choose an active staff member" };
  const you = person.id === me.id ? "Your" : `${person.name}'s`;

  let startedAt: Date | undefined;
  const startAt = str(f, "startAt");
  if (startAt) {
    startedAt = atIST(todayIST(), startAt);
    const now = Date.now();
    if (Number.isNaN(startedAt.getTime())) return { error: "Enter a valid start time" };
    if (startedAt.getTime() > now + 60_000) return { error: `${startAt} is later than now. Pick a time that has already passed today.` };
    const mine = await portal.listEntries({ userId: person.id });
    const running = mine.find((e) => !e.endedAt);
    if (running && running.startedAt > startedAt) {
      return { error: `${you} timer on "${running.bugTitle ?? running.projectName}" has been running since ${clock(running.startedAt)}. Stop it first, or pick a start time after that.` };
    }
    // Never let a back-dated timer cover time that is already logged (it would be billed twice).
    const clash = mine.filter((e) => (!e.hoursOnly || e.placed) && e.endedAt && e.endedAt > startedAt!).sort((a, b) => b.endedAt!.getTime() - a.endedAt!.getTime())[0];
    if (clash) {
      return { error: `${person.id === me.id ? "You" : person.name} already logged ${clock(clash.startedAt)}–${clock(clash.endedAt!)} on "${clash.bugTitle ?? clash.projectName}". Pick a start time after ${clock(clash.endedAt!)}.` };
    }
  }

  await portal.startTimer(person, t.project, t.bug, str(f, "note").slice(0, 300), startedAt);
  const since = startedAt ? ` (from ${clock(startedAt)})` : "";
  const by = person.id === me.id ? "" : `, started by ${me.name}`;
  if (t.bug && (t.bug.status === "REPORTED" || t.bug.status === "ASSIGNED")) {
    await portal.updateBug(t.bug.id, { status: "DEVELOPING" });
    await portal.addBugNote(t.bug.id, { system: true, body: `${person.name} started working${since}${by} · Status: ${statusLabels(t.bug.kind).DEVELOPING}` });
  } else if (t.bug) {
    await portal.addBugNote(t.bug.id, { system: true, body: `${person.name} started working${since}${by}` });
  }
  refresh();
  return { ok: true, message: person.id === me.id ? "Timer started" : `Timer started for ${person.name}` };
}

/**
 * Stop a timer. When the admin ticks "Prepare WhatsApp bill", they land on the
 * project's billing tab with that day's bill ready to send to the client.
 */
export async function stopTimer(entryId: string, f?: FormData) {
  const me = await requireUser(["ADMIN", "STAFF"]);
  const e = await portal.getEntry(entryId);
  if (!e || (me.role !== "ADMIN" && e.userId !== me.id)) return;
  const done = await portal.stopTimer(entryId);
  if (done?.bugId) {
    const mins = Math.round(portal.entryMs(done) / 60000);
    await portal.addBugNote(done.bugId, { system: true, body: `${done.userName} stopped working (${Math.floor(mins / 60)}h ${mins % 60}m logged)` });
  }
  refresh();
  if (done && me.role === "ADMIN" && f?.get("bill") === "1") {
    redirect(`/dashboard/projects/${done.projectId}?tab=billing&day=${dayOf(done.startedAt)}#bill`);
  }
}

/** Send a day's bill to the client through the WhatsApp Cloud API. */
export async function sendDayBill(projectId: string, day: string, _: FormState): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const project = await portal.getProject(projectId);
  if (!project) return { error: "Project not found" };
  if (!whatsAppConfigured()) return { error: "WhatsApp API keys are not set up yet. Use “Open in WhatsApp” instead." };
  const bill = await buildDayBill(project, day);
  if (!bill.phone) return { error: "This client has no WhatsApp number saved. Add it under Clients › details." };
  if (!bill.sessions.length) return { error: "No finished work on this day to bill." };
  const log = await sendText(bill.phone, bill.text, "BILL");
  if (log.status !== "SENT") return { error: `WhatsApp did not accept the message: ${log.detail ?? log.status}` };
  await portal.markDaysSent(project, [day]);
  await portal.addUpdate(projectId, { kind: "NOTE", title: `Work report sent on WhatsApp (${day})`, body: "", authorName: me.name });
  refresh();
  return { ok: true, message: `Bill sent to ${bill.clientName} on WhatsApp` };
}

/** Send the From–To statement to the client through the WhatsApp Cloud API. */
export async function sendRangeBill(projectId: string, from: string, to: string, _: FormState): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const project = await portal.getProject(projectId);
  if (!project) return { error: "Project not found" };
  if (!whatsAppConfigured()) return { error: "WhatsApp API keys are not set up yet. Use “Open in WhatsApp” instead." };
  const bill = await buildRangeBill(project, from, to);
  if (!bill.phone) return { error: "This client has no WhatsApp number saved. Add it under Clients › details." };
  if (!bill.days.length) return { error: "No finished work in this period to bill." };
  const log = await sendText(bill.phone, bill.text, "BILL");
  if (log.status !== "SENT") return { error: `WhatsApp did not accept the message: ${log.detail ?? log.status}` };
  await portal.markDaysSent(project, bill.days.map((d) => d.day));
  await portal.addUpdate(projectId, { kind: "NOTE", title: `Work statement sent on WhatsApp (${from} to ${to})`, body: "", authorName: me.name });
  refresh();
  return { ok: true, message: `Statement sent to ${bill.clientName} on WhatsApp` };
}

/** Send a payment's invoice to the client through the WhatsApp Cloud API. */
export async function sendInvoice(paymentId: string, _: FormState): Promise<FormState> {
  await requireUser(["ADMIN"]);
  const payment = await portal.getPayment(paymentId);
  const project = payment ? await portal.getProject(payment.projectId) : null;
  if (!payment || !project) return { error: "Payment not found" };
  if (!whatsAppConfigured()) return { error: "WhatsApp API keys are not set up yet. Use “Open in WhatsApp” instead." };
  const inv = await buildInvoice(project, payment);
  if (!inv.phone) return { error: "This client has no WhatsApp number saved. Add it under Clients › details." };
  const log = await sendText(inv.phone, inv.text, "BILL");
  if (log.status !== "SENT") return { error: `WhatsApp did not accept the message: ${log.detail ?? log.status}` };
  return { ok: true, message: `Invoice ${inv.invoiceNo} sent to ${inv.clientName} on WhatsApp` };
}

/* ---------- Day-wise paid / not paid ---------- */

/** Toggle one day's bill between paid and not paid. */
export async function setDayPaid(projectId: string, day: string, paid: boolean) {
  await requireUser(["ADMIN"]);
  const project = await portal.getProject(projectId);
  if (!project || !isDay(day)) return;
  await portal.setDaysPaid(project, [day], paid);
  refresh();
}

/** Mark every work day from `from` to `to` paid (or not paid). */
export async function setRangePaid(projectId: string, from: string, to: string, paid: boolean) {
  await requireUser(["ADMIN"]);
  const project = await portal.getProject(projectId);
  if (!project || !isDay(from) || !isDay(to)) return;
  const days = ledgerOf(project, await portal.listEntries({ projectId }), new Map()).map((d) => d.day).filter((d) => inRange(d, from, to));
  if (days.length) await portal.setDaysPaid(project, days, paid);
  refresh();
}

/**
 * Log time after the fact: a date plus From and To times (India time), e.g. 07:30 → 10:15.
 * A To time earlier than From means the work ran past midnight.
 */
export async function addManualTime(projectId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser();
  if (me.role === "USER") return { error: "Only the Nathora team can log time" };
  // Bound project, or (staff page) the chosen project / the project of the chosen task.
  const t = await timeTarget(me, projectId || str(f, "projectId"), str(f, "bugId") || null);
  if ("error" in t) return { error: t.error };
  if (t.bug && projectId && t.bug.projectId !== projectId) return { error: "That task / bug belongs to another project" };

  // Staff always log their own time; admin can log it for anyone on the team.
  const person = me.role === "ADMIN" && str(f, "userId") ? await db.getUserById(str(f, "userId")) : await db.getUserById(me.id);
  if (!person || person.role === "USER") return { error: "Choose who did the work" };

  const date = str(f, "date") || todayIST();
  const from = str(f, "from");
  const to = str(f, "to");
  if (!from || !to) return { error: "Enter both the From and To times" };
  const start = atIST(date, from);
  let end = atIST(date, to);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return { error: "Enter valid times" };
  if (end <= start) end = new Date(end.getTime() + 86_400_000); // past midnight
  const ms = end.getTime() - start.getTime();
  if (ms < 60_000) return { error: "The time must be at least 1 minute" };
  if (ms > 16 * 3_600_000) return { error: "That is more than 16 hours. Split it into separate entries." };
  if (end.getTime() > Date.now() + 60_000) return { error: "The end time is in the future. To log work you are doing now, use Start timer with a start time instead." };

  // Refuse overlaps so the same hours are never billed twice.
  const clash = (await portal.listEntries({ userId: person.id })).find((e) => {
    if (e.hoursOnly && !e.placed) return false; // no real clock times to overlap with
    const eEnd = e.endedAt ? e.endedAt.getTime() : Date.now();
    return e.startedAt.getTime() < end.getTime() && eEnd > start.getTime();
  });
  if (clash) {
    return {
      error: `${person.id === me.id ? "You" : person.name} already have time logged ${clock(clash.startedAt)}–${clash.endedAt ? clock(clash.endedAt) : "now"} on "${clash.bugTitle ?? clash.projectName}". Change the times so they don't overlap.`,
    };
  }

  await portal.addManualEntry({
    projectId: t.project.id,
    projectName: t.project.name,
    clientId: t.project.clientId,
    bugId: t.bug?.id ?? null,
    bugTitle: t.bug?.title ?? null,
    bugKind: t.bug?.kind ?? null,
    userId: person.id,
    userName: person.name,
    note: str(f, "note").slice(0, 300),
    startedAt: start,
    endedAt: end,
  });
  if (t.bug) await portal.addBugNote(t.bug.id, { system: true, body: `${person.name}: ${clock(start)}–${clock(end)} added manually` });
  refresh();
  const mins = Math.round(ms / 60000);
  return { ok: true, message: `Added ${Math.floor(mins / 60)}h ${mins % 60}m for ${person.name} (${clock(start)}–${clock(end)})` };
}

/** Admin corrects a finished time entry: date, From / To and note. */
export async function updateTimeEntry(entryId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const e = await portal.getEntry(entryId);
  if (!e) return { error: "That time entry no longer exists" };
  if (!e.endedAt) return { error: "Stop the timer before editing it" };

  const date = str(f, "date");
  const from = e.hoursOnly ? "00:00" : str(f, "from");
  const to = str(f, "to");
  const hours = Number(str(f, "hours"));
  if (!isDay(date) || !from || (e.hoursOnly ? !(hours > 0) : !to)) return { error: e.hoursOnly ? "Enter the date and the hours" : "Enter the date and both times" };
  const start = atIST(date, from);
  let end = e.hoursOnly ? new Date(start.getTime() + Math.round(hours * 60) * 60_000) : atIST(date, to);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return { error: "Enter valid times" };
  if (end <= start) end = new Date(end.getTime() + 86_400_000); // past midnight
  const ms = end.getTime() - start.getTime();
  if (ms > 16 * 3_600_000) return { error: "That is more than 16 hours. Split it into separate entries." };
  if (end.getTime() > Date.now() + 60_000) return { error: "The end time is in the future" };

  // Paid days are on an invoice, so their hours must not change underneath it.
  const status = await portal.listBillDays(e.projectId);
  if (status.get(dayOf(e.startedAt))?.paid || status.get(date)?.paid) {
    return { error: "That day is already marked paid. Mark it not paid before changing its time." };
  }
  const others = (await portal.listEntries({ userId: e.userId })).filter((x) => x.id !== e.id);
  const dayMs = others.filter((x) => dayOf(x.startedAt) === date).reduce((s, x) => s + portal.entryMs(x), 0);
  if (e.hoursOnly && dayMs + ms > 16 * 3_600_000) return { error: `${e.userName} would have more than 16 hours on that day` };
  const clash = others.find(
    (x) => !e.hoursOnly && (!x.hoursOnly || x.placed) && x.startedAt < end && (x.endedAt ?? new Date()) > start,
  );
  if (clash) {
    return { error: `Overlaps ${clock(clash.startedAt)}–${clash.endedAt ? clock(clash.endedAt) : "now"} on "${clash.bugTitle ?? clash.projectName}"` };
  }

  // Moving time to another task (or to general work) keeps the hours; only where they belong changes.
  let link: Partial<Pick<portal.TimeEntry, "bugId" | "bugTitle" | "bugKind">> = {};
  if (f.has("bugId") && str(f, "bugId") !== (e.bugId ?? "")) {
    const to = str(f, "bugId") ? await portal.getBug(str(f, "bugId")) : null;
    if (str(f, "bugId") && to?.projectId !== e.projectId) return { error: "Choose a task on the same project" };
    link = { bugId: to?.id ?? null, bugTitle: to?.title ?? null, bugKind: to?.kind ?? null };
    if (to) await portal.addBugNote(to.id, { system: true, body: `${fmtDuration(ms)} by ${e.userName} on ${date} moved here by ${me.name}` });
  }
  await portal.updateEntry(entryId, { startedAt: start, endedAt: end, note: str(f, "note").slice(0, 300), ...link, ...(e.placed ? { placed: false } : {}) });
  if (e.bugId && (await portal.getBug(e.bugId))) {
    await portal.addBugNote(e.bugId, {
      system: true,
      body: e.hoursOnly
        ? `${e.userName}'s hours changed from ${dayOf(e.startedAt)} (${fmtDuration(portal.entryMs(e))}) to ${date} (${fmtDuration(ms)}) by ${me.name}`
        : `${e.userName}'s time changed from ${dayOf(e.startedAt)} ${clock(e.startedAt)}–${clock(e.endedAt)} to ${date} ${clock(start)}–${clock(end)} by ${me.name}`,
    });
  }
  refresh();
  const mins = Math.round(ms / 60000);
  return { ok: true, message: `Saved: ${Math.floor(mins / 60)}h ${mins % 60}m` };
}

/** Shares the unpaid time logged from one date to another equally over tasks. */
export async function splitHours(projectId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const project = await portal.getProject(projectId);
  if (!project) return { error: "Project not found" };
  const from = str(f, "from");
  const to = str(f, "to");
  if (!isDay(from) || !isDay(to) || from > to) return { error: "Choose a From date that is not after the To date" };
  const wanted = new Set(f.getAll("taskId").map(String));
  const [work, entries, status] = await Promise.all([portal.listBugs({ projectId }), portal.listEntries({ projectId }), portal.listBillDays(projectId)]);
  const tasks = work.filter((b) => b.kind === "TASK" && wanted.has(b.id)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  if (!tasks.length) return { error: "Choose at least one task" };
  const list = entries.filter((e) => e.endedAt && inRange(dayOf(e.startedAt), from, to) && !status.get(dayOf(e.startedAt))?.paid && (f.get("all") === "1" || !e.bugId));
  if (!list.length) return { error: "There is no unpaid time to share in this period" };
  // A piece after midnight would land on the next day's bill.
  const late = list.find((e) => dayOf(e.startedAt) !== dayOf(new Date(e.endedAt!.getTime() - 1)));
  if (late) return { error: `The entry of ${dayOf(late.startedAt)} (${clock(late.startedAt)}–${clock(late.endedAt!)}) runs past midnight. Split it into two entries first.` };
  const total = portal.totalMs(list);
  let error: string | null;
  try {
    error = await portal.splitEntries(project, list.map((e) => e.id), tasks, me.name);
  } catch {
    error = "The time entries changed while saving. Refresh the page and try again; nothing was changed.";
  }
  if (error) return { error };
  refresh();
  return { ok: true, message: `${fmtDuration(total)} shared over ${tasks.length} task(s), ${fmtDuration(total / tasks.length)} each` };
}

export async function undoSplitHours(projectId: string, _: FormState): Promise<FormState> {
  await requireUser(["ADMIN"]);
  const split = await portal.lastSplit(projectId);
  if (!split) return { error: "There is nothing to undo" };
  const status = await portal.listBillDays(projectId);
  if (split.originals.some((o) => status.get(dayOf(db.toDate(o.data.startedAt)))?.paid)) return { error: "Some of those days are marked paid now, so the split can't be undone." };
  let error: string | null;
  try {
    error = await portal.undoSplit(split);
  } catch {
    error = "The time entries changed while saving. Refresh the page and try again.";
  }
  if (error) return { error };
  refresh();
  return { ok: true, message: "Split undone" };
}

export async function deleteTimeEntry(entryId: string) {
  await requireUser(["ADMIN"]);
  await portal.deleteEntry(entryId);
  refresh();
}

/* ---------- Documents ---------- */

export async function deleteFile(fileId: string) {
  const me = await requireUser();
  const f = await portal.getFile(fileId);
  if (!f || (me.role !== "ADMIN" && f.uploadedById !== me.id)) return;
  await portal.deleteFile(fileId);
  refresh();
}

/* ---------- Payments (admin records, client sees) ---------- */

/**
 * Record money received from a client. The project comes from the bound id,
 * or from a "projectId" field when the form lets the admin pick one.
 */
export async function addPayment(boundProjectId: string | null, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const project = await portal.getProject(boundProjectId ?? str(f, "projectId"));
  if (!project) return { error: "Choose the project this payment is for" };

  const raw = str(f, "amount").replace(/[,\s₹$]/g, "");
  const amount = Math.round(Number(raw) * 100) / 100;
  if (!raw || !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) return { error: "Enter the amount received, e.g. 14400" };

  const date = str(f, "paidOn") || todayIST();
  const paidOn = new Date(`${date}T12:00:00${IST}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(paidOn.getTime())) return { error: "Enter a valid date" };
  if (paidOn.getTime() > Date.now() + 86_400_000) return { error: "The payment date is in the future" };

  const method = (PAYMENT_METHODS as readonly string[]).includes(str(f, "method")) ? str(f, "method") : "OTHER";
  const note = str(f, "note").slice(0, 300);

  // Optional: the work days this payment settles. Those days are marked paid.
  let coversFrom: string | null = str(f, "coversFrom") || null;
  let coversTo: string | null = str(f, "coversTo") || null;
  if (coversFrom || coversTo) {
    coversFrom ??= coversTo;
    coversTo ??= coversFrom;
    if (!isDay(coversFrom) || !isDay(coversTo)) return { error: "Enter valid “work from / to” dates, or leave both empty" };
    if (coversFrom > coversTo) [coversFrom, coversTo] = [coversTo, coversFrom];
  }

  const { id: paymentId } = await portal.addPayment({
    projectId: project.id,
    projectName: project.name,
    clientId: project.clientId,
    amount,
    currency: project.currency,
    paidOn,
    method,
    reference: str(f, "reference").slice(0, 120),
    note,
    recordedByName: me.name,
    coversFrom,
    coversTo,
  });
  if (coversFrom && coversTo) {
    const days = ledgerOf(project, await portal.listEntries({ projectId: project.id }), new Map()).map((d) => d.day).filter((d) => inRange(d, coversFrom!, coversTo!));
    if (days.length) await portal.setDaysPaid(project, days, true, paymentId);
  }
  const money = fmtMoney(amount, project.currency);
  await portal.addUpdate(project.id, {
    kind: "NOTE",
    title: `Payment received: ${money}`,
    body: [`${PAYMENT_METHOD_LABEL[method]} · ${date}`, coversFrom ? `Work ${coversFrom} to ${coversTo}` : "", note].filter(Boolean).join("\n"),
    authorName: me.name,
  });
  refresh();
  // The invoice is ready: open it so it can be sent on WhatsApp straight away.
  redirect(`/dashboard/payments/${paymentId}?new=1`);
}

export async function deletePayment(paymentId: string) {
  await requireUser(["ADMIN"]);
  await portal.deletePayment(paymentId);
  refresh();
}

/* ---------- Edit any user's details (admin) ---------- */

const detailsSchema = z.object({
  name: z.string().min(2, "Enter the name"),
  email: z.union([z.literal(""), z.string().email("Enter a valid email, or leave it blank")]),
  username: z.union([
    z.literal(""),
    z
      .string()
      .min(3, "Username needs at least 3 characters")
      .max(32, "Username is too long")
      .regex(/^[a-z0-9._-]+$/, "Username: use only letters, numbers, dot, dash or underscore"),
  ]),
  phone: z.string().max(30),
  company: z.string().max(120),
  address: z.string().max(500),
  notes: z.string().max(4000),
});

export async function adminEditUser(id: string, _: FormState, f: FormData): Promise<FormState> {
  await requireUser(["ADMIN"]);
  const user = await db.getUserById(id);
  if (!user) return { error: "User not found" };
  const parsed = detailsSchema.safeParse({
    name: str(f, "name"),
    email: str(f, "email").toLowerCase(),
    username: str(f, "username").toLowerCase(),
    phone: str(f, "phone"),
    company: str(f, "company"),
    address: str(f, "address"),
    notes: str(f, "notes"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const d = parsed.data;
  if (!d.email && !d.username) return { error: "Give either an email or a username, so they can sign in" };

  const error = await db.updateUserDetails(id, {
    name: d.name,
    // No email: keep (or create) the unique placeholder so the account stays valid.
    email: d.email || (db.isPlaceholderEmail(user.email) ? user.email : `${d.username}@client.nathora.local`),
    username: d.username || null,
    phone: d.phone || null,
    company: d.company || null,
    address: d.address || null,
    notes: d.notes || null,
  });
  if (error) return { error };
  if (user.role === "USER") await portal.renameClientProjects(id, d.company || d.name);
  refresh();
  return { ok: true, message: "Details saved" };
}

/** Quick rate change from the billing tab. */
export async function updateRate(projectId: string, _: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const p = await portal.getProject(projectId);
  if (!p) return { error: "Project not found" };
  const raw = str(f, "hourlyRate").replace(/[,\s₹$]/g, "");
  const rate = Number(raw);
  if (!raw || !Number.isFinite(rate) || rate < 0 || rate > 1_000_000) return { error: "Enter the rate as a number, e.g. 500" };
  const currency = (CURRENCIES as readonly string[]).includes(str(f, "currency")) ? str(f, "currency") : p.currency;
  await portal.updateProject(projectId, { hourlyRate: Math.round(rate * 100) / 100, currency });
  if (rate !== p.hourlyRate) {
    await portal.addUpdate(projectId, { kind: "NOTE", title: `Hourly rate set to ${currency} ${rate}`, body: "", authorName: me.name });
  }
  refresh();
  return { ok: true, message: "Rate saved. All amounts are updated." };
}

/** From a staff member's page: put them on the chosen project. */
export async function addStaffToProject(userId: string, state: FormState, f: FormData): Promise<FormState> {
  f.set("userId", userId);
  return addToTeam("", state, f);
}
