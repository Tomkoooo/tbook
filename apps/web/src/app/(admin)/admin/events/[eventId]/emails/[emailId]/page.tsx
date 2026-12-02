import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ActionError } from "@tbook/actions";
import { eventGroupRepository } from "@tbook/db";
import { EVENT_EMAILS, eventEmails, systemEmailDefault } from "@tbook/modules";
import type { AttendeeFieldDef } from "@tbook/schemas";
import { extensions, listDataListsForOrg, resolveConditionChoices, resolveModules, resolveTicketAttendeeFieldSchema } from "@tbook/services";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/empty-state";
import { PageTitle } from "@/components/page-title";
import { SectionCard } from "@/components/section-card";
import { formatDateTime, requireAdminPage } from "@/lib/admin-page";
import { eventPath, eventPathWith } from "@/lib/event-routes";
import { requireEvent, requireEventModule } from "@/lib/require-module";
import { EmailForm, SendPanel } from "../email-controls";

export const dynamic = "force-dynamic";

const MODE_LABELS: Record<string, string> = { auto: "automatic", manual: "manual send", test: "test" };

export default async function EmailPage({ params, searchParams }: { params: Promise<{ eventId: string; emailId: string }>; searchParams: Promise<{ status?: string; trigger?: string }> }) {
  const { eventId, emailId } = await params;
  const { status, trigger: triggerParam } = await searchParams;
  const { organizationId } = await requireAdminPage("email:send");
  const event = await requireEvent(organizationId, eventId);
  const off = await requireEventModule(organizationId, event, EVENT_EMAILS, "Emails");
  if (off) return off;
  const isNew = emailId === "new";

  const email = isNew
    ? null
    : await eventEmails.getEventEmailForOrg(organizationId, emailId).catch((error) => {
        if (error instanceof ActionError) return null;
        throw error;
      });
  if (!isNew && (!email || String(email.eventId) !== eventId)) notFound();

  const modules = await resolveModules({ organizationId, event });

  // A system email (waitlist, bus seat freed, cancellation): one per event; a new one starts from the text sent today.
  const trigger = email?.trigger ?? (eventEmails.isSystemEmailTrigger(triggerParam) ? triggerParam : "manual");
  const systemInfo = eventEmails.isSystemEmailTrigger(trigger) ? eventEmails.systemEmailInfo(trigger) : null;
  if (isNew && systemInfo) {
    const existing = (await eventEmails.listEventEmails(eventId)).find((e) => e.trigger === trigger);
    if (existing) redirect(eventPath(eventId, "emails", String(existing._id)));
  }
  const fallback = isNew && systemInfo ? systemEmailDefault(systemInfo.trigger, modules) : null;
  const group = event.groupId ? await eventGroupRepository.findById(String(event.groupId)) : null;
  const schema = resolveTicketAttendeeFieldSchema({
    registrationUnit: event.registrationUnit,
    groupSchema: group?.defaultAttendeeFieldSchema as AttendeeFieldDef[] | undefined,
    eventSchema: event.attendeeFieldSchema as AttendeeFieldDef[],
    mode: event.attendeeFieldSchemaMode,
  });
  // Condition values to pick from: a bus question lists every bus (one pick covers all its stops), not just the bookable ones.
  const conditionChoices = await resolveConditionChoices(schema, { event, organizationId, groupId: event.groupId ? String(event.groupId) : null, modules });
  const lists = await listDataListsForOrg(organizationId);
  const moduleGroups = extensions
    .attendeePlaceholderProviders()
    .filter((provider) => modules.isOn(provider.moduleKey))
    .map((provider) => ({ label: provider.moduleKey, items: provider.placeholders }));
  const system = systemInfo
    ? {
        label: systemInfo.label,
        when: systemInfo.when,
        placeholders: eventEmails.systemEmailPlaceholders(systemInfo.trigger),
        answers: systemInfo.answers,
        // Module values ({{bus.*}}) need a registration; a waitlist contact has none yet.
        moduleValues: systemInfo.recipient === "attendee",
      }
    : null;

  const log = email ? await eventEmails.listEmailDeliveries(organizationId, emailId, { status: status === "failed" ? "failed" : undefined, limit: 200 }) : null;

  return (
    <>
      <PageTitle
        title={email ? email.name : systemInfo ? `Customise: ${systemInfo.label}` : "New email"}
        description={event.name}
        back={{ href: eventPath(eventId, "emails"), label: "Emails" }}
        actions={!modules.isOn(EVENT_EMAILS) ? <Badge variant="warning">module off for this event</Badge> : null}
      />
      <EmailForm
        eventId={eventId}
        emailId={email ? emailId : null}
        initial={{
          name: email?.name ?? (systemInfo ? systemInfo.label : ""),
          subject: email?.subject ?? fallback?.subject ?? "",
          body: email?.body ?? fallback?.body ?? "",
          trigger,
          audience: email?.audience ?? "registered",
          listId: email?.listId ? String(email.listId) : "",
          listMatchFieldKey: email?.listMatchFieldKey ?? "",
          conditions: (email?.conditions?.rules ?? []).map((rule) => ({ fieldKey: rule.fieldKey, op: rule.op, value: rule.value ?? "" })),
          conditionLogic: email?.conditions?.logic ?? "and",
          attachTicket: email?.attachTicket ?? false,
          ticketPerGuest: email?.ticketPerGuest ?? false,
          active: email?.active ?? true,
          sortOrder: email?.sortOrder ?? 0,
        }}
        fields={schema.map((field) => ({ key: field.key, label: field.label, choices: conditionChoices[field.key] ?? [] }))}
        lists={lists.map((list) => ({ id: String(list._id), name: list.name, hasEmail: Boolean(list.emailColumn), columns: list.columns.map((c) => ({ key: c.key, label: c.label })) }))}
        placeholders={{
          attendee: eventEmails.ATTENDEE_PLACEHOLDERS,
          list: eventEmails.LIST_PLACEHOLDERS,
          fields: eventEmails.fieldPlaceholders(schema),
          modules: moduleGroups,
        }}
        system={system}
      />

      {email ? (
        <>
          <SendPanel emailId={emailId} manual={email.trigger === "manual"} system={Boolean(systemInfo)} conditional={Boolean(email.conditions?.rules?.length)} />
          <SectionCard
            flush
            title="Delivery log"
            description={log ? `${log.sent} sent · ${log.failed} failed. Each address gets an email once; failed ones are retried by the next Send.` : undefined}
            actions={
              <Button asChild variant="outline" size="sm">
                <Link href={status === "failed" ? eventPath(eventId, "emails", emailId) : eventPathWith(eventId, "emails", { status: "failed" }, emailId)}>{status === "failed" ? "Show all" : "Failed only"}</Link>
              </Button>
            }
          >
            {!log || log.rows.length === 0 ? (
              <EmptyState title={status === "failed" ? "No failed deliveries" : "Nothing sent yet"} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Recipient</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>How</TableHead>
                    <TableHead className="text-right">Attempts</TableHead>
                    <TableHead>Time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {log.rows.map((row, index) => (
                    <TableRow key={`${row.to}-${index}`}>
                      <TableCell>
                        {row.name || row.to}
                        {row.name ? <div className="text-muted-foreground text-xs">{row.to}</div> : null}
                      </TableCell>
                      <TableCell>
                        {row.status === "sent" ? <Badge variant="success">sent</Badge> : <Badge variant="danger">failed</Badge>}
                        {row.error ? <div className="text-destructive max-w-md text-xs break-words">{row.error}</div> : null}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{MODE_LABELS[row.mode] ?? row.mode}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.attempts}</TableCell>
                      <TableCell className="text-muted-foreground">{formatDateTime(row.sentAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SectionCard>
        </>
      ) : null}
    </>
  );
}
