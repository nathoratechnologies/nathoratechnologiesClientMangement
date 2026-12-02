import "server-only";
import { getUserById, type User } from "./db";
import { entryMs, listBillDays, listEntries, listPayments, type BillDay, type Payment, type Project, type TimeEntry } from "./portal";
import { PAYMENT_METHOD_LABEL, amountFor, fmtDuration, fmtMoney, invoiceNoOf, msToHours } from "./portal-config";
import { site, waLink } from "./site";
import { toWaNumber } from "./whatsapp";

const TZ = "Asia/Kolkata";
export const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
export const dayOf = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
export const isDay = (v: string | undefined | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const clock = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const noon = (day: string) => new Date(`${day}T12:00:00+05:30`);
export const longDay = (day: string) => noon(day).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: TZ });
export const shortDay = (day: string) => noon(day).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: TZ });
const workLabel = (s: TimeEntry) => (s.bugTitle ? `${s.bugKind === "TASK" ? "Task" : "Bug"}: ${s.bugTitle}` : "");

/** First day of this month (India time). */
export const monthStartIST = () => `${todayIST().slice(0, 7)}-01`;

/** Who receives a bill on WhatsApp and the wa.me link for a message. */
function recipient(client: User | null, project: Project, text: string) {
  const phone = client?.phone ? toWaNumber(client.phone) : null;
  return { phone, clientName: client?.name ?? project.clientName, waUrl: phone ? waLink(phone, text) : null };
}

export type DayBill = {
  day: string;
  sessions: TimeEntry[];
  dayMs: number;
  dayAmount: number;
  totalMs: number;
  totalAmount: number;
  paid: boolean;
  text: string;
  /** Client's WhatsApp number (digits), or null when none is saved. */
  phone: string | null;
  clientName: string;
  /** wa.me link that opens WhatsApp with the bill typed in. */
  waUrl: string | null;
};

/** Everything worked on `project` on `day` (YYYY-MM-DD, India time), as numbers and as a WhatsApp message. */
export async function buildDayBill(project: Project, day: string): Promise<DayBill> {
  const [all, client, status] = await Promise.all([listEntries({ projectId: project.id }), getUserById(project.clientId), listBillDays(project.id)]);
  const now = Date.now();
  // Finished sessions only: a running timer has no end time to bill yet.
  const done = all.filter((e) => e.endedAt);
  const sessions = done.filter((e) => dayOf(e.startedAt) === day).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const dayMs = sessions.reduce((s, e) => s + entryMs(e, now), 0);
  const totalMs = done.reduce((s, e) => s + entryMs(e, now), 0);
  const rate = project.hourlyRate;
  const cur = project.currency;
  const money = (ms: number) => fmtMoney(amountFor(ms, rate), cur);
  const team = new Set(sessions.map((s) => s.userName)).size > 1;
  const paid = !!status.get(day)?.paid;

  const lines = [
    `*${site.name} — Work report*`,
    `Project: ${project.name}`,
    `Date: ${longDay(day)}`,
    "",
    "Work done:",
    ...(sessions.length
      ? sessions.map((s) => {
          const what = [workLabel(s), s.note].filter(Boolean).join(" — ");
          return `• ${s.hoursOnly ? "" : `${clock(s.startedAt)} – ${clock(s.endedAt!)} · `}${fmtDuration(entryMs(s, now))}${team ? ` (${s.userName})` : ""}${what ? `\n   ${what}` : ""}`;
        })
      : ["• No finished work sessions on this day"]),
    "",
    `Total time: ${fmtDuration(dayMs)} (${msToHours(dayMs).toFixed(2)} h)`,
    ...(rate > 0 ? [`Rate: ${fmtMoney(rate, cur)} / hour`, `*Amount: ${money(dayMs)}*`, `Status: ${paid ? "Paid ✅" : "Payment pending"}`] : []),
    "",
    `Project total so far: ${fmtDuration(totalMs)}${rate > 0 ? ` · ${money(totalMs)}` : ""}`,
    `Full report: ${site.url}/dashboard/projects/${project.id}?tab=billing`,
  ];
  const text = lines.join("\n");

  return {
    day,
    sessions,
    dayMs,
    dayAmount: amountFor(dayMs, rate),
    totalMs,
    totalAmount: amountFor(totalMs, rate),
    paid,
    text,
    ...recipient(client, project, text),
  };
}

/* ---------- Day-wise ledger ---------- */

export type LedgerDay = {
  day: string;
  ms: number;
  amount: number;
  sessions: number;
  paid: boolean;
  paymentId: string | null;
  sentAt: Date | null;
};

/** One row per day with finished work, newest first, with its paid / sent status. */
export function ledgerOf(project: Pick<Project, "hourlyRate">, entries: TimeEntry[], status: Map<string, BillDay>, now = Date.now()): LedgerDay[] {
  const map = new Map<string, { ms: number; sessions: number }>();
  for (const e of entries) {
    if (!e.endedAt) continue;
    const d = dayOf(e.startedAt);
    const row = map.get(d) ?? { ms: 0, sessions: 0 };
    row.ms += entryMs(e, now);
    row.sessions++;
    map.set(d, row);
  }
  return [...map.entries()]
    .map(([day, r]) => {
      const s = status.get(day);
      return { day, ms: r.ms, amount: amountFor(r.ms, project.hourlyRate), sessions: r.sessions, paid: !!s?.paid, paymentId: s?.paymentId ?? null, sentAt: s?.sentAt ?? null };
    })
    .sort((a, b) => b.day.localeCompare(a.day));
}

export const inRange = (day: string, from: string, to: string) => day >= from && day <= to;

export function ledgerTotals(days: LedgerDay[]) {
  const sum = (list: LedgerDay[], k: "ms" | "amount") => Math.round(list.reduce((s, d) => s + d[k], 0) * 100) / 100;
  const paid = days.filter((d) => d.paid);
  const unpaid = days.filter((d) => !d.paid);
  return { ms: sum(days, "ms"), amount: sum(days, "amount"), paidAmount: sum(paid, "amount"), unpaidAmount: sum(unpaid, "amount"), unpaidMs: sum(unpaid, "ms"), paidDays: paid.length, unpaidDays: unpaid.length };
}

export type RangeBill = { from: string; to: string; days: LedgerDay[]; totals: ReturnType<typeof ledgerTotals>; text: string; phone: string | null; clientName: string; waUrl: string | null };

/** Statement for every work day from `from` to `to` (inclusive), with what is paid and what is still due. */
export async function buildRangeBill(project: Project, from: string, to: string): Promise<RangeBill> {
  const [all, status, client] = await Promise.all([listEntries({ projectId: project.id }), listBillDays(project.id), getUserById(project.clientId)]);
  const days = ledgerOf(project, all, status).filter((d) => inRange(d.day, from, to)).reverse(); // oldest first in a statement
  const totals = ledgerTotals(days);
  const cur = project.currency;
  const rate = project.hourlyRate;
  const priced = rate > 0;

  const lines = [
    `*${site.name} — Work statement*`,
    `Project: ${project.name}`,
    `Period: ${longDay(from)} – ${longDay(to)}`,
    "",
    ...(days.length
      ? days.map((d) => `• ${shortDay(d.day)}: ${fmtDuration(d.ms)}${priced ? ` · ${fmtMoney(d.amount, cur)}` : ""}${priced ? (d.paid ? " ✅ Paid" : " · Pending") : ""}`)
      : ["• No finished work in this period"]),
    "",
    `Total time: ${fmtDuration(totals.ms)} (${msToHours(totals.ms).toFixed(2)} h) over ${days.length} day${days.length === 1 ? "" : "s"}`,
    ...(priced
      ? [
          `Rate: ${fmtMoney(rate, cur)} / hour`,
          `Total amount: ${fmtMoney(totals.amount, cur)}`,
          ...(totals.paidAmount > 0 ? [`Already paid: ${fmtMoney(totals.paidAmount, cur)}`] : []),
          `*Amount due: ${fmtMoney(totals.unpaidAmount, cur)}*`,
        ]
      : []),
    "",
    `Full report: ${site.url}/dashboard/projects/${project.id}?tab=billing&from=${from}&to=${to}`,
  ];
  const text = lines.join("\n");
  return { from, to, days, totals, text, ...recipient(client, project, text) };
}

/* ---------- Invoice for a payment ---------- */

export type Invoice = {
  payment: Payment;
  invoiceNo: string;
  client: User | null;
  /** Work days the payment covers (when a range was chosen). */
  days: LedgerDay[];
  coveredMs: number;
  coveredAmount: number;
  workAmount: number;
  paidTotal: number;
  balance: number;
  text: string;
  phone: string | null;
  clientName: string;
  waUrl: string | null;
};

export async function buildInvoice(project: Project, payment: Payment): Promise<Invoice> {
  const [all, status, client, payments] = await Promise.all([
    listEntries({ projectId: project.id }),
    listBillDays(project.id),
    getUserById(project.clientId),
    listPayments({ projectId: project.id }),
  ]);
  const ledger = ledgerOf(project, all, status);
  const days = payment.coversFrom && payment.coversTo ? ledger.filter((d) => inRange(d.day, payment.coversFrom!, payment.coversTo!)).reverse() : [];
  const covered = ledgerTotals(days);
  const workAmount = ledgerTotals(ledger).amount;
  const paidTotal = Math.round(payments.filter((p) => p.currency === project.currency).reduce((s, p) => s + p.amount, 0) * 100) / 100;
  const balance = Math.round((workAmount - paidTotal) * 100) / 100;
  const cur = payment.currency;
  const invoiceNo = invoiceNoOf(payment);
  const to = client ? (client.company ? `${client.company} (${client.name})` : client.name) : project.clientName;

  const lines = [
    `*${site.name} — Invoice ${invoiceNo}*`,
    `Date: ${longDay(dayOf(payment.paidOn))}`,
    `To: ${to}`,
    `Project: ${project.name}`,
    "",
    ...(days.length
      ? [
          `Work covered: ${longDay(payment.coversFrom!)} – ${longDay(payment.coversTo!)}`,
          ...days.map((d) => `• ${shortDay(d.day)}: ${fmtDuration(d.ms)}${project.hourlyRate > 0 ? ` · ${fmtMoney(d.amount, cur)}` : ""}`),
          `Total: ${fmtDuration(covered.ms)}${project.hourlyRate > 0 ? ` · ${fmtMoney(covered.amount, cur)}` : ""}`,
          "",
        ]
      : []),
    `*Amount received: ${fmtMoney(payment.amount, cur)}*`,
    `Paid by: ${PAYMENT_METHOD_LABEL[payment.method] ?? payment.method}${payment.reference ? ` · Ref ${payment.reference}` : ""}`,
    ...(payment.note ? [`For: ${payment.note}`] : []),
    "Status: PAID ✅",
    ...(project.hourlyRate > 0
      ? [
          "",
          "Project account:",
          `Work done so far: ${fmtMoney(workAmount, project.currency)}`,
          `Paid so far: ${fmtMoney(paidTotal, project.currency)}`,
          balance > 0 ? `Balance due: ${fmtMoney(balance, project.currency)}` : balance < 0 ? `Advance with us: ${fmtMoney(-balance, project.currency)}` : "Balance: nothing due",
        ]
      : []),
    "",
    `Invoice: ${site.url}/dashboard/payments/${payment.id}`,
    "Thank you!",
  ];
  const text = lines.join("\n");
  return { payment, invoiceNo, client, days, coveredMs: covered.ms, coveredAmount: covered.amount, workAmount, paidTotal, balance, text, ...recipient(client, project, text) };
}
