import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { getPayment, getProject } from "@/lib/portal";
import { requireUser } from "@/lib/auth";
import { buildInvoice, dayOf, longDay, shortDay } from "@/lib/bill";
import { sendInvoice } from "@/lib/portal-actions";
import { PAYMENT_METHOD_LABEL, fmtDuration, fmtMoney } from "@/lib/portal-config";
import { site } from "@/lib/site";
import { whatsAppConfigured } from "@/lib/whatsapp";
import { isPlaceholderEmail } from "@/lib/db";
import { BillPanel } from "@/components/dash/BillPanel";
import { PrintButton } from "@/components/dash/Live";
import { Logo } from "@/components/Logo";

/** Invoice for a payment received: printable (Save as PDF) and ready to send on WhatsApp. */
export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string }> }) {
  const [{ id }, { new: fresh }] = await Promise.all([params, searchParams]);
  const user = await requireUser(["ADMIN", "USER"]);
  const payment = await getPayment(id);
  if (!payment || (user.role === "USER" && payment.clientId !== user.id)) notFound();
  const project = await getProject(payment.projectId);
  if (!project) notFound();
  const inv = await buildInvoice(project, payment);
  const isAdmin = user.role === "ADMIN";
  const c = inv.client;
  const cur = payment.currency;
  const priced = project.hourlyRate > 0;

  return (
    <>
      <Link href={isAdmin ? `/dashboard/projects/${project.id}?tab=payments` : "/dashboard/payments"} className="mb-6 inline-flex items-center gap-2 text-sm text-mist hover:text-white print:hidden">
        <ArrowLeft size={16} aria-hidden="true" /> {isAdmin ? project.name : "Payments"}
      </Link>

      {fresh && isAdmin && (
        <p className="mb-6 flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-sm text-emerald-200 print:hidden">
          <CheckCircle2 size={18} aria-hidden="true" /> Payment saved and invoice {inv.invoiceNo} created. Send it to {inv.clientName} below.
        </p>
      )}

      <div className={`grid gap-6 ${isAdmin ? "lg:grid-cols-[1fr_380px]" : ""}`}>
        <article className="card p-6 sm:p-10 print:border-0 print:bg-white print:p-0 print:text-black">
          <header className="flex flex-wrap items-start justify-between gap-6 border-b border-white/10 pb-6 print:border-black/20">
            <div>
              <Logo size={36} />
              <p className="mt-3 text-sm text-mist print:text-black/70">{site.email} · {site.phone}</p>
            </div>
            <div className="text-right">
              <p className="font-display text-2xl font-bold">INVOICE</p>
              <p className="font-mono text-sm">{inv.invoiceNo}</p>
              <p className="mt-1 text-sm text-mist print:text-black/70">{longDay(dayOf(payment.paidOn))}</p>
              <span className="mt-2 inline-block rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-0.5 text-xs font-bold tracking-widest text-emerald-200 print:text-emerald-700">PAID</span>
            </div>
          </header>

          <section className="grid gap-6 py-6 sm:grid-cols-2">
            <div>
              <p className="text-xs tracking-widest text-mist uppercase print:text-black/60">Billed to</p>
              <p className="mt-1 font-semibold">{c?.company || c?.name || project.clientName}</p>
              {c?.company && <p className="text-sm">{c.name}</p>}
              {c?.address && <p className="text-sm whitespace-pre-wrap text-mist print:text-black/70">{c.address}</p>}
              {c?.phone && <p className="text-sm text-mist print:text-black/70">{c.phone}</p>}
              {c && !isPlaceholderEmail(c.email) && <p className="text-sm text-mist print:text-black/70">{c.email}</p>}
            </div>
            <div className="sm:text-right">
              <p className="text-xs tracking-widest text-mist uppercase print:text-black/60">Project</p>
              <p className="mt-1 font-semibold">{project.name}</p>
              {priced && <p className="text-sm text-mist print:text-black/70">{fmtMoney(project.hourlyRate, project.currency)} / hour</p>}
            </div>
          </section>

          {inv.days.length > 0 && (
            <section className="mb-6">
              <p className="mb-2 text-sm font-semibold">Work covered: {longDay(payment.coversFrom!)} – {longDay(payment.coversTo!)}</p>
              <table className="w-full text-left text-sm">
                <thead className="border-b border-white/10 text-xs tracking-wide text-mist uppercase print:border-black/20 print:text-black/60">
                  <tr>
                    <th className="py-2 font-medium">Date</th>
                    <th className="py-2 text-right font-medium">Hours</th>
                    {priced && <th className="py-2 text-right font-medium">Amount</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 tabular-nums print:divide-black/10">
                  {inv.days.map((d) => (
                    <tr key={d.day}>
                      <td className="py-2">{shortDay(d.day)}</td>
                      <td className="py-2 text-right">{fmtDuration(d.ms)}</td>
                      {priced && <td className="py-2 text-right">{fmtMoney(d.amount, cur)}</td>}
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="py-2">Total</td>
                    <td className="py-2 text-right">{fmtDuration(inv.coveredMs)}</td>
                    {priced && <td className="py-2 text-right">{fmtMoney(inv.coveredAmount, cur)}</td>}
                  </tr>
                </tbody>
              </table>
            </section>
          )}

          <section className="rounded-2xl border border-gold-500/30 bg-gold-500/[0.06] p-5 print:border-black/20 print:bg-transparent">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-sm text-mist print:text-black/70">Amount received</p>
                <p className="font-display text-3xl font-bold">{fmtMoney(payment.amount, cur)}</p>
              </div>
              <p className="text-sm text-mist print:text-black/70">
                {PAYMENT_METHOD_LABEL[payment.method] ?? payment.method}
                {payment.reference ? ` · Ref ${payment.reference}` : ""}
              </p>
            </div>
            {payment.note && <p className="mt-3 text-sm">{payment.note}</p>}
          </section>

          {priced && (
            <section className="mt-6 grid gap-1 text-sm sm:ml-auto sm:max-w-xs">
              <p className="mb-1 text-xs tracking-widest text-mist uppercase print:text-black/60">Project account</p>
              <div className="flex justify-between"><span className="text-mist print:text-black/70">Work done so far</span><span className="tabular-nums">{fmtMoney(inv.workAmount, project.currency)}</span></div>
              <div className="flex justify-between"><span className="text-mist print:text-black/70">Paid so far</span><span className="tabular-nums">{fmtMoney(inv.paidTotal, project.currency)}</span></div>
              <div className="flex justify-between border-t border-white/10 pt-1 font-semibold print:border-black/20">
                <span>{inv.balance > 0 ? "Balance due" : inv.balance < 0 ? "Advance" : "Balance"}</span>
                <span className="tabular-nums">{fmtMoney(Math.abs(inv.balance), project.currency)}</span>
              </div>
            </section>
          )}
          <p className="mt-10 text-center text-sm text-mist print:text-black/60">Thank you for your business — {site.name}</p>
        </article>

        <aside className="space-y-4 print:hidden">
          <PrintButton label="Print / Save as PDF" />
          {isAdmin && (
            <div className="card p-5">
              <h2 className="font-display mb-3 font-semibold">Send on WhatsApp</h2>
              {!inv.phone && (
                <p className="mb-3 rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-200">
                  {inv.clientName} has no WhatsApp number. <Link href={`/dashboard/users/${project.clientId}`} className="underline">Add it</Link>, or copy the text.
                </p>
              )}
              <BillPanel text={inv.text} waUrl={inv.waUrl} send={whatsAppConfigured() && inv.phone ? sendInvoice.bind(null, payment.id) : undefined} />
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
