import type { TimeEntry } from "./portal";

/** Start of today / this week (Mon) / this month, in India time. */
export function periodStarts(now: number) {
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const day = new Date(`${today}T00:00:00+05:30`).getTime();
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon = 0
  return {
    day,
    week: day - weekday * 86_400_000,
    month: new Date(`${today.slice(0, 7)}-01T00:00:00+05:30`).getTime(),
  };
}

/** Time inside [from, now], clipping entries that started earlier. */
export function msSince(list: Pick<TimeEntry, "startedAt" | "endedAt">[], from: number, now: number) {
  return list.reduce((s, e) => {
    const end = e.endedAt ? e.endedAt.getTime() : now;
    return s + Math.max(0, end - Math.max(from, e.startedAt.getTime()));
  }, 0);
}
