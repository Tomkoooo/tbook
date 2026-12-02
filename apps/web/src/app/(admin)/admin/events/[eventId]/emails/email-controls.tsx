"use client";

import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Send, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EmailEditor, type PlaceholderGroup } from "@/components/email-editor";
import { CheckboxField, FormField, NativeSelect, ResultNotice } from "@/components/form-bits";
import { Notice } from "@/components/notice";
import { eventPath } from "@/lib/event-routes";
import { SectionCard } from "@/components/section-card";
import {
  countRecipientsAction,
  deleteEventEmailAction,
  emailProgressAction,
  saveEventEmailAction,
  sendTestEmailAction,
  startEmailSendAction,
  stopEmailSendAction,
  type EmailActionResult,
  type SendProgress,
} from "@/app/(admin)/admin/email-actions";

type Placeholder = { key: string; label: string; sample: string };

interface ConditionRow {
  fieldKey: string;
  op: string;
  value: string;
}

const CONDITION_OPS = [
  { value: "equals", label: "is" },
  { value: "not_equals", label: "is not" },
  { value: "in", label: "is one of" },
  { value: "not_in", label: "is none of" },
  { value: "contains", label: "contains" },
  { value: "is_empty", label: "is empty (not answered)" },
  { value: "is_not_empty", label: "is answered (any value)" },
];

/** A question conditions can test; `choices` are the values to pick from (one bus option covers all its stops). */
export interface ConditionField {
  key: string;
  label: string;
  choices: Array<{ label: string; values: string[]; indent?: boolean }>;
}

/** The values of an "is one of" / "is none of" condition: comma-separated, compared case-insensitively. */
function splitValues(raw: string): string[] {
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

/** Conditions that need no value. */
const VALUELESS_OPS = new Set(["is_empty", "is_not_empty"]);

export interface EmailFormValues {
  name: string;
  subject: string;
  body: string;
  /** "on_registration", "manual", or a system trigger (waitlist_joined, bus_seat_freed, …). */
  trigger: string;
  audience: "registered" | "list_all" | "list_unregistered";
  listId: string;
  listMatchFieldKey: string;
  conditions: ConditionRow[];
  conditionLogic: "and" | "or";
  attachTicket: boolean;
  ticketPerGuest: boolean;
  active: boolean;
  sortOrder: number;
}

export function EmailForm({
  eventId,
  emailId,
  initial,
  fields,
  lists,
  placeholders,
  system = null,
}: {
  eventId: string;
  emailId: string | null;
  initial: EmailFormValues;
  /** Set for a system email: fixed trigger, no audience/conditions, its own placeholders. */
  system?: { label: string; when: string; placeholders: Placeholder[]; answers: boolean; moduleValues: boolean } | null;
  fields: ConditionField[];
  lists: Array<{ id: string; name: string; hasEmail: boolean; columns: Array<{ key: string; label: string }> }>;
  placeholders: { attendee: Placeholder[]; list: Placeholder[]; fields: Placeholder[]; modules: Array<{ label: string; items: Placeholder[] }> };
}) {
  const router = useRouter();
  const [trigger, setTrigger] = useState(initial.trigger);
  const [audience, setAudience] = useState(initial.audience);
  const [listId, setListId] = useState(initial.listId);
  const [conditions, setConditions] = useState<ConditionRow[]>(initial.conditions);
  const [logic, setLogic] = useState(initial.conditionLogic);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, startDelete] = useTransition();

  const effectiveAudience = trigger === "manual" ? audience : "registered";
  const list = lists.find((l) => l.id === listId) ?? null;

  const groups: PlaceholderGroup[] = useMemo(() => {
    if (system) {
      return [
        { label: "This email", items: system.placeholders },
        ...(system.answers ? [{ label: "Registration answers", items: placeholders.fields }] : []),
        ...(system.moduleValues ? placeholders.modules.map((group) => ({ label: group.label === "bus-transport" ? "Bus" : group.label, items: group.items })) : []),
      ];
    }
    if (effectiveAudience !== "registered") {
      return [
        { label: "General", items: placeholders.list },
        { label: "List columns", items: (list?.columns ?? []).map((c) => ({ key: `list.${c.key}`, label: `List: ${c.label}`, sample: c.label })) },
      ];
    }
    return [
      { label: "Guest and event", items: placeholders.attendee },
      { label: "Registration answers", items: placeholders.fields },
      ...placeholders.modules.map((group) => ({ label: group.label === "bus-transport" ? "Bus" : group.label, items: group.items })),
    ];
  }, [effectiveAudience, list, placeholders, system]);

  const [state, action, pending] = useActionState(async (_prev: EmailActionResult | null, formData: FormData) => {
    const result = await saveEventEmailAction(eventId, emailId, formData);
    if (result.ok && !emailId && result.id) router.replace(eventPath(eventId, "emails", result.id));
    return result;
  }, null);

  const serializedConditions =
    !system && effectiveAudience === "registered" && conditions.some((c) => c.fieldKey)
      ? JSON.stringify({ logic, rules: conditions.filter((c) => c.fieldKey).map((c, index) => ({ id: `c${index + 1}`, fieldKey: c.fieldKey, op: c.op, value: c.value.trim(), message: "" })) })
      : "";

  return (
    <form action={action} className="grid gap-6">
      <input type="hidden" name="conditions" value={serializedConditions} />
      <SectionCard title="Settings">
        <div className="grid gap-5">
          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            <FormField label="Name" htmlFor="email-name" hint="For you — guests don’t see it.">
              <Input id="email-name" name="name" defaultValue={initial.name} required placeholder="Regisztráció megnyitása" />
            </FormField>
            <FormField label="Order" htmlFor="email-order">
              <Input id="email-order" name="sortOrder" type="number" defaultValue={initial.sortOrder} />
            </FormField>
          </div>
          {system ? (
            <>
              <input type="hidden" name="trigger" value={trigger} />
              <input type="hidden" name="audience" value="registered" />
              <Notice tone="info">
                <strong>System email — {system.label}.</strong> {system.when} Switch it off to send nothing for this event; delete it to go back to the built-in text.
              </Notice>
            </>
          ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="When" htmlFor="email-trigger">
              <NativeSelect id="email-trigger" name="trigger" value={trigger} onChange={(e) => setTrigger(e.target.value as EmailFormValues["trigger"])}>
                <option value="on_registration">Automatically, to each guest when they register</option>
                <option value="manual">When I press Send</option>
              </NativeSelect>
            </FormField>
            {trigger === "manual" ? (
              <FormField label="To" htmlFor="email-audience">
                <NativeSelect id="email-audience" name="audience" value={audience} onChange={(e) => setAudience(e.target.value as EmailFormValues["audience"])}>
                  <option value="registered">Registered guests</option>
                  <option value="list_all">Everyone on a data list</option>
                  <option value="list_unregistered">People on a data list who haven’t registered yet</option>
                </NativeSelect>
              </FormField>
            ) : (
              <input type="hidden" name="audience" value="registered" />
            )}
          </div>
          )}

          {system ? null : effectiveAudience !== "registered" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Data list" htmlFor="email-list" hint={list && !list.hasEmail ? "This list has no email column — re-import it and pick one." : undefined}>
                <NativeSelect id="email-list" name="listId" value={listId} onChange={(e) => setListId(e.target.value)}>
                  <option value="">Choose a list…</option>
                  {lists.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.hasEmail ? "" : " (no email column)"}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              {effectiveAudience === "list_unregistered" ? (
                <FormField label="Registration question holding the list key" htmlFor="email-match" hint="E.g. the employee ID question — matched the way the list compares keys.">
                  <NativeSelect id="email-match" name="listMatchFieldKey" defaultValue={initial.listMatchFieldKey}>
                    <option value="">Choose a question…</option>
                    {fields.map((field) => (
                      <option key={field.key} value={field.key}>
                        {field.label}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
              ) : null}
            </div>
          ) : (
            <ConditionEditor fields={fields} rows={conditions} onChange={setConditions} logic={logic} onLogicChange={setLogic} />
          )}

          <div className="flex flex-wrap gap-6">
            <CheckboxField
              name="active"
              label={system ? "On — send this instead of the built-in text (off: nothing is sent)" : trigger === "on_registration" ? "On — send on each registration" : "On"}
              defaultChecked={initial.active}
            />
            {!system && effectiveAudience === "registered" ? <CheckboxField name="attachTicket" label="Attach the guest’s ticket PDF" defaultChecked={initial.attachTicket} /> : null}
            {!system && trigger === "manual" && effectiveAudience === "registered" ? (
              <CheckboxField
                name="ticketPerGuest"
                label="Voucher to every guest: only to each guest’s own e-mail address, with their own ticket; skip guests whose ticket already reached that address"
                defaultChecked={initial.ticketPerGuest}
              />
            ) : null}
          </div>
          {trigger === "on_registration" ? (
            <Notice tone="info">While an automatic email is on, it replaces tBook’s default booking confirmation for this event. Each guest of a group registration gets their own copy.</Notice>
          ) : null}
        </div>
      </SectionCard>

      <SectionCard title="Message" description="Use the informal tone the event uses. {{siteUrl}} links the event website (set it in the event's Modules section).">
        <EmailEditor
          initialSubject={initial.subject}
          initialBody={initial.body}
          placeholderGroups={groups}
          previewNote={system ? "Placeholders this email doesn't list stay empty." : effectiveAudience === "registered" ? "{{qrCode}} becomes the guest’s own QR code image (the same one as on the ticket)." : "List emails have no QR code or ticket."}
        />
      </SectionCard>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          Save
        </Button>
        {emailId ? (
          <Button type="button" variant="ghost" onClick={() => setDeleteOpen(true)}>
            <Trash2 /> Delete
          </Button>
        ) : null}
        <div className="min-w-64 flex-1">
          <ResultNotice result={state} />
        </div>
      </div>

      {emailId ? (
        <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete this email?</DialogTitle>
              <DialogDescription>{system ? "The built-in text goes out again. Its delivery log is deleted too." : "Its delivery log is deleted too."}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={deleting}
                onClick={() =>
                  startDelete(async () => {
                    const result = await deleteEventEmailAction(emailId);
                    if (result.ok) router.replace(eventPath(eventId, "emails"));
                    setDeleteOpen(false);
                  })
                }
              >
                Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </form>
  );
}

function ConditionEditor({
  fields,
  rows,
  onChange,
  logic,
  onLogicChange,
}: {
  fields: ConditionField[];
  rows: ConditionRow[];
  onChange: (rows: ConditionRow[]) => void;
  logic: "and" | "or";
  onLogicChange: (logic: "and" | "or") => void;
}) {
  const patch = (index: number, change: Partial<ConditionRow>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...change } : row)));
  return (
    <fieldset className="grid gap-3">
      <legend className="text-sm font-medium">Only to guests whose answers match (optional)</legend>
      {rows.length > 1 ? (
        <div className="flex items-center gap-2 text-sm">
          Match
          <NativeSelect aria-label="Match all or any" className="w-24" value={logic} onChange={(e) => onLogicChange(e.target.value as "and" | "or")}>
            <option value="and">all</option>
            <option value="or">any</option>
          </NativeSelect>
          of these:
        </div>
      ) : null}
      {rows.map((row, index) => {
        const field = fields.find((f) => f.key === row.fieldKey);
        return (
          <div key={index} className="grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto]">
            <FormField label="Answer to" htmlFor={`cond-${index}-field`}>
              <NativeSelect id={`cond-${index}-field`} value={row.fieldKey} onChange={(e) => patch(index, { fieldKey: e.target.value, value: "" })}>
                <option value="">Choose a question…</option>
                {fields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Condition" htmlFor={`cond-${index}-op`}>
              <NativeSelect id={`cond-${index}-op`} value={row.op} onChange={(e) => patch(index, VALUELESS_OPS.has(e.target.value) ? { op: e.target.value, value: "" } : { op: e.target.value })}>
                {CONDITION_OPS.map((op) => (
                  <option key={op.value} value={op.value}>
                    {op.label}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Value" htmlFor={`cond-${index}-value`}>
              {VALUELESS_OPS.has(row.op) ? (
                <Input id={`cond-${index}-value`} value="" disabled placeholder="—" aria-label="No value needed" />
              ) : field && field.choices.length > 0 && (row.op === "in" || row.op === "not_in") ? (
                <p id={`cond-${index}-value`} className="text-muted-foreground py-2 text-sm">
                  {splitValues(row.value).length === 0 ? "Tick the answers below" : `${field.choices.filter((choice) => isPicked(choice.values, row.value)).length} picked below`}
                </p>
              ) : field && singleChoices(field).length > 0 && (row.op === "equals" || row.op === "not_equals") ? (
                <NativeSelect id={`cond-${index}-value`} value={row.value} onChange={(e) => patch(index, { value: e.target.value })}>
                  <option value="">Choose…</option>
                  {singleChoices(field).map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                  {row.value && !singleChoices(field).some((choice) => choice.value.toLowerCase() === row.value.trim().toLowerCase()) ? <option value={row.value}>{row.value} (not offered)</option> : null}
                </NativeSelect>
              ) : (
                <Input id={`cond-${index}-value`} value={row.value} onChange={(e) => patch(index, { value: e.target.value })} />
              )}
            </FormField>
            <Button type="button" variant="ghost" size="icon" aria-label="Remove condition" onClick={() => onChange(rows.filter((_, i) => i !== index))}>
              <Trash2 />
            </Button>
            {field && field.choices.length > 0 && (row.op === "in" || row.op === "not_in") ? (
              <ChoiceChecklist field={field} value={row.value} onChange={(value) => patch(index, { value })} />
            ) : null}
          </div>
        );
      })}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, { fieldKey: fields[0]?.key ?? "", op: "equals", value: "" }])}>
          <Plus /> Add condition
        </Button>
      </div>
    </fieldset>
  );
}

/** The choices that stand for one stored value (usable with "is" / "is not"). */
function singleChoices(field: ConditionField): Array<{ value: string; label: string }> {
  return field.choices.filter((choice) => choice.values.length === 1).map((choice) => ({ value: choice.values[0]!, label: choice.label }));
}

/** A choice is picked when every value it stands for is in the condition's list. */
function isPicked(values: string[], raw: string): boolean {
  const picked = new Set(splitValues(raw).map((value) => value.toLowerCase()));
  return values.length > 0 && values.every((value) => picked.has(value.toLowerCase()));
}

/**
 * "is one of" / "is none of" as ticks: each tick adds (or removes) all the
 * values its choice stands for; the condition stores them comma-joined.
 * Saved values no choice covers are kept and listed.
 */
function ChoiceChecklist({ field, value, onChange }: { field: ConditionField; value: string; onChange: (value: string) => void }) {
  const current = splitValues(value);
  const known = new Set(field.choices.flatMap((choice) => choice.values.map((v) => v.toLowerCase())));
  const unknown = current.filter((v) => !known.has(v.toLowerCase()));
  const toggle = (values: string[], on: boolean) => {
    const drop = new Set(values.map((v) => v.toLowerCase()));
    const rest = current.filter((v) => !drop.has(v.toLowerCase()));
    onChange((on ? [...rest, ...values] : rest).join(", "));
  };
  return (
    <div className="grid max-h-72 gap-2 overflow-y-auto rounded-md border p-3 sm:col-span-4">
      {field.choices.map((choice, i) => (
        <div key={`${choice.values.join(",")}-${i}`} className={choice.indent ? "pl-6" : undefined}>
          <CheckboxField label={choice.label} checked={isPicked(choice.values, value)} onCheckedChange={(on) => toggle(choice.values, on)} />
        </div>
      ))}
      {unknown.length > 0 ? <p className="text-muted-foreground text-xs">Also kept (no longer offered): {unknown.join(", ")}</p> : null}
    </div>
  );
}

/** Test send for every email; for manual ones also Send now / Stop with live progress. */
export function SendPanel({ emailId, manual, system = false, conditional = false }: { emailId: string; manual: boolean; system?: boolean; conditional?: boolean }) {
  const router = useRouter();
  const [testTo, setTestTo] = useState("");
  const [result, setResult] = useState<EmailActionResult | null>(null);
  const [progress, setProgress] = useState<SendProgress | null>(null);
  const [confirm, setConfirm] = useState<{ count: number } | null>(null);
  const [resendAll, setResendAll] = useState(false);
  const [resendFailed, setResendFailed] = useState(true);
  const [pending, startTransition] = useTransition();

  const running = progress?.status === "running";
  // Running, or interrupted (the server continues it on its own): keep polling, offer Stop.
  const active = running || progress?.status === "interrupted";

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const next = await emailProgressAction(emailId);
      if (!cancelled) setProgress(next);
    };
    void load();
    if (!active) return () => void (cancelled = true);
    const timer = setInterval(load, running ? 2000 : 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [emailId, running, active]);

  // Refresh the delivery log once a send finishes.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !active) router.refresh();
    wasRunning.current = active;
  }, [active, router]);

  const done = progress ? progress.sent + progress.failed + progress.skipped : 0;

  return (
    <SectionCard title={manual ? "Send" : "Test"} description={manual ? "Check it with a test first. It goes out in batches (batch size and pause: the event emails module settings). Send only reaches people who haven’t received it yet, so pressing it again after a stop only finishes the rest; an interrupted send continues on its own." : system
            ? "The module sends this when it happens. Send yourself a copy to check it ({{position}}, {{link}} and similar get sample values)."
            : "Automatic emails go out on each registration. Send yourself a copy to check it."}>
      <div className="grid gap-5">
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Send a test to" htmlFor="test-to" className="min-w-64 flex-1">
            <Input id="test-to" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="te@example.com" />
          </FormField>
          <Button type="button" variant="outline" disabled={pending || !testTo} onClick={() => startTransition(async () => setResult(await sendTestEmailAction(emailId, testTo)))}>
            <Send /> Send test
          </Button>
        </div>

        {manual ? (
          <div className="grid gap-3 border-t pt-4">
            {progress && progress.status !== "idle" ? <SendProgressView progress={progress} done={done} /> : null}
            <div className="flex flex-wrap items-center gap-3">
              {active ? (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      setResult(await stopEmailSendAction(emailId));
                      setProgress(await emailProgressAction(emailId));
                    })
                  }
                >
                  <Square /> Stop
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      const counted = await countRecipientsAction(emailId);
                      if (!counted.ok) setResult(counted);
                      else setConfirm({ count: counted.count ?? 0 });
                    })
                  }
                >
                  <Send /> Send now…
                </Button>
              )}
              <CheckboxField label="Retry the ones that failed" checked={resendFailed} onCheckedChange={setResendFailed} disabled={active} />
              <CheckboxField label="Also resend to people who already received it" checked={resendAll} onCheckedChange={setResendAll} disabled={active} />
            </div>
            {conditional ? (
              <p className="text-muted-foreground text-sm">
                This email has conditions, so only the guests matching them get it now. To reach the others later, remove or change the conditions, save, and press Send again: guests who already got it are skipped
                (leave “Also resend…” unticked).
              </p>
            ) : null}
          </div>
        ) : null}

        <ResultNotice result={result} />
      </div>

      <Dialog open={Boolean(confirm)} onOpenChange={(open) => (open ? null : setConfirm(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send this email now?</DialogTitle>
            <DialogDescription>
              {confirm?.count ?? 0} recipients match right now.{" "}
              {resendAll ? "Everyone gets it, including those who already received it." : "Those who already received it are skipped."}{" "}
              {resendFailed ? "Earlier failures are tried again." : "Earlier failures are left out."} It goes out in batches with a pause between them. This can’t be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={pending || !confirm?.count}
              onClick={() =>
                startTransition(async () => {
                  const outcome = await startEmailSendAction(emailId, resendAll, resendFailed);
                  setConfirm(null);
                  setResult(outcome);
                  setProgress(await emailProgressAction(emailId));
                })
              }
            >
              Send to {confirm?.count ?? 0}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}

const timeFormat = new Intl.DateTimeFormat("hu-HU", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Budapest" });

/** Progress of a manual send: counts, pacing, and what it is doing right now. */
function SendProgressView({ progress, done }: { progress: SendProgress; done: number }) {
  const nextBatch = progress.nextBatchAt ? timeFormat.format(new Date(progress.nextBatchAt)) : null;
  const label =
    progress.status === "interrupted"
      ? "Interrupted — the server continues it within a few minutes"
      : progress.status === "running"
        ? progress.phase === "throttled"
          ? "Paused: the SMTP server is throttling"
          : progress.phase === "pausing"
            ? "Sending — pausing between batches"
            : "Sending…"
        : progress.status === "done"
          ? "Finished"
          : "Stopped";
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {done} / {progress.total} · {progress.sent} sent · {progress.failed} failed · {progress.skipped} already had it
          {progress.deferred > 0 ? ` · ${progress.deferred} to retry` : ""}
        </span>
      </div>
      <progress className="accent-primary h-2 w-full" value={done} max={Math.max(progress.total, 1)} />
      <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-xs tabular-nums">
        <span>
          {progress.batchSize ? `Batches of ${progress.batchSize}, ${progress.batchPauseSeconds ?? 0} s pause` : null}
          {progress.resumeCount > 0 ? ` · continued after an interruption ${progress.resumeCount}×` : ""}
        </span>
        {nextBatch ? <span>Next batch at {nextBatch}</span> : null}
      </div>
      {progress.lastError && (progress.phase === "throttled" || progress.status === "stopped") ? (
        <p className="text-muted-foreground text-xs">Last error: {progress.lastError}</p>
      ) : null}
    </div>
  );
}
