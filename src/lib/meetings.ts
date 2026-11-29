import "server-only";
import type { DocumentSnapshot } from "firebase-admin/firestore";
import { connection } from "next/server";
import { firestore } from "./firebase";
import { toDate } from "./db";
import { site, waLink } from "./site";
import { toWaNumber } from "./whatsapp";

export type Attendee = { id: string; name: string; phone: string | null; role: string; sentAt: Date | null };

export type Meeting = {
  id: string;
  title: string;
  agenda: string;
  startsAt: Date;
  durationMin: number;
  meetUrl: string;
  calendarEventId: string | null;
  projectId: string | null;
  projectName: string | null;
  attendees: Attendee[];
  /** userIds, for "meetings I am invited to" queries. */
  attendeeIds: string[];
  createdByName: string;
  createdAt: Date;
};

const meetings = () => firestore.collection("meetings");

const meetingOf = (d: DocumentSnapshot): Meeting => {
  const x = d.data() ?? {};
  return {
    id: d.id,
    title: x.title ?? "",
    agenda: x.agenda ?? "",
    startsAt: toDate(x.startsAt),
    durationMin: Number(x.durationMin) || 30,
    meetUrl: x.meetUrl ?? "",
    calendarEventId: x.calendarEventId ?? null,
    projectId: x.projectId ?? null,
    projectName: x.projectName ?? null,
    attendees: ((x.attendees ?? []) as Record<string, unknown>[]).map((a) => ({
      id: String(a.id),
      name: String(a.name ?? ""),
      phone: (a.phone as string) ?? null,
      role: String(a.role ?? "STAFF"),
      sentAt: a.sentAt ? toDate(a.sentAt) : null,
    })),
    attendeeIds: x.attendeeIds ?? [],
    createdByName: x.createdByName ?? "",
    createdAt: toDate(x.createdAt),
  };
};

/** Admin: every meeting. Others: meetings they are invited to. Soonest upcoming first, then past (newest first). */
export async function listMeetings(userId?: string) {
  const q = userId ? meetings().where("attendeeIds", "array-contains", userId) : meetings();
  const all = (await q.get()).docs.map(meetingOf);
  await connection(); // request-time clock under Cache Components
  const now = Date.now();
  const end = (m: Meeting) => m.startsAt.getTime() + m.durationMin * 60_000;
  const upcoming = all.filter((m) => end(m) >= now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const past = all.filter((m) => end(m) < now).sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
  return { upcoming, past };
}

export async function getMeeting(id: string) {
  const d = await meetings().doc(id).get();
  return d.exists ? meetingOf(d) : null;
}

export async function createMeeting(m: Omit<Meeting, "id" | "createdAt" | "attendeeIds">) {
  const ref = await meetings().add({
    ...m,
    attendees: m.attendees.map((a) => ({ ...a, sentAt: null })),
    attendeeIds: m.attendees.map((a) => a.id),
    createdAt: new Date(),
  });
  return ref.id;
}

export async function markMeetingSent(id: string, userIds: string[]) {
  const m = await getMeeting(id);
  if (!m) return;
  const now = new Date();
  await meetings().doc(id).update({ attendees: m.attendees.map((a) => (userIds.includes(a.id) ? { ...a, sentAt: now } : a)) });
}

export async function deleteMeeting(id: string) {
  await meetings().doc(id).delete();
}

const TZ = "Asia/Kolkata";
export const meetingWhen = (m: Pick<Meeting, "startsAt" | "durationMin">) => {
  const day = m.startsAt.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: TZ });
  const t = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: TZ });
  return `${day}, ${t(m.startsAt)} – ${t(new Date(m.startsAt.getTime() + m.durationMin * 60_000))}`;
};

/** WhatsApp invitation text for one person. */
export function meetingText(m: Meeting, name: string) {
  return [
    `Hi ${name.split(" ")[0]},`,
    "",
    `*Meeting: ${m.title}*`,
    `When: ${meetingWhen(m)} (IST)`,
    ...(m.projectName ? [`Project: ${m.projectName}`] : []),
    ...(m.agenda ? ["", m.agenda] : []),
    "",
    `Join on Google Meet: ${m.meetUrl}`,
    "",
    `— ${site.name}`,
  ].join("\n");
}

/** Per-attendee invitation with a wa.me link (null when they have no number). */
export const invitations = (m: Meeting) =>
  m.attendees.map((a) => {
    const text = meetingText(m, a.name);
    const phone = a.phone ? toWaNumber(a.phone) : null;
    return { ...a, text, waUrl: phone ? waLink(phone, text) : null };
  });
