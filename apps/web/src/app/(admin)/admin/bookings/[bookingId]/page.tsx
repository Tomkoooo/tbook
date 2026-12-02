import { getBookingDetailForOrg, liveFieldSchemaForEvent } from "@tbook/services";
import type { AttendeeFieldDef } from "@tbook/schemas";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DescriptionList } from "@/components/description-list";
import { Banknote, DoorOpen, Receipt, Users } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { KpiGrid, KpiTile } from "@/components/kpi-tile";
import { PageTitle } from "@/components/page-title";
import { SectionCard } from "@/components/section-card";
import { BOOKING_STATUS_TONES, INVOICE_STATUS_TONES, VOUCHER_STATUS_TONES, toneFor } from "@/lib/status-tones";
import { formatDateTime, formatMoney, requireAdminPage } from "@/lib/admin-page";
import { eventPath } from "@/lib/event-routes";
import { BookingActions } from "./booking-actions";
import { ReceiptPanel } from "./receipt-panel";
import { AttachInvoicePanel, EditBookingPanel, MarkPaidPanel } from "./manage-panels";
import { GuestAnswers } from "@/components/guest-answers";
import { GuestControls } from "./guest-controls";
import { GuestTicketButton } from "./guest-ticket-button";
import { eventEmails } from "@tbook/modules";

export const dynamic = "force-dynamic";

const CHANGE_LABELS: Record<string, string> = {
  edited: "Edited",
  attendee_cancelled: "Guest cancelled",
  booking_cancelled: "Registration cancelled",
};

function changeAuthor(by: string): string {
  if (by === "guest") return "Guest";
  if (by.startsWith("admin")) return "Organizer";
  if (by.startsWith("import")) return "Import";
  if (by.startsWith("waitlist")) return "Waitlist";
  return "System";
}

/** Renders one quote line; the quote's own `lines` array is the authoritative breakdown. */
interface QuoteLine {
  key?: string;
  label?: string;
  amountHuf?: number;
}

export default async function BookingDetailPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { organizationId, permissions } = await requireAdminPage("booking:read");
  const { bookingId } = await params;

  const { booking, vouchers } = await getBookingDetailForOrg(organizationId, bookingId);
  const currency = booking.currency ?? "HUF";
  const canManage = permissions.has("booking:manage");
  const isTeamBooking = (booking.teamMemberFieldSchema?.length ?? 0) > 0;
  const awaitingPayment = booking.status === "pending" || booking.status === "checkout_started";
  const walkIn = booking.delivery === "receipt";
  const quoteLines = ((booking.quote?.lines ?? []) as QuoteLine[]).filter((line) => line.amountHuf != null);
  const eventId = String(booking.eventId);
  const ownEmailOf = (attendeeIndex: number) =>
    eventEmails.attendeeOwnEmail({ booking, fields: (booking.attendees?.[attendeeIndex]?.fields ?? {}) as Record<string, string> });
  const VIA_LABELS: Record<string, string> = { booking: "booking e-mail", event_email: "own voucher", admin: "sent by organizer" };
  const canSendTickets = permissions.has("voucher:manage") && !walkIn;

  return (
    <>
      <PageTitle
        breadcrumbs={[
          { label: "Events", href: "/admin/events" },
          { label: booking.eventName, href: eventPath(eventId) },
          { label: "Bookings", href: eventPath(eventId, "bookings") },
        ]}
        title={booking.customer?.name ?? "Booking"}
        description={`${booking.eventName} · booked ${formatDateTime(booking.createdAt)}`}
        status={
          <>
            <Badge variant={toneFor(BOOKING_STATUS_TONES, booking.status)}>{booking.status}</Badge>
            <Badge variant={toneFor(INVOICE_STATUS_TONES, booking.invoiceStatus)}>invoice: {booking.invoiceStatus}</Badge>
            {booking.isTest ? <Badge variant="warning">TESZT</Badge> : null}
          </>
        }
      />

      <KpiGrid cols={4}>
        <KpiTile
          label="Total"
          value={formatMoney(booking.totalHuf, currency)}
          hint={booking.paidAt ? `paid ${formatDateTime(booking.paidAt)}` : awaitingPayment ? "awaiting payment" : undefined}
          tone={toneFor(BOOKING_STATUS_TONES, booking.status)}
          icon={<Banknote />}
        />
        <KpiTile label="Guests" value={booking.guests} icon={<Users />} />
        <KpiTile
          label="Payment"
          value={booking.offlinePayment ? (booking.paymentMethod ?? "transfer") : (booking.paymentMethod ?? "stripe")}
          icon={<Receipt />}
        />
        {walkIn ? null : (
          <KpiTile
            label="Entries"
            value={vouchers.length}
            hint={`${vouchers.filter((voucher) => voucher.status === "checked_in").length} checked in`}
            tone="info"
            icon={<DoorOpen />}
          />
        )}
      </KpiGrid>

      <BookingActions
        bookingId={bookingId}
        status={booking.status}
        customerEmail={walkIn ? "" : (booking.customer?.email ?? "")}
        voucherCount={walkIn ? 0 : vouchers.length}
        canManageBooking={permissions.has("booking:manage")}
        canManageVouchers={permissions.has("voucher:manage")}
      />

      {walkIn ? (
        <ReceiptPanel
          bookingId={bookingId}
          status={booking.receipt?.status ?? "none"}
          number={booking.receipt?.number ?? null}
          error={booking.receipt?.error ?? null}
          hasPdf={Boolean(booking.receipt?.pdfFileName)}
        />
      ) : null}

      {canManage && awaitingPayment ? <MarkPaidPanel bookingId={bookingId} /> : null}

      {canManage && !walkIn ? (
        <EditBookingPanel
          bookingId={bookingId}
          guests={booking.guests}
          customer={{
            name: booking.customer?.name ?? "",
            email: booking.customer?.email ?? "",
            phone: booking.customer?.phone ?? "",
          }}
          adminNote={booking.adminNote ?? ""}
          attendees={JSON.parse(JSON.stringify(booking.attendees ?? []))}
          attendeeFields={JSON.parse(JSON.stringify(await liveFieldSchemaForEvent(String(booking.eventId), (booking.attendeeFieldSchema ?? []) as AttendeeFieldDef[])))}
          teamMemberFields={JSON.parse(JSON.stringify(booking.teamMemberFieldSchema ?? []))}
        />
      ) : null}

      {canManage ? (
        <AttachInvoicePanel
          bookingId={bookingId}
          invoiceNumber={booking.invoiceNumber ?? booking.invoiceId ?? null}
          invoiceSource={booking.invoiceSource ?? "szamlazz"}
        />
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Customer">
          <DescriptionList
            items={[
              { label: "Name", value: booking.customer?.name ?? "—" },
              ...(walkIn ? [{ label: "Contact", value: <span className="text-muted-foreground">Walk-in — no contact details taken</span> }] : []),
              {
                label: "Email",
                value: walkIn ? "—" : booking.customer?.email ? (
                  <a className="text-primary hover:underline" href={`mailto:${booking.customer.email}`}>{booking.customer.email}</a>
                ) : (
                  "—"
                ),
              },
              {
                label: "Phone",
                value: walkIn ? "—" : booking.customer?.phone ? <a className="text-primary hover:underline" href={`tel:${booking.customer.phone}`}>{booking.customer.phone}</a> : "—",
              },
              {
                label: "Note",
                value: booking.customer?.note ? (
                  <span className="whitespace-pre-wrap">{booking.customer.note}</span>
                ) : (
                  "—"
                ),
              },
            ]}
          />
        </SectionCard>

        <SectionCard title="Booking">
          <DescriptionList
            items={[
              { label: "Event", value: booking.eventName },
              { label: "Group", value: booking.groupName || "—" },
              { label: "Guests", value: booking.guests },
              { label: "Accommodation", value: booking.hotelName || "—" },
              { label: "Nights", value: booking.nights || "—" },
              { label: "Paid at", value: formatDateTime(booking.paidAt) },
              {
                label: "Payment",
                value: booking.offlinePayment
                  ? `${booking.paymentMethod ?? "transfer"}${booking.offlinePayment.reference ? ` · ${booking.offlinePayment.reference}` : ""}`
                  : (booking.paymentMethod ?? "stripe"),
              },
              {
                label: "Created by",
                value:
                  booking.source === "pos" ? (
                    <Badge variant="info">{walkIn ? "point of sale · walk-in" : "point of sale"}</Badge>
                  ) : booking.source === "admin" ? (
                    <Badge variant="info">admin console</Badge>
                  ) : (
                    <Badge variant="neutral">storefront</Badge>
                  ),
              },
              { label: "Expires at", value: formatDateTime(booking.expiresAt) },
              { label: "Booking id", value: <code className="text-muted-foreground font-mono text-xs">{bookingId}</code> },
              ...(booking.adminNote
                ? [{ label: "Admin note", value: <span className="whitespace-pre-wrap">{booking.adminNote}</span> }]
                : []),
              ...(booking.offlinePayment?.note
                ? [{ label: "Payment note", value: booking.offlinePayment.note }]
                : []),
            ]}
          />
        </SectionCard>
      </div>

      <SectionCard title="Price breakdown">
        {quoteLines.length === 0 ? (
          <DescriptionList items={[{ label: "Total", value: formatMoney(booking.totalHuf, currency) }]} />
        ) : (
          <DescriptionList
            items={[
              ...quoteLines.map((line) => ({
                label: line.label ?? line.key ?? "—",
                value: formatMoney(line.amountHuf ?? 0, currency),
              })),
              { label: <strong>Total</strong>, value: <strong>{formatMoney(booking.totalHuf, currency)}</strong> },
            ]}
          />
        )}
      </SectionCard>

      {booking.billing ? (
        <SectionCard title="Billing details">
          <DescriptionList
            items={[
              { label: "Type", value: booking.billing.billingType },
              { label: "Name", value: booking.billing.name },
              {
                label: "Address",
                value: `${booking.billing.zip} ${booking.billing.city}, ${booking.billing.street} (${booking.billing.countryCode})`,
              },
              { label: "Tax number", value: booking.billing.taxNumber || "—" },
              { label: "Invoice id", value: booking.invoiceId || "—" },
              ...(booking.invoiceError ? [{ label: "Invoice error", value: booking.invoiceError }] : []),
            ]}
          />
        </SectionCard>
      ) : null}

      <SectionCard flush title={isTeamBooking ? `Teams (${booking.attendees?.length ?? 0})` : `Attendees (${booking.attendees?.length ?? 0})`}>
        {!booking.attendees || booking.attendees.length === 0 ? (
          <EmptyState title="No attendee details captured" hint="This event doesn't collect per-attendee fields." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>{isTeamBooking ? "Roster" : "Details"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {booking.attendees.map((attendee, index) => {
                const own = Object.keys(attendee?.fields ?? {}).length > 0;
                // A team entry keeps its players under `members`, and the
                // entry's own fields are usually empty — rendering only
                // those showed a bare "—" for every pair in the real data.
                const members = attendee?.members ?? [];
                return (
                  <TableRow key={index}>
                    <TableCell>
                      {index + 1}
                      {attendee?.registrationNumber ? <div className="font-mono text-xs text-muted-foreground">{attendee.registrationNumber}</div> : null}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {own ? <GuestAnswers fields={attendee?.fields} schema={booking.attendeeFieldSchema ?? []} /> : null}
                      {!canManage && (attendee?.tags?.length ?? 0) > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {attendee!.tags!.map((tag) => (
                            <Badge key={tag} variant="note">
                              {tag}
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                      {members.length > 0 ? (
                        <ol className={`grid list-decimal gap-3 pl-5 ${own ? "mt-3" : ""}`}>
                          {members.map((member, memberIndex) => (
                            <li key={memberIndex}>
                              <GuestAnswers fields={member?.fields} schema={booking.teamMemberFieldSchema ?? []} />
                            </li>
                          ))}
                        </ol>
                      ) : null}
                      {!own && members.length === 0 ? "—" : null}
                      {canManage && !walkIn && (booking.status === "paid" || booking.status === "confirmed") ? (
                        <GuestControls bookingId={bookingId} attendeeIndex={index} tags={[...(attendee?.tags ?? [])]} canCancel />
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </SectionCard>

      {(booking.cancelledAttendees?.length ?? 0) > 0 ? (
        <SectionCard flush title={`Cancelled guests (${booking.cancelledAttendees.length})`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Guest</TableHead>
                <TableHead>Cancelled</TableHead>
                <TableHead>By</TableHead>
                <TableHead>Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {booking.cancelledAttendees.map((entry, index) => (
                <TableRow key={index}>
                  <TableCell className="whitespace-normal">
                    <GuestAnswers fields={entry.attendee?.fields} schema={booking.attendeeFieldSchema ?? []} />
                    {entry.attendee?.registrationNumber ? <div className="font-mono text-xs text-muted-foreground">{entry.attendee.registrationNumber}</div> : null}
                  </TableCell>
                  <TableCell>{formatDateTime(entry.cancelledAt)}</TableCell>
                  <TableCell>{changeAuthor(entry.cancelledBy)}</TableCell>
                  <TableCell className="whitespace-normal">{entry.reason || "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      ) : null}

      {(booking.changeLog?.length ?? 0) > 0 ? (
        <SectionCard flush title="Change history">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>By</TableHead>
                <TableHead>What</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...booking.changeLog].reverse().map((change, index) => (
                <TableRow key={index}>
                  <TableCell>{formatDateTime(change.at)}</TableCell>
                  <TableCell>{changeAuthor(change.by)}</TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="font-medium">{CHANGE_LABELS[change.action] ?? change.action}</span>
                    {change.registrationNumber ? <span className="ml-1 font-mono text-xs text-muted-foreground">{change.registrationNumber}</span> : null}
                    {change.changes.length > 0 ? (
                      <ul className="mt-1 text-sm text-muted-foreground">
                        {change.changes.map((c, i) => (
                          <li key={i}>
                            {c.field}: {c.before || "—"} → {c.after || "—"}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      ) : null}

      {permissions.has("voucher:read") ? (
        <SectionCard flush title={`Entries (${vouchers.length})`}>
          {vouchers.length === 0 ? (
            <EmptyState
              title="No entries issued"
              hint="Entries are issued automatically once the booking is paid."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Attendee</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Checked in</TableHead>
                  <TableHead>Own e-mail</TableHead>
                  <TableHead>Ticket sent to</TableHead>
                  {canSendTickets ? <TableHead /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {vouchers.map((voucher) => (
                  <TableRow key={String(voucher._id)}>
                    <TableCell>{voucher.attendeeIndex + 1}</TableCell>
                    <TableCell>{voucher.displayName}</TableCell>
                    <TableCell>
                      <Badge variant={toneFor(VOUCHER_STATUS_TONES, voucher.status)}>{voucher.status}</Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{formatDateTime(voucher.checkedInAt)}</TableCell>
                    <TableCell className="text-muted-foreground">{voucher.attendeeIndex >= 0 ? ownEmailOf(voucher.attendeeIndex) || "— (none)" : "—"}</TableCell>
                    <TableCell className="text-muted-foreground align-top text-xs whitespace-normal">
                      {(voucher.deliveries ?? []).length > 0 ? (
                        <ul className="grid gap-0.5">
                          {voucher.deliveries.map((delivery, index) => (
                            <li key={index}>
                              {formatDateTime(delivery.at)} → {delivery.to} ({VIA_LABELS[delivery.via] ?? delivery.via})
                            </li>
                          ))}
                        </ul>
                      ) : voucher.emailedAt ? (
                        `${formatDateTime(voucher.emailedAt)} → ${voucher.lastSentToEmail ?? ""}`
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    {canSendTickets ? (
                      <TableCell className="text-right align-top">
                        {voucher.status !== "void" && voucher.attendeeIndex >= 0 ? (
                          <GuestTicketButton bookingId={String(booking._id)} attendeeIndex={voucher.attendeeIndex} ownEmail={ownEmailOf(voucher.attendeeIndex)} />
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>
      ) : null}

      {booking.tdartsSync && booking.tdartsSync.length > 0 ? (
        <SectionCard flush title="tDarts sync">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Participant</TableHead>
                <TableHead>Tournament</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Synced</TableHead>
                <TableHead>Error</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {booking.tdartsSync.map((entry, index) => (
                <TableRow key={index}>
                  <TableCell>{entry.participantKey}</TableCell>
                  <TableCell>{entry.tournamentCode}</TableCell>
                  <TableCell>
                    <Badge variant={entry.status === "synced" ? "success" : entry.status === "failed" ? "danger" : "warning"}>
                      {entry.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{formatDateTime(entry.syncedAt)}</TableCell>
                  <TableCell className="text-muted-foreground whitespace-normal">{entry.error ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      ) : null}
    </>
  );
}
