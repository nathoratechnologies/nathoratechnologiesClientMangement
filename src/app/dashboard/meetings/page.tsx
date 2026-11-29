import Link from "next/link";
import { Video, Users } from "lucide-react";
import { listUsers, isPlaceholderEmail } from "@/lib/db";
import { listProjects } from "@/lib/portal";
import { listMeetings, meetingWhen, type Meeting } from "@/lib/meetings";
import { requireUser } from "@/lib/auth";
import { googleConfigured } from "@/lib/google";
import { whatsAppConfigured } from "@/lib/whatsapp";
import { todayIST } from "@/lib/bill";
import { PageTitle } from "@/components/dash/ui";
import { Badge } from "@/components/dash/portal-ui";
import { MeetingForm } from "@/components/dash/MeetingForm";

export default async function MeetingsPage() {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  const [{ upcoming, past }, users, projects] = await Promise.all([
    listMeetings(isAdmin ? undefined : user.id),
    isAdmin ? listUsers() : Promise.resolve([]),
    isAdmin ? listProjects() : Promise.resolve([]),
  ]);
  const person = (u: (typeof users)[number]) => ({
    id: u.id,
    name: u.company ? `${u.company} · ${u.name}` : u.name,
    sub: u.phone || (isPlaceholderEmail(u.email) ? `@${u.username}` : u.email),
    hasPhone: !!u.phone,
  });
  const active = users.filter((u) => u.active && u.id !== user.id);

  return (
    <>
      <PageTitle title="Meetings" sub={isAdmin ? "Schedule a Google Meet and send the link on WhatsApp" : "Meetings you are invited to"} />
      <div className={`grid gap-6 ${isAdmin ? "lg:grid-cols-[1fr_400px]" : ""}`}>
        <div className="space-y-10">
          <section>
            <h2 className="font-display mb-4 text-lg font-semibold">Upcoming</h2>
            <MeetingList items={upcoming} empty="No upcoming meetings." />
          </section>
          {past.length > 0 && (
            <section>
              <h2 className="font-display mb-4 text-lg font-semibold">Past</h2>
              <MeetingList items={past.slice(0, 20)} past />
            </section>
          )}
        </div>
        {isAdmin && (
          <div className="card h-fit p-6">
            <h2 className="font-display mb-1 font-semibold">Schedule a meeting</h2>
            <p className="mb-5 text-sm text-mist">
              {googleConfigured() ? "A Google Meet link is created for you, and invites go to everyone with an email." : "Google Calendar isn't connected, so paste a Meet link (meet.new makes one)."}
            </p>
            <MeetingForm
              staff={active.filter((u) => u.role !== "USER").map(person)}
              clients={active.filter((u) => u.role === "USER").map(person)}
              projects={projects.map((p) => ({ id: p.id, label: `${p.clientName} · ${p.name}` })).sort((a, b) => a.label.localeCompare(b.label))}
              today={todayIST()}
              google={googleConfigured()}
              whatsapp={whatsAppConfigured()}
            />
          </div>
        )}
      </div>
    </>
  );
}

function MeetingList({ items, past, empty = "Nothing here." }: { items: Meeting[]; past?: boolean; empty?: string }) {
  if (!items.length) return <div className="card p-8 text-center text-sm text-mist">{empty}</div>;
  return (
    <ul className="card divide-y divide-white/5 overflow-hidden">
      {items.map((m) => {
        const sent = m.attendees.filter((a) => a.sentAt).length;
        return (
          <li key={m.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-gold-500/30 bg-gold-500/10 text-gold-300">
              <Video size={18} aria-hidden="true" />
            </span>
            <Link href={`/dashboard/meetings/${m.id}`} className="min-w-0 flex-1 hover:underline">
              <p className="truncate font-semibold">{m.title}</p>
              <p className="truncate text-sm text-mist">
                {meetingWhen(m)}
                {m.projectName ? ` · ${m.projectName}` : ""}
              </p>
              <p className="flex items-center gap-1 truncate text-xs text-mist">
                <Users size={12} aria-hidden="true" /> {m.attendees.map((a) => a.name).join(", ")}
              </p>
            </Link>
            {!past && <Badge tone={sent === m.attendees.length ? "green" : "gold"}>{sent}/{m.attendees.length} sent</Badge>}
            {!past && (
              <a href={m.meetUrl} target="_blank" rel="noopener noreferrer" className="btn-gold !min-h-10 !px-4 !py-2 text-sm">
                Join
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
