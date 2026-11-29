import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, MessageCircle, Trash2, Video } from "lucide-react";
import { getMeeting, invitations, meetingWhen } from "@/lib/meetings";
import { requireUser } from "@/lib/auth";
import { cancelMeeting, markInviteSent, sendMeetingInvites } from "@/lib/meeting-actions";
import { whatsAppConfigured } from "@/lib/whatsapp";
import { timeAgo } from "@/components/dash/ui";
import { ActionButton } from "@/components/dash/BillPanel";
import { ConfirmButton } from "@/components/dash/Live";

export default async function MeetingDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const m = await getMeeting(id);
  const isAdmin = user.role === "ADMIN";
  if (!m || (!isAdmin && !m.attendeeIds.includes(user.id))) notFound();
  const invites = invitations(m);
  const api = whatsAppConfigured();

  return (
    <>
      <Link href="/dashboard/meetings" className="mb-6 inline-flex items-center gap-2 text-sm text-mist hover:text-white">
        <ArrowLeft size={16} aria-hidden="true" /> Meetings
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-mist">Scheduled by {m.createdByName} · {timeAgo(m.createdAt)}</p>
          <h1 className="font-display mt-1 text-2xl font-bold break-words sm:text-3xl">{m.title}</h1>
          <p className="mt-1 text-mist">
            {meetingWhen(m)} (IST){m.projectName ? ` · ${m.projectName}` : ""}
          </p>
        </div>
        <a href={m.meetUrl} target="_blank" rel="noopener noreferrer" className="btn-gold">
          <Video size={16} aria-hidden="true" /> Join Google Meet
        </a>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {m.agenda && (
            <div className="card p-6">
              <h2 className="font-display mb-3 font-semibold">Agenda</h2>
              <p className="text-sm leading-relaxed whitespace-pre-wrap text-mist">{m.agenda}</p>
            </div>
          )}
          <section>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-semibold">Invited ({m.attendees.length})</h2>
              {isAdmin && api && <ActionButton action={sendMeetingInvites.bind(null, id, null)} label="Send to all on WhatsApp" className="btn-gold !min-h-10 !px-4 !py-2 text-sm" />}
            </div>
            <ul className="card divide-y divide-white/5 overflow-hidden">
              {invites.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{a.name}</p>
                    <p className="truncate text-xs text-mist">
                      {a.role === "USER" ? "Client" : "Staff"} · {a.phone ?? <span className="text-red-300">no WhatsApp number</span>}
                      {a.sentAt ? ` · sent ${timeAgo(a.sentAt)}` : ""}
                    </p>
                  </div>
                  {a.sentAt && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300">
                      <Check size={14} aria-hidden="true" /> Sent
                    </span>
                  )}
                  {isAdmin && a.waUrl && (
                    <a href={a.waUrl} target="_blank" rel="noopener noreferrer" className="btn-ghost !min-h-10 !px-3 !py-2 text-sm">
                      <MessageCircle size={15} aria-hidden="true" /> Open in WhatsApp
                    </a>
                  )}
                  {isAdmin && !a.sentAt && a.waUrl && (
                    <form action={markInviteSent.bind(null, id, a.id)}>
                      <button className="btn-ghost !min-h-10 !px-3 !py-2 text-sm">Mark sent</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            {isAdmin && (
              <p className="mt-3 text-xs text-mist">
                “Open in WhatsApp” opens the chat with the invitation typed in; press send there, then “Mark sent”.
                {api ? " “Send to all” sends through the WhatsApp API (people who haven't messaged you in 24 hours may need an approved template)." : ""}
              </p>
            )}
          </section>
        </div>
        <div className="space-y-6">
          <div className="card p-5">
            <h2 className="font-display mb-2 font-semibold">Meet link</h2>
            <a href={m.meetUrl} target="_blank" rel="noopener noreferrer" className="text-sm break-all text-gold-300 hover:underline">{m.meetUrl}</a>
            {m.calendarEventId && <p className="mt-2 text-xs text-mist">Added to Google Calendar; guests with an email got Google&apos;s invite too.</p>}
          </div>
          {isAdmin && invites[0] && (
            <div className="card p-5">
              <h2 className="font-display mb-2 font-semibold">Message preview</h2>
              <pre className="rounded-xl border border-white/10 bg-navy-950/60 p-3 font-sans text-xs leading-relaxed whitespace-pre-wrap text-mist">{invites[0].text}</pre>
            </div>
          )}
          {isAdmin && (
            <form action={cancelMeeting.bind(null, id)}>
              <ConfirmButton message="Cancel and delete this meeting?" className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-red-400/30 text-sm text-red-200 hover:bg-red-500/10">
                <Trash2 size={16} aria-hidden="true" /> Cancel meeting
              </ConfirmButton>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
