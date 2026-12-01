"use client";

import { useActionState, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CheckboxField, FormField, NativeSelect } from "@/components/form-bits";
import { Notice } from "@/components/notice";
import { deleteSurveyAction, rotateKioskLinkAction, saveSurveyAction, type FeedbackActionResult } from "./actions";

type QuestionKind = "rating" | "choice" | "matrix" | "text";

interface QuestionRow {
  id?: string;
  type: QuestionKind;
  label: string;
  required: boolean;
  choices: string;
  /** matrix: one row per line. */
  rows: string;
  /** matrix: the saved rows, so an edited label keeps its row id (and answers). */
  savedRows: Array<{ id: string; label: string }>;
  scaleMax: string;
  minLabel: string;
  maxLabel: string;
  page: string;
  /** Id of the earlier choice question this one depends on ("" = always shown). */
  showQuestion: string;
  showEquals: string;
}

export interface SurveyEditorValue {
  id: string | null;
  kind: "survey" | "kiosk";
  title: string;
  intro: string;
  thankYou: string;
  active: boolean;
  questions: Array<{
    id: string;
    type: QuestionKind;
    label: string;
    required: boolean;
    choices: string[];
    rows: Array<{ id: string; label: string }>;
    scaleMax: number;
    minLabel: string;
    maxLabel: string;
    page: number;
    showIf: { questionId: string; equals: string } | null;
  }>;
}

const SCALE_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10];

const PAGE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** A new question gets its id here, so a later question's condition can point at it before it is saved. */
const newQuestionId = () => Array.from({ length: 10 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

const emptyRow = (required: boolean, page = "1"): QuestionRow => ({
  id: newQuestionId(),
  type: "rating",
  label: "",
  required,
  choices: "",
  rows: "",
  savedRows: [],
  scaleMax: "5",
  minLabel: "",
  maxLabel: "",
  page,
  showQuestion: "",
  showEquals: "",
});

/** Matrix rows with ids: the same label keeps its id; a line edited in place keeps the id of the row that was there. */
function rowsWithIds(text: string, saved: Array<{ id: string; label: string }>): Array<{ id?: string; label: string }> {
  const labels = text.split("\n").map((line) => line.trim()).filter(Boolean);
  return labels.map((label, index) => {
    const same = saved.find((row) => row.label === label);
    if (same) return { id: same.id, label };
    const there = saved[index];
    return there && !labels.includes(there.label) ? { id: there.id, label } : { label };
  });
}

export function SurveyEditor({ eventId, value }: { eventId: string; value: SurveyEditorValue }) {
  const [kind, setKind] = useState(value.kind);
  const [rows, setRows] = useState<QuestionRow[]>(
    value.questions.length > 0
      ? value.questions.map((q) => ({
          id: q.id,
          type: q.type,
          label: q.label,
          required: q.required,
          choices: q.choices.join(", "),
          rows: q.rows.map((row) => row.label).join("\n"),
          savedRows: q.rows,
          scaleMax: String(q.scaleMax || 5),
          minLabel: q.minLabel,
          maxLabel: q.maxLabel,
          page: String(q.page || 1),
          showQuestion: q.showIf?.questionId ?? "",
          showEquals: q.showIf?.equals ?? "",
        }))
      : [emptyRow(true)],
  );
  const [state, action, pending] = useActionState(
    (prev: FeedbackActionResult | null, form: FormData) => saveSurveyAction(value.id, eventId, prev, form),
    null,
  );
  const update = (index: number, patch: Partial<QuestionRow>) => setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const serialized = JSON.stringify(
    rows.map((row) => ({
      id: row.id,
      type: row.type,
      label: row.label,
      required: row.required,
      choices: row.choices.split(",").map((c) => c.trim()).filter(Boolean),
      rows: row.type === "matrix" ? rowsWithIds(row.rows, row.savedRows) : [],
      scaleMax: row.type === "rating" ? Number(row.scaleMax) : undefined,
      minLabel: row.type === "rating" ? row.minLabel : "",
      maxLabel: row.type === "rating" ? row.maxLabel : "",
      page: Number(row.page) || 1,
      showIf: row.showQuestion ? { questionId: row.showQuestion, equals: row.showEquals } : null,
    })),
  );

  return (
    <form action={action} className="grid gap-5">
      <input type="hidden" name="questions" value={serialized} />
      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <FormField label="Kind" htmlFor="kind" hint={value.id ? "Can't be changed after creation." : undefined}>
          <NativeSelect id="kind" name="kind" value={kind} disabled={Boolean(value.id)} onChange={(e) => setKind(e.target.value as "survey" | "kiosk")}>
            <option value="survey">Survey (once per guest)</option>
            <option value="kiosk">Kiosk (tablet at the venue)</option>
          </NativeSelect>
          {value.id ? <input type="hidden" name="kind" value={kind} /> : null}
        </FormField>
        <FormField label="Title" htmlFor="title">
          <Input id="title" name="title" defaultValue={value.title} required />
        </FormField>
      </div>
      <FormField label="Intro (optional)" htmlFor="intro">
        <Textarea id="intro" name="intro" rows={2} defaultValue={value.intro} />
      </FormField>
      <FormField label="Thank-you text (optional)" htmlFor="thankYou">
        <Input id="thankYou" name="thankYou" defaultValue={value.thankYou} placeholder="Köszönjük a visszajelzésed!" />
      </FormField>

      <div className="grid gap-3">
        <p className="text-sm font-medium">Questions</p>
        {rows.map((row, index) => (
          <div key={index} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
            <FormField label="Type" htmlFor={`q-type-${index}`}>
              <NativeSelect id={`q-type-${index}`} value={row.type} onChange={(e) => update(index, { type: e.target.value as QuestionRow["type"] })}>
                <option value="rating">Rating scale</option>
                <option value="choice">Choice</option>
                <option value="matrix">Matrix (rows × one answer)</option>
                {kind === "survey" ? <option value="text">Text</option> : null}
              </NativeSelect>
            </FormField>
            <FormField label="Question" htmlFor={`q-label-${index}`}>
              <Input id={`q-label-${index}`} value={row.label} onChange={(e) => update(index, { label: e.target.value })} />
            </FormField>
            <Button type="button" variant="ghost" size="icon" aria-label="Remove question" onClick={() => setRows((current) => current.filter((_, i) => i !== index))}>
              <Trash2 />
            </Button>
            {row.type === "choice" ? (
              <FormField label="Options (comma-separated)" htmlFor={`q-choices-${index}`} className="sm:col-span-3">
                <Input id={`q-choices-${index}`} value={row.choices} onChange={(e) => update(index, { choices: e.target.value })} />
              </FormField>
            ) : null}
            {row.type === "matrix" ? (
              <>
                <FormField label="Rows (one per line)" htmlFor={`q-rows-${index}`} className="sm:col-span-3" hint="Each row is answered with one of the columns.">
                  <Textarea id={`q-rows-${index}`} rows={5} value={row.rows} onChange={(e) => update(index, { rows: e.target.value })} />
                </FormField>
                <FormField label="Columns (comma-separated)" htmlFor={`q-choices-${index}`} className="sm:col-span-3">
                  <Input
                    id={`q-choices-${index}`}
                    value={row.choices}
                    placeholder="Teljesen, Inkább igen, Inkább nem, Egyáltalán nem"
                    onChange={(e) => update(index, { choices: e.target.value })}
                  />
                </FormField>
              </>
            ) : null}
            {row.type === "rating" ? (
              <div className="grid gap-3 sm:col-span-3 sm:grid-cols-[8rem_1fr_1fr]">
                <FormField label="Scale 1 to" htmlFor={`q-scale-${index}`}>
                  <NativeSelect id={`q-scale-${index}`} value={row.scaleMax} onChange={(e) => update(index, { scaleMax: e.target.value })}>
                    {SCALE_OPTIONS.map((n) => (
                      <option key={n} value={String(n)}>
                        {n}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                <FormField label="Label of 1 (optional)" htmlFor={`q-min-${index}`}>
                  <Input id={`q-min-${index}`} value={row.minLabel} placeholder="Egyáltalán nem" onChange={(e) => update(index, { minLabel: e.target.value })} />
                </FormField>
                <FormField label={`Label of ${row.scaleMax} (optional)`} htmlFor={`q-max-${index}`}>
                  <Input id={`q-max-${index}`} value={row.maxLabel} placeholder="Teljesen" onChange={(e) => update(index, { maxLabel: e.target.value })} />
                </FormField>
              </div>
            ) : null}
            {kind === "survey" || rows.some((r) => Number(r.page) > 1) ? (
              <div className="grid gap-3 sm:col-span-3 sm:grid-cols-[8rem_1fr_1fr]">
                <FormField label="Page" htmlFor={`q-page-${index}`} hint="Pages are shown one after another (Tovább / Vissza).">
                  <NativeSelect id={`q-page-${index}`} value={row.page} onChange={(e) => update(index, { page: e.target.value })}>
                    {PAGE_OPTIONS.map((n) => (
                      <option key={n} value={String(n)}>
                        {n}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                <FormField label="Show only if (optional)" htmlFor={`q-show-${index}`}>
                  <NativeSelect id={`q-show-${index}`} value={row.showQuestion} onChange={(e) => update(index, { showQuestion: e.target.value, showEquals: "" })}>
                    <option value="">Always shown</option>
                    {rows
                      .slice(0, index)
                      .filter((r) => r.type === "choice" && r.id)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label || "(untitled)"}
                        </option>
                      ))}
                  </NativeSelect>
                </FormField>
                {row.showQuestion ? (
                  <FormField label="… was answered" htmlFor={`q-equals-${index}`}>
                    <NativeSelect id={`q-equals-${index}`} value={row.showEquals} onChange={(e) => update(index, { showEquals: e.target.value })}>
                      <option value="">Choose…</option>
                      {(rows.find((r) => r.id === row.showQuestion)?.choices ?? "")
                        .split(",")
                        .map((c) => c.trim())
                        .filter(Boolean)
                        .map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                    </NativeSelect>
                  </FormField>
                ) : null}
              </div>
            ) : null}
            <div className="sm:col-span-3">
              <CheckboxField name={`q-required-${index}`} label={row.type === "matrix" ? "Required (every row)" : "Required"} checked={row.required} onCheckedChange={(checked) => update(index, { required: checked })} />
            </div>
          </div>
        ))}
        <div>
          <Button type="button" variant="outline" onClick={() => setRows((current) => [...current, emptyRow(false, current[current.length - 1]?.page ?? "1")])}>
            <Plus /> Add question
          </Button>
        </div>
      </div>

      <CheckboxField name="active" label="Open for answers" defaultChecked={value.active} />

      {state?.message ? <Notice tone={state.ok ? "success" : "danger"}>{state.message}</Notice> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {value.id ? "Save" : "Create"}
        </Button>
        {value.id ? <DeleteSurveyButton surveyId={value.id} /> : null}
      </div>
    </form>
  );
}

function DeleteSurveyButton({ surveyId }: { surveyId: string }) {
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!confirming) {
    return (
      <Button type="button" variant="ghost" onClick={() => setConfirming(true)}>
        Delete
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Button type="button" variant="destructive" disabled={pending} onClick={() => start(async () => setMessage((await deleteSurveyAction(surveyId)).message ?? null))}>
        Confirm delete
      </Button>
      {message ? <span className="text-muted-foreground text-sm">{message}</span> : null}
    </div>
  );
}

export function KioskLinkPanel({ surveyId, hint }: { surveyId: string; hint: string }) {
  const [result, setResult] = useState<FeedbackActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-sm">
        {hint
          ? `A kiosk link exists (…${hint}). Creating a new one switches the old one off.`
          : "No kiosk link yet. Create one and open it on the venue tablets (scan the QR code). No sign-in is needed: the link is the access, so share it only with the people at the tablets."}
      </p>
      {result?.kioskUrl ? (
        <Notice tone="success" title="Open this on the tablets (shown once, save it now)">
          <div className="grid gap-3">
            <span className="font-mono break-all">{result.kioskUrl}</span>
            {result.kioskQr ? (
              // A data: URL generated on the server; next/image adds nothing here.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={result.kioskQr} alt="QR code of the kiosk link" className="bg-card size-48 rounded-md border p-2" />
            ) : null}
            <span>
              Test first: <span className="font-mono break-all">{result.kioskUrl}?test=1</span> — answers sent there are marked as test and left out of the
              results.
            </span>
          </div>
        </Notice>
      ) : result?.message && !result.ok ? (
        <Notice tone="danger">{result.message}</Notice>
      ) : null}
      <div>
        <Button variant="outline" disabled={pending} onClick={() => start(async () => setResult(await rotateKioskLinkAction(surveyId)))}>
          {hint ? "Create a new kiosk link" : "Create kiosk link"}
        </Button>
      </div>
    </div>
  );
}
