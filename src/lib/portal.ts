import "server-only";
import { FieldValue, type DocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { connection } from "next/server";
import { firestore } from "./firebase";
import { fromDoc, toDate } from "./db";

/* ---------- Types ---------- */

/** userId -> name of everyone with a timer running on this project / bug right now. */
export type WorkingNow = Record<string, string>;

export type Project = {
  id: string;
  name: string;
  description: string;
  clientId: string;
  clientName: string;
  status: string;
  hourlyRate: number;
  currency: string;
  liveUrl: string | null;
  workingNow: WorkingNow;
  /** userId -> name of the staff the admin put on this project. */
  team: Record<string, string>;
  createdAt: Date;
  updatedAt: Date;
};

export type ProjectUpdate = {
  id: string;
  kind: string;
  title: string;
  body: string;
  authorName: string;
  createdAt: Date;
};

export type Bug = {
  id: string;
  /** "BUG" (reported by the client) or "TASK" (work the admin assigns to staff; not shown to clients). */
  kind: "BUG" | "TASK";
  projectId: string;
  projectName: string;
  clientId: string;
  title: string;
  description: string;
  priority: string;
  status: string;
  assignedToId: string | null;
  assignedToName: string | null;
  reportedById: string;
  reportedByName: string;
  workingNow: WorkingNow;
  createdAt: Date;
  updatedAt: Date;
};

export type BugNote = {
  id: string;
  body: string;
  system: boolean;
  authorName: string | null;
  authorRole: string | null;
  createdAt: Date;
};

export type TimeEntry = {
  id: string;
  projectId: string;
  projectName: string;
  clientId: string;
  bugId: string | null;
  bugTitle: string | null;
  /** Whether bugId points at a "BUG" or a "TASK". */
  bugKind: "BUG" | "TASK" | null;
  userId: string;
  userName: string;
  note: string;
  startedAt: Date;
  endedAt: Date | null;
  manual: boolean;
  /** Only the day and the length are known; the clock times are placeholders and are never shown. */
  hoursOnly?: boolean;
  /** Set on the pieces made by an equal split. */
  splitId?: string | null;
  /** A piece that still sits inside the real clock times of the entry it came from. */
  placed?: boolean;
};

/* ---------- Collections ---------- */

const projects = () => firestore.collection("projects");
const updates = (projectId: string) => projects().doc(projectId).collection("updates");
const bugs = () => firestore.collection("bugs");
const bugNotes = (bugId: string) => bugs().doc(bugId).collection("notes");
const entries = () => firestore.collection("timeEntries");
const splits = () => firestore.collection("timeSplits");

const byNewest = <T extends { createdAt: Date }>(a: T, b: T) => b.createdAt.getTime() - a.createdAt.getTime();

const projectOf = (d: DocumentSnapshot): Project => {
  const p = fromDoc<Project>(d, ["createdAt", "updatedAt"]);
  return { ...p, hourlyRate: Number(p.hourlyRate) || 0, currency: p.currency || "INR", liveUrl: p.liveUrl ?? null, workingNow: p.workingNow ?? {}, team: p.team ?? {} };
};
const updateOf = (d: DocumentSnapshot) => fromDoc<ProjectUpdate>(d, ["createdAt"]);
const bugOf = (d: DocumentSnapshot): Bug => {
  const b = fromDoc<Bug>(d, ["createdAt", "updatedAt"]);
  return { ...b, kind: b.kind === "TASK" ? "TASK" : "BUG", workingNow: b.workingNow ?? {} };
};
const noteOf = (d: DocumentSnapshot) => fromDoc<BugNote>(d, ["createdAt"]);
const entryOf = (d: DocumentSnapshot): TimeEntry => {
  const x = d.data() ?? {};
  return {
    id: d.id,
    projectId: x.projectId,
    projectName: x.projectName ?? "",
    clientId: x.clientId ?? "",
    bugId: x.bugId ?? null,
    bugTitle: x.bugTitle ?? null,
    bugKind: x.bugId ? (x.bugKind === "TASK" ? "TASK" : "BUG") : null,
    userId: x.userId,
    userName: x.userName ?? "",
    note: x.note ?? "",
    startedAt: toDate(x.startedAt),
    endedAt: x.endedAt ? toDate(x.endedAt) : null,
    manual: !!x.manual,
    hoursOnly: !!x.hoursOnly,
    splitId: x.splitId ?? null,
    placed: !!x.placed,
  };
};

/** Current time for a request-time render (Cache Components needs connection() before Date.now()). */
export async function requestTime() {
  await connection();
  return Date.now();
}

/** Length of an entry; a running entry counts up to `now`. */
export const entryMs = (e: Pick<TimeEntry, "startedAt" | "endedAt">, now = Date.now()) =>
  Math.max(0, (e.endedAt ? e.endedAt.getTime() : now) - e.startedAt.getTime());

/* ---------- Projects ---------- */

export async function listProjects(scope: { clientId?: string } = {}) {
  const q = scope.clientId ? projects().where("clientId", "==", scope.clientId) : projects();
  return (await q.get()).docs.map(projectOf).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

export async function getProject(id: string) {
  if (!id) return null;
  const d = await projects().doc(id).get();
  return d.exists ? projectOf(d) : null;
}

export async function createProject(p: Pick<Project, "name" | "description" | "clientId" | "clientName" | "status" | "hourlyRate" | "currency" | "liveUrl">) {
  const now = new Date();
  const ref = await projects().add({ ...p, workingNow: {}, team: {}, createdAt: now, updatedAt: now });
  return (await getProject(ref.id))!;
}

export async function updateProject(id: string, data: Partial<Pick<Project, "name" | "description" | "status" | "hourlyRate" | "currency" | "liveUrl">>) {
  await projects().doc(id).update({ ...data, updatedAt: new Date() });
}

/** Adds (name) or removes (null) a staff member from the project's team. */
export async function setProjectTeam(projectId: string, userId: string, name: string | null) {
  await projects().doc(projectId).update({ [`team.${userId}`]: name ?? FieldValue.delete() });
}

/** Projects a staff member works on: on the team, or with a task / bug assigned to them. */
export async function listStaffProjects(userId: string) {
  const [all, mine] = await Promise.all([listProjects(), listBugs({ assignedToId: userId })]);
  const viaWork = new Set(mine.map((b) => b.projectId));
  return all.filter((p) => p.team[userId] || viaWork.has(p.id));
}

/** Removes the project with its updates, bugs (and their notes), documents, payments and time entries. */
export async function deleteProject(id: string) {
  const [b, t, f, pay, days, sp] = await Promise.all([
    bugs().where("projectId", "==", id).get(),
    entries().where("projectId", "==", id).get(),
    firestore.collection("files").where("projectId", "==", id).get(),
    firestore.collection("payments").where("projectId", "==", id).get(),
    firestore.collection("billDays").where("projectId", "==", id).get(),
    splits().where("projectId", "==", id).get(),
  ]);
  await Promise.all([...b.docs, ...f.docs, ...pay.docs].map((d) => firestore.recursiveDelete(d.ref)));
  const flat = [...t.docs, ...days.docs, ...sp.docs];
  for (let i = 0; i < flat.length; i += 400) {
    const batch = firestore.batch();
    flat.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  await firestore.recursiveDelete(projects().doc(id));
}

/* ---------- Project updates (changelog) ---------- */

export async function listUpdates(projectId: string, max = 100) {
  return (await updates(projectId).orderBy("createdAt", "desc").limit(max).get()).docs.map(updateOf);
}

export async function addUpdate(projectId: string, u: Omit<ProjectUpdate, "id" | "createdAt">) {
  const now = new Date();
  await updates(projectId).add({ ...u, createdAt: now });
  await projects().doc(projectId).update({ updatedAt: now });
}

export async function deleteUpdate(projectId: string, updateId: string) {
  await updates(projectId).doc(updateId).delete();
}

/* ---------- Bugs ---------- */

export type BugScope = { projectId?: string; clientId?: string; assignedToId?: string };

export async function listBugs(scope: BugScope = {}) {
  let q: FirebaseFirestore.Query = bugs();
  if (scope.projectId) q = q.where("projectId", "==", scope.projectId);
  else if (scope.clientId) q = q.where("clientId", "==", scope.clientId);
  else if (scope.assignedToId) q = q.where("assignedToId", "==", scope.assignedToId);
  return (await q.get()).docs.map(bugOf).sort(byNewest);
}

export async function getBug(id: string) {
  if (!id) return null;
  const d = await bugs().doc(id).get();
  return d.exists ? bugOf(d) : null;
}

export async function createBug(b: Omit<Bug, "id" | "kind" | "createdAt" | "updatedAt" | "status" | "assignedToId" | "assignedToName" | "workingNow">) {
  const now = new Date();
  const ref = await bugs().add({ ...b, kind: "BUG", status: "REPORTED", assignedToId: null, assignedToName: null, workingNow: {}, createdAt: now, updatedAt: now });
  await projects().doc(b.projectId).update({ updatedAt: now });
  return (await getBug(ref.id))!;
}

/** A task the admin gives to a staff member (status "Assigned" when someone is chosen, else "To do"). */
export async function createTask(t: Omit<Bug, "id" | "kind" | "createdAt" | "updatedAt" | "status" | "workingNow">, status?: string) {
  const now = new Date();
  const ref = await bugs().add({ ...t, kind: "TASK", status: status ?? (t.assignedToId ? "ASSIGNED" : "REPORTED"), workingNow: {}, createdAt: now, updatedAt: now });
  await projects().doc(t.projectId).update({ updatedAt: now });
  return (await getBug(ref.id))!;
}

export async function updateBug(id: string, data: Partial<Pick<Bug, "status" | "priority" | "assignedToId" | "assignedToName" | "title" | "description">>) {
  await bugs().doc(id).update({ ...data, updatedAt: new Date() });
}

export async function deleteBug(id: string) {
  const t = await entries().where("bugId", "==", id).get();
  const batch = firestore.batch();
  // Keep the logged hours on the project; just detach them from the deleted bug.
  t.docs.forEach((d) => batch.update(d.ref, { bugId: null }));
  await batch.commit();
  await firestore.recursiveDelete(bugs().doc(id));
}

export async function listBugNotes(bugId: string) {
  return (await bugNotes(bugId).orderBy("createdAt", "asc").get()).docs.map(noteOf);
}

export async function addBugNote(bugId: string, n: { body: string; system?: boolean; authorName?: string | null; authorRole?: string | null }) {
  await bugNotes(bugId).add({
    body: n.body,
    system: !!n.system,
    authorName: n.authorName ?? null,
    authorRole: n.authorRole ?? null,
    createdAt: new Date(),
  });
}

/* ---------- Time tracking ---------- */

export type EntryScope = { projectId?: string; bugId?: string; userId?: string; clientId?: string };

export async function listEntries(scope: EntryScope = {}) {
  let q: FirebaseFirestore.Query = entries();
  if (scope.projectId) q = q.where("projectId", "==", scope.projectId);
  else if (scope.bugId) q = q.where("bugId", "==", scope.bugId);
  else if (scope.userId) q = q.where("userId", "==", scope.userId);
  else if (scope.clientId) q = q.where("clientId", "==", scope.clientId);
  return (await q.get()).docs.map(entryOf).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
}

/** Timers that are running right now (optionally only one person's). */
export async function listRunning(userId?: string) {
  let q: FirebaseFirestore.Query = entries().where("endedAt", "==", null);
  if (userId) q = q.where("userId", "==", userId);
  return (await q.get()).docs.map(entryOf);
}

export async function getEntry(id: string) {
  if (!id) return null;
  const d = await entries().doc(id).get();
  return d.exists ? entryOf(d) : null;
}

/** Inside a transaction: close a running entry and clear the "working now" flags. */
function closeEntry(tx: Transaction, e: TimeEntry, at: Date) {
  tx.update(entries().doc(e.id), { endedAt: at });
  tx.update(projects().doc(e.projectId), { [`workingNow.${e.userId}`]: FieldValue.delete() });
  if (e.bugId) tx.update(bugs().doc(e.bugId), { [`workingNow.${e.userId}`]: FieldValue.delete() });
}

/**
 * Starts a timer for `user` on a project (and optionally a bug).
 * A person can only run one timer at a time, so any running one is stopped first.
 */
export async function startTimer(user: { id: string; name: string }, project: Project, bug: Bug | null, note: string, startedAt?: Date) {
  const now = new Date();
  const start = startedAt ?? now;
  const ref = entries().doc();
  await firestore.runTransaction(async (tx) => {
    const running = (await tx.get(entries().where("endedAt", "==", null).where("userId", "==", user.id))).docs.map(entryOf);
    // Firestore needs every read before any write.
    const bugDocs = await Promise.all(running.filter((r) => r.bugId).map((r) => tx.get(bugs().doc(r.bugId!))));
    const liveBugs = new Set(bugDocs.filter((d) => d.exists).map((d) => d.id));
    // A back-dated start ("I began at 7:30") ends the previous timer at that moment.
    for (const r of running) {
      const end = new Date(Math.max(r.startedAt.getTime(), Math.min(start.getTime(), now.getTime())));
      closeEntry(tx, { ...r, bugId: r.bugId && liveBugs.has(r.bugId) ? r.bugId : null }, end);
    }

    tx.set(ref, {
      projectId: project.id,
      projectName: project.name,
      clientId: project.clientId,
      bugId: bug?.id ?? null,
      bugTitle: bug?.title ?? null,
      bugKind: bug?.kind ?? null,
      userId: user.id,
      userName: user.name,
      note,
      startedAt: start,
      endedAt: null,
      manual: false,
      createdAt: now,
    });
    tx.update(projects().doc(project.id), { [`workingNow.${user.id}`]: user.name, updatedAt: now });
    if (bug) tx.update(bugs().doc(bug.id), { [`workingNow.${user.id}`]: user.name });
  });
  return ref.id;
}

/** Stops a running entry. Returns the closed entry, or null if it was not running. */
export async function stopTimer(entryId: string) {
  const now = new Date();
  return firestore.runTransaction(async (tx) => {
    const d = await tx.get(entries().doc(entryId));
    if (!d.exists) return null;
    const e = entryOf(d);
    if (e.endedAt) return null;
    const bugExists = e.bugId ? (await tx.get(bugs().doc(e.bugId))).exists : false;
    closeEntry(tx, { ...e, bugId: bugExists ? e.bugId : null }, now);
    return { ...e, endedAt: now };
  });
}

export async function addManualEntry(e: Omit<TimeEntry, "id" | "manual">) {
  await entries().add({ ...e, manual: true, createdAt: new Date() });
}

export type BulkTask = { title: string; existingId: string | null; done: boolean; logs: { startedAt: Date; endedAt: Date }[] };

/** Adds tasks and their day-wise hours together: either everything is saved or nothing is. */
export async function addTasksWithHours(project: Project, person: { id: string; name: string }, by: { id: string; name: string }, list: BulkTask[]) {
  const now = new Date();
  const batch = firestore.batch();
  for (const t of list) {
    const ref = t.existingId ? bugs().doc(t.existingId) : bugs().doc();
    if (t.existingId) {
      batch.update(ref, { status: "FIXED", updatedAt: now });
    } else {
      batch.set(ref, {
        kind: "TASK",
        title: t.title,
        description: "",
        priority: "MEDIUM",
        status: t.done ? "FIXED" : "REPORTED",
        projectId: project.id,
        projectName: project.name,
        clientId: project.clientId,
        assignedToId: person.id,
        assignedToName: person.name,
        reportedById: by.id,
        reportedByName: by.name,
        workingNow: {},
        createdAt: now,
        updatedAt: now,
      });
    }
    batch.set(bugNotes(ref.id).doc(), {
      body: `Added with the task list by ${by.name}${t.logs.length ? ` · ${t.logs.length} day(s) of hours for ${person.name}` : ""}`,
      system: true,
      authorName: null,
      authorRole: null,
      createdAt: now,
    });
    for (const l of t.logs) {
      batch.set(entries().doc(), {
        projectId: project.id,
        projectName: project.name,
        clientId: project.clientId,
        bugId: ref.id,
        bugTitle: t.title,
        bugKind: "TASK",
        userId: person.id,
        userName: person.name,
        note: "",
        ...l,
        manual: true,
        hoursOnly: true,
        createdAt: now,
      });
    }
  }
  batch.update(projects().doc(project.id), { [`team.${person.id}`]: person.name, updatedAt: now });
  await batch.commit();
}

export async function updateEntry(entryId: string, data: Pick<TimeEntry, "startedAt" | "endedAt" | "note"> & Partial<Pick<TimeEntry, "bugId" | "bugTitle" | "bugKind" | "placed">>) {
  await entries().doc(entryId).update(data);
}

/* ---------- Equal split of logged time over tasks ---------- */

const MAX_SPLIT_WRITES = 450; // a Firestore batch is limited

/**
 * Re-labels the given entries so every task gets the same share, in order. The time is cut, never moved:
 * each piece stays on its own day and person, so day totals and amounts are unchanged.
 * The originals are kept so the split can be undone. Returns an error text, or null.
 */
export async function splitEntries(project: Project, ids: string[], tasks: Bug[], byName: string) {
  const docs = ids.length ? await firestore.getAll(...ids.map((i) => entries().doc(i))) : [];
  const list = docs
    .filter((d) => d.exists)
    .map((d) => ({ d, e: entryOf(d) }))
    .filter((x) => x.e.endedAt && x.e.projectId === project.id)
    .sort((a, b) => a.e.startedAt.getTime() - b.e.startedAt.getTime());
  const total = list.reduce((s, x) => s + entryMs(x.e), 0);
  if (!tasks.length || total < 60_000 * tasks.length) return "There is not enough time to share over these tasks";
  if (list.length * 2 + tasks.length * 2 > MAX_SPLIT_WRITES) return "Too many time entries at once. Choose a shorter period.";

  const now = new Date();
  const split = splits().doc();
  const batch = firestore.batch();
  let pos = 0; // how far along the total we are
  for (const { d, e } of list) {
    let at = e.startedAt.getTime();
    const end = e.endedAt!.getTime();
    while (at < end) {
      const i = Math.min(tasks.length - 1, Math.floor((pos * tasks.length) / total));
      const taskEnd = i === tasks.length - 1 ? Infinity : Math.ceil(((i + 1) * total) / tasks.length);
      const len = Math.min(end - at, taskEnd - pos);
      const t = tasks[i];
      batch.set(entries().doc(), {
        ...d.data(),
        bugId: t.id,
        bugTitle: t.title,
        bugKind: t.kind,
        startedAt: new Date(at),
        endedAt: new Date(at + len),
        manual: true,
        hoursOnly: true,
        placed: !e.hoursOnly || !!e.placed,
        splitId: split.id,
      });
      at += len;
      pos += len;
    }
    // Fails the whole batch if the entry was changed in the meantime.
    batch.delete(d.ref, { lastUpdateTime: d.updateTime! });
  }
  for (const t of tasks) {
    batch.set(bugNotes(t.id).doc(), { body: `Equal share of logged time (${tasks.length} tasks) set by ${byName}`, system: true, authorName: null, authorRole: null, createdAt: now });
  }
  batch.set(split, { projectId: project.id, byName, createdAt: now, originals: list.map(({ d }) => ({ id: d.id, data: d.data() })) });
  await batch.commit();
  return null;
}

/** The newest split on a project, or null. */
export async function lastSplit(projectId: string) {
  const q = await splits().where("projectId", "==", projectId).get();
  const d = q.docs.sort((a, b) => toDate(b.data().createdAt).getTime() - toDate(a.data().createdAt).getTime())[0];
  if (!d) return null;
  return { id: d.id, originals: d.data().originals as { id: string; data: FirebaseFirestore.DocumentData }[] };
}

/** Puts the original entries back and removes the pieces, unless the pieces were changed since. */
export async function undoSplit(split: NonNullable<Awaited<ReturnType<typeof lastSplit>>>) {
  const pieces = (await entries().where("splitId", "==", split.id).get()).docs;
  const now = pieces.reduce((s, d) => s + entryMs(entryOf(d)), 0);
  const before = split.originals.reduce((s, o) => s + toDate(o.data.endedAt).getTime() - toDate(o.data.startedAt).getTime(), 0);
  if (now !== before) return "Some of the shared time was edited or deleted after the split, so it can't be undone automatically.";
  const batch = firestore.batch();
  pieces.forEach((d) => batch.delete(d.ref, { lastUpdateTime: d.updateTime }));
  split.originals.forEach((o) => batch.set(entries().doc(o.id), o.data));
  batch.delete(splits().doc(split.id));
  await batch.commit();
  return null;
}

export async function deleteEntry(entryId: string) {
  const e = await getEntry(entryId);
  if (!e) return;
  if (!e.endedAt) await stopTimer(entryId);
  await entries().doc(entryId).delete();
}

/* ---------- Summaries ---------- */

export type HoursRow = { key: string; label: string; ms: number; count: number };

/** Total time grouped by any key (person, bug, day…). */
export function groupHours(list: TimeEntry[], key: (e: TimeEntry) => [string, string], now = Date.now()): HoursRow[] {
  const map = new Map<string, HoursRow>();
  for (const e of list) {
    const [k, label] = key(e);
    const row = map.get(k) ?? { key: k, label, ms: 0, count: 0 };
    row.ms += entryMs(e, now);
    row.count++;
    map.set(k, row);
  }
  return [...map.values()].sort((a, b) => b.ms - a.ms);
}

export const totalMs = (list: TimeEntry[], now = Date.now()) => list.reduce((s, e) => s + entryMs(e, now), 0);

/* ---------- Project documents (stored in Firestore in <1 MB chunks) ---------- */

/** Bytes per chunk: a Firestore document holds at most ~1 MiB, and Vercel accepts ≤4.5 MB per request. */
export const FILE_CHUNK = 768 * 1024;
export const FILE_MAX = 25 * 1024 * 1024;

export type ProjectFile = {
  id: string;
  projectId: string;
  clientId: string;
  name: string;
  type: string;
  size: number;
  chunks: number;
  note: string;
  /** DOCUMENT, QUOTATION, INVOICE or RECEIPT (older files have none and count as DOCUMENT). */
  category: string;
  status: "UPLOADING" | "READY";
  uploadedById: string;
  uploadedByName: string;
  uploaderRole: string;
  createdAt: Date;
};

const files = () => firestore.collection("files");
const fileChunks = (id: string) => files().doc(id).collection("chunks");
const fileOf = (d: DocumentSnapshot): ProjectFile => {
  const f = fromDoc<ProjectFile>(d, ["createdAt"]);
  return { ...f, category: f.category || "DOCUMENT" };
};

/** Who may see a project: admin, its client, or staff on its team / with a task or bug assigned on it. */
export async function canViewProject(user: { id: string; role: string }, p: { id: string; clientId: string; team?: Record<string, string> }) {
  if (user.role === "ADMIN") return true;
  if (user.role === "USER") return p.clientId === user.id;
  if (p.team?.[user.id]) return true;
  return (await listBugs({ assignedToId: user.id })).some((b) => b.projectId === p.id);
}

export async function listFiles(projectId: string) {
  return (await files().where("projectId", "==", projectId).get()).docs
    .map(fileOf)
    .filter((f) => f.status === "READY")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** Every finished document across a client's projects. */
export async function listClientFiles(clientId: string) {
  return (await files().where("clientId", "==", clientId).get()).docs
    .map(fileOf)
    .filter((f) => f.status === "READY")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function getFile(id: string) {
  const d = await files().doc(id).get();
  return d.exists ? fileOf(d) : null;
}

export async function createFile(f: Omit<ProjectFile, "id" | "chunks" | "status" | "createdAt">) {
  const ref = await files().add({ ...f, chunks: Math.max(1, Math.ceil(f.size / FILE_CHUNK)), status: "UPLOADING", createdAt: new Date() });
  return (await getFile(ref.id))!;
}

export async function putFileChunk(id: string, index: number, data: Buffer) {
  await fileChunks(id).doc(String(index).padStart(5, "0")).set({ i: index, data });
}

/** Marks the upload complete once every chunk is present and the sizes add up. */
export async function completeFile(f: ProjectFile) {
  const snap = await fileChunks(f.id).select("i").get();
  if (snap.size !== f.chunks) return false;
  await files().doc(f.id).update({ status: "READY" });
  return true;
}

export async function readFile(id: string) {
  const snap = await fileChunks(id).orderBy("i").get();
  return Buffer.concat(snap.docs.map((d) => Buffer.from(d.get("data") as Uint8Array)));
}

export async function deleteFile(id: string) {
  await firestore.recursiveDelete(files().doc(id));
}

/** Keep the client name copied onto projects in sync after the client's details change. */
export async function renameClientProjects(clientId: string, clientName: string) {
  const q = await projects().where("clientId", "==", clientId).get();
  if (q.empty) return;
  const batch = firestore.batch();
  q.docs.forEach((d) => batch.update(d.ref, { clientName }));
  await batch.commit();
}

/* ---------- Payments received from clients ---------- */

export type Payment = {
  id: string;
  projectId: string;
  projectName: string;
  clientId: string;
  amount: number;
  currency: string;
  /** Day the money was received. */
  paidOn: Date;
  method: string;
  reference: string;
  note: string;
  recordedByName: string;
  /** Sequential invoice number, e.g. NT-2026-0007 (older payments have none). */
  invoiceNo: string | null;
  /** Work days this payment settles (YYYY-MM-DD, India time), when the admin chose a range. */
  coversFrom: string | null;
  coversTo: string | null;
  createdAt: Date;
};

const payments = () => firestore.collection("payments");
const paymentOf = (d: DocumentSnapshot): Payment => {
  const p = fromDoc<Payment>(d, ["paidOn", "createdAt"]);
  return { ...p, amount: Number(p.amount) || 0, currency: p.currency || "INR", invoiceNo: p.invoiceNo ?? null, coversFrom: p.coversFrom ?? null, coversTo: p.coversTo ?? null };
};

export async function listPayments(scope: { projectId?: string; clientId?: string } = {}) {
  let q: FirebaseFirestore.Query = payments();
  if (scope.projectId) q = q.where("projectId", "==", scope.projectId);
  else if (scope.clientId) q = q.where("clientId", "==", scope.clientId);
  return (await q.get()).docs
    .map(paymentOf)
    .sort((a, b) => b.paidOn.getTime() - a.paidOn.getTime() || b.createdAt.getTime() - a.createdAt.getTime());
}

export async function getPayment(id: string) {
  if (!id) return null;
  const d = await payments().doc(id).get();
  return d.exists ? paymentOf(d) : null;
}

/** Saves the payment with the next invoice number for its year (NT-2026-0001, NT-2026-0002…). */
export async function addPayment(p: Omit<Payment, "id" | "createdAt" | "invoiceNo">) {
  const now = new Date();
  const year = p.paidOn.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 4);
  const counter = firestore.collection("counters").doc(`invoice-${year}`);
  const ref = payments().doc();
  const invoiceNo = await firestore.runTransaction(async (tx) => {
    const c = await tx.get(counter);
    const next = (Number(c.get("last")) || 0) + 1;
    const no = `NT-${year}-${String(next).padStart(4, "0")}`;
    tx.set(counter, { last: next });
    tx.set(ref, { ...p, invoiceNo: no, createdAt: now });
    return no;
  });
  await projects().doc(p.projectId).update({ updatedAt: now });
  return { id: ref.id, invoiceNo };
}

/** Deletes the payment and un-marks any days it had settled. */
export async function deletePayment(id: string) {
  const linked = await billDays().where("paymentId", "==", id).get();
  const batch = firestore.batch();
  linked.docs.forEach((d) => batch.update(d.ref, { paid: false, paidAt: null, paymentId: null }));
  batch.delete(payments().doc(id));
  await batch.commit();
}

/* ---------- Day-wise bill status (paid / not paid, sent) ---------- */

export type BillDay = {
  projectId: string;
  day: string;
  paid: boolean;
  paidAt: Date | null;
  paymentId: string | null;
  sentAt: Date | null;
};

const billDays = () => firestore.collection("billDays");
const billDayId = (projectId: string, day: string) => `${projectId}_${day}`;

/** day (YYYY-MM-DD) -> status, for one project. */
export async function listBillDays(projectId: string) {
  const q = await billDays().where("projectId", "==", projectId).get();
  return new Map(
    q.docs.map((d) => {
      const x = d.data();
      const b: BillDay = {
        projectId,
        day: x.day,
        paid: !!x.paid,
        paidAt: x.paidAt ? toDate(x.paidAt) : null,
        paymentId: x.paymentId ?? null,
        sentAt: x.sentAt ? toDate(x.sentAt) : null,
      };
      return [b.day, b] as const;
    }),
  );
}

/** Marks days paid or unpaid (optionally linking the payment that settled them). */
export async function setDaysPaid(project: Pick<Project, "id" | "clientId">, days: string[], paid: boolean, paymentId: string | null = null) {
  const now = new Date();
  for (let i = 0; i < days.length; i += 400) {
    const batch = firestore.batch();
    for (const day of days.slice(i, i + 400)) {
      batch.set(
        billDays().doc(billDayId(project.id, day)),
        { projectId: project.id, clientId: project.clientId, day, paid, paidAt: paid ? now : null, paymentId: paid ? paymentId : null },
        { merge: true },
      );
    }
    await batch.commit();
  }
}

/** Remembers that the bill for these days went out on WhatsApp. */
export async function markDaysSent(project: Pick<Project, "id" | "clientId">, days: string[]) {
  const now = new Date();
  for (let i = 0; i < days.length; i += 400) {
    const batch = firestore.batch();
    for (const day of days.slice(i, i + 400)) {
      batch.set(billDays().doc(billDayId(project.id, day)), { projectId: project.id, clientId: project.clientId, day, sentAt: now }, { merge: true });
    }
    await batch.commit();
  }
}
