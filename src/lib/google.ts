import "server-only";

/**
 * Google Calendar + Meet, using an OAuth refresh token for the Google account that owns the meetings.
 * Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN (scope: calendar.events).
 * GOOGLE_CALENDAR_ID is optional (defaults to that account's main calendar).
 */
export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REFRESH_TOKEN);

async function accessToken() {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new Error(`Google sign-in failed: ${json.error_description ?? json.error ?? res.status}`);
  return json.access_token as string;
}

const calendar = () => encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || "primary");

/** Creates a calendar event with a Google Meet link. Guests with an email also get Google's invite. */
export async function createMeetEvent(m: { title: string; description: string; start: Date; end: Date; emails: string[]; requestId: string }) {
  const token = await accessToken();
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${calendar()}/events?conferenceDataVersion=1&sendUpdates=all`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      summary: m.title,
      description: m.description,
      start: { dateTime: m.start.toISOString(), timeZone: "Asia/Kolkata" },
      end: { dateTime: m.end.toISOString(), timeZone: "Asia/Kolkata" },
      attendees: m.emails.map((email) => ({ email })),
      conferenceData: { createRequest: { requestId: m.requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } },
    }),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Calendar refused the meeting: ${json.error?.message ?? res.status}`);
  const meetUrl: string | undefined = json.hangoutLink ?? json.conferenceData?.entryPoints?.find((e: { entryPointType: string }) => e.entryPointType === "video")?.uri;
  if (!meetUrl) throw new Error("Google created the event but returned no Meet link");
  return { eventId: json.id as string, meetUrl, htmlLink: (json.htmlLink as string) ?? null };
}

export async function deleteMeetEvent(eventId: string) {
  const token = await accessToken();
  await fetch(`https://www.googleapis.com/calendar/v3/calendars/${calendar()}/events/${encodeURIComponent(eventId)}?sendUpdates=all`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
}
