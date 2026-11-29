"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import * as db from "./db";
import * as portal from "./portal";
import * as meet from "./meetings";
import { requireUser } from "./auth";
import { createMeetEvent, deleteMeetEvent, googleConfigured } from "./google";
import { sendText, whatsAppConfigured } from "./whatsapp";
import type { FormState } from "./actions";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/**
 * Schedule a meeting with the chosen staff (and optionally clients).
 * The Google Meet link is created through Google Calendar when it is set up;
 * otherwise the admin pastes a link (e.g. from meet.new).
 */
export async function scheduleMeeting(_: FormState, f: FormData): Promise<FormState> {
  const me = await requireUser(["ADMIN"]);
  const title = str(f, "title");
  if (title.length < 3) return { error: "Give the meeting a title" };
  const date = str(f, "date");
  const time = str(f, "time");
  const startsAt = new Date(`${date}T${time}:00+05:30`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time) || Number.isNaN(startsAt.getTime())) return { error: "Enter the date and time" };
  if (startsAt.getTime() < Date.now() - 10 * 60_000) return { error: "That time has already passed" };
  const durationMin = Math.min(480, Math.max(10, Number(str(f, "duration")) || 30));

  const ids = [...new Set(f.getAll("attendees").map(String).filter(Boolean))];
  if (!ids.length) return { error: "Select at least one person to invite" };
  const people = (await Promise.all(ids.map((id) => db.getUserById(id)))).filter((u): u is db.User => !!u && u.active && u.id !== me.id);
  if (!people.length) return { error: "Select at least one person to invite" };

  const project = str(f, "projectId") ? await portal.getProject(str(f, "projectId")) : null;
  const agenda = str(f, "agenda").slice(0, 1500);

  let meetUrl = str(f, "meetUrl");
  let calendarEventId: string | null = null;
  if (!meetUrl) {
    if (!googleConfigured()) return { error: "Google Meet is not connected yet. Click “Get a link from meet.new”, copy the link and paste it in the Meet link box." };
    try {
      const ev = await createMeetEvent({
        title,
        description: [agenda, project ? `Project: ${project.name}` : ""].filter(Boolean).join("\n\n"),
        start: startsAt,
        end: new Date(startsAt.getTime() + durationMin * 60_000),
        emails: people.map((p) => p.email).filter((e) => !db.isPlaceholderEmail(e)),
        requestId: randomUUID(),
      });
      meetUrl = ev.meetUrl;
      calendarEventId = ev.eventId;
    } catch (err) {
      return { error: `${(err as Error).message}. You can paste a link from meet.new instead.` };
    }
  } else if (!/^https:\/\/\S+$/.test(meetUrl)) {
    return { error: "Paste the full meeting link, e.g. https://meet.google.com/abc-defg-hij" };
  }

  const id = await meet.createMeeting({
    title: title.slice(0, 200),
    agenda,
    startsAt,
    durationMin,
    meetUrl,
    calendarEventId,
    projectId: project?.id ?? null,
    projectName: project?.name ?? null,
    attendees: people.map((p) => ({ id: p.id, name: p.name, phone: p.phone, role: p.role, sentAt: null })),
    createdByName: me.name,
  });

  // Send right away through the WhatsApp API when it is set up and the admin left the box ticked.
  if (f.get("send") === "1" && whatsAppConfigured()) await sendInvites(id);
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/meetings/${id}`);
}

async function sendInvites(meetingId: string, only?: string[]) {
  const m = await meet.getMeeting(meetingId);
  if (!m) return { sent: 0, failed: [] as string[] };
  const sent: string[] = [];
  const failed: string[] = [];
  for (const inv of meet.invitations(m)) {
    if (only && !only.includes(inv.id)) continue;
    if (!inv.phone) {
      failed.push(`${inv.name} (no number)`);
      continue;
    }
    const log = await sendText(inv.phone, inv.text, "MEETING");
    if (log.status === "SENT") sent.push(inv.id);
    else failed.push(inv.name);
  }
  if (sent.length) await meet.markMeetingSent(meetingId, sent);
  return { sent: sent.length, failed };
}

/** Send the WhatsApp invitation to everyone invited (or just one person). */
export async function sendMeetingInvites(meetingId: string, userId: string | null, _: FormState): Promise<FormState> {
  await requireUser(["ADMIN"]);
  if (!whatsAppConfigured()) return { error: "WhatsApp API keys are not set up yet. Use the “Open in WhatsApp” buttons instead." };
  const r = await sendInvites(meetingId, userId ? [userId] : undefined);
  revalidatePath("/dashboard", "layout");
  if (!r.sent && r.failed.length) return { error: `Not sent: ${r.failed.join(", ")}` };
  return { ok: true, message: `Sent to ${r.sent} ${r.sent === 1 ? "person" : "people"}${r.failed.length ? `. Not sent: ${r.failed.join(", ")}` : ""}` };
}

/** Remember that the admin sent the invitation by hand (Open in WhatsApp). */
export async function markInviteSent(meetingId: string, userId: string) {
  await requireUser(["ADMIN"]);
  await meet.markMeetingSent(meetingId, [userId]);
  revalidatePath("/dashboard", "layout");
}

export async function cancelMeeting(meetingId: string) {
  await requireUser(["ADMIN"]);
  const m = await meet.getMeeting(meetingId);
  if (!m) return;
  if (m.calendarEventId && googleConfigured()) await deleteMeetEvent(m.calendarEventId).catch(() => {});
  await meet.deleteMeeting(meetingId);
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/meetings");
}
