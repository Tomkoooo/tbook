"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/form-bits";
import { Notice } from "@/components/notice";
import { cn } from "@/lib/utils";

export interface SurveyFormQuestion {
  id: string;
  type: "rating" | "choice" | "matrix" | "text";
  label: string;
  required: boolean;
  /** choice: the options; matrix: the columns. */
  choices: string[];
  /** matrix only. */
  rows?: Array<{ id: string; label: string }>;
  /** rating only: 1..scaleMax (falls back to the form's ratingMax). */
  scaleMax?: number;
  minLabel?: string;
  maxLabel?: string;
  /** 1-based form page (default 1). */
  page?: number;
  /** Shown only when the earlier choice question `questionId` was answered `equals`. */
  showIf?: { questionId: string; equals: string } | null;
}

/** Same rule as the server (`visibleQuestions` in the feedback module): a hidden question is not asked. */
function visibleOf(questions: SurveyFormQuestion[], answers: Record<string, SurveyFormAnswer>): SurveyFormQuestion[] {
  const shown = new Set<string>();
  const out: SurveyFormQuestion[] = [];
  for (const question of questions) {
    const rule = question.showIf;
    if (rule && !(shown.has(rule.questionId) && answers[rule.questionId] === rule.equals)) continue;
    shown.add(question.id);
    out.push(question);
  }
  return out;
}

export type SurveyFormAnswer = string | number | Record<string, string>;

export interface SurveySubmitResult {
  ok: boolean;
  message?: string;
}

const RESET_AFTER_MS = 4000;

function newClientId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, "");
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
}

/** Web storage can throw (private mode, blocked site data): the form works without it. */
function readStore<T>(storage: "local" | "session", key: string): T | null {
  try {
    const raw = (storage === "local" ? window.localStorage : window.sessionStorage).getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function writeStore(storage: "local" | "session", key: string, value: unknown): void {
  try {
    const target = storage === "local" ? window.localStorage : window.sessionStorage;
    if (value == null) target.removeItem(key);
    else target.setItem(key, JSON.stringify(value));
  } catch {
    // ignore: storage is a convenience only
  }
}

function isAnswered(question: SurveyFormQuestion, value: SurveyFormAnswer | undefined): boolean {
  if (question.type === "matrix") {
    const map = value && typeof value === "object" ? value : {};
    return (question.rows ?? []).every((row) => Boolean(map[row.id]));
  }
  return value != null && String(value).trim() !== "";
}

/**
 * The guest-facing feedback form (Hungarian). "survey" asks for the
 * registration number / ID unless a personal link already identified the
 * guest; "kiosk" is tap-only and large, for a tablet a hostess carries from
 * guest to guest: after each answer it thanks and resets itself.
 *
 * Kiosk on a flaky connection: every filled-in form has its own id
 * (`clientId`), so a retry or a double tap is stored once; when no reply
 * comes the answers stay on screen with a retry button; an unsent form
 * survives a reload of the page (sessionStorage under `storageKey`).
 */
export function SurveyForm({
  questions,
  ratingMax,
  mode,
  needsCode,
  thankYou,
  submit,
  storageKey,
  testMode = false,
}: {
  questions: SurveyFormQuestion[];
  ratingMax: number;
  mode: "survey" | "kiosk";
  needsCode: boolean;
  thankYou: string;
  submit: (answers: Record<string, SurveyFormAnswer>, code: string, meta: { clientId: string }) => Promise<SurveySubmitResult>;
  /** Kiosk: keeps an unsent form and the per-device count under this key. */
  storageKey?: string;
  /** Kiosk opened with ?test=1: answers are stored as test answers. */
  testMode?: boolean;
}) {
  const kiosk = mode === "kiosk";
  const draftKey = kiosk && storageKey ? `tbook-kiosk-draft:${storageKey}${testMode ? ":test" : ""}` : null;
  const countKey = kiosk && storageKey ? `tbook-kiosk-count:${storageKey}${testMode ? ":test" : ""}` : null;

  const [answers, setAnswers] = useState<Record<string, SurveyFormAnswer>>({});
  const [clientId, setClientId] = useState(newClientId);
  const [code, setCode] = useState("");
  const [result, setResult] = useState<SurveySubmitResult | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  /** The last send got no answer or an error back (not a form check): the button offers a retry. */
  const [sendFailed, setSendFailed] = useState(false);
  const [deviceCount, setDeviceCount] = useState<number | null>(null);
  const [pending, start] = useTransition();
  /** The page number (as in `question.page`) being shown. */
  const [page, setPage] = useState(1);
  const sending = useRef(false);

  // Restore an unsent kiosk form (page reloaded mid-answer or after a failed send).
  useEffect(() => {
    if (draftKey) {
      const draft = readStore<{ answers: Record<string, SurveyFormAnswer>; clientId: string }>("session", draftKey);
      if (draft?.answers && draft.clientId) {
        setAnswers(draft.answers);
        setClientId(draft.clientId);
      }
    }
    if (countKey) setDeviceCount(readStore<number>("local", countKey) ?? 0);
  }, [draftKey, countKey]);

  useEffect(() => {
    if (!draftKey || result?.ok) return;
    writeStore("session", draftKey, Object.keys(answers).length > 0 ? { answers, clientId } : null);
  }, [draftKey, answers, clientId, result]);

  useEffect(() => {
    if (!kiosk || !result?.ok) return;
    const timer = setTimeout(() => {
      setAnswers({});
      setClientId(newClientId());
      setMissing([]);
      setSendFailed(false);
      setResult(null);
      setPage(1);
      window.scrollTo({ top: 0 });
    }, RESET_AFTER_MS);
    return () => clearTimeout(timer);
  }, [kiosk, result]);

  if (result?.ok) {
    return (
      <div className="grid gap-2 py-8 text-center" role="status">
        <p className={cn("font-semibold", kiosk ? "text-3xl" : "text-xl")}>{thankYou || "Köszönjük a visszajelzésed!"}</p>
        {result.message ? <p className="text-muted-foreground">{result.message}</p> : null}
        {kiosk ? <p className="text-muted-foreground text-lg">Pár másodperc múlva új, üres kérdőív nyílik a következő vendégnek.</p> : null}
      </div>
    );
  }

  const set = (id: string, value: SurveyFormAnswer) => {
    setAnswers((current) => ({ ...current, [id]: value }));
    setMissing((current) => current.filter((m) => m !== id));
  };
  const setCell = (question: SurveyFormQuestion, rowId: string, value: string) => {
    // Functional update: quick taps on several rows must not overwrite each other.
    setAnswers((current) => {
      const prev = current[question.id];
      const next = { ...(prev && typeof prev === "object" ? prev : {}), [rowId]: value };
      if (isAnswered(question, next)) setMissing((m) => m.filter((id) => id !== question.id));
      return { ...current, [question.id]: next };
    });
  };

  // Pages that have at least one shown question; the current one falls back to the first when its questions are hidden.
  const visible = visibleOf(questions, answers);
  const pages = [...new Set(visible.map((q) => q.page ?? 1))];
  const currentPage = pages.includes(page) ? page : (pages[0] ?? 1);
  const pageIndex = Math.max(0, pages.indexOf(currentPage));
  const isLastPage = pageIndex >= pages.length - 1;
  const shownHere = visible.filter((q) => (q.page ?? 1) === currentPage);

  /** Checks the required, shown questions of `scope`; on a gap marks it and scrolls to it. */
  const checkRequired = (scope: SurveyFormQuestion[]): boolean => {
    const unanswered = scope.filter((q) => q.required && !isAnswered(q, answers[q.id]));
    setMissing(unanswered.map((q) => q.id));
    if (unanswered.length === 0) return true;
    setResult({ ok: false, message: "Kérjük, válaszolj minden kötelező kérdésre (pirossal jelölve)." });
    setSendFailed(false);
    const first = unanswered[0]!;
    const firstPage = first.page ?? 1;
    if (firstPage !== currentPage) setPage(firstPage);
    setTimeout(() => document.getElementById(`q-${first.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    return false;
  };

  const goTo = (target: number) => {
    setResult(null);
    setMissing([]);
    setPage(target);
    window.scrollTo({ top: 0 });
  };
  const next = () => {
    if (!checkRequired(shownHere)) return;
    goTo(pages[pageIndex + 1]!);
  };

  const send = () => {
    if (!checkRequired(visible)) return;
    // Only what is shown is sent: an answer given before a "back" and a changed condition is dropped.
    const sent: Record<string, SurveyFormAnswer> = {};
    for (const q of visible) if (answers[q.id] !== undefined) sent[q.id] = answers[q.id]!;
    if (sending.current) return;
    sending.current = true;
    start(async () => {
      try {
        const outcome = await submit(sent, code, { clientId });
        setResult(outcome);
        setSendFailed(!outcome.ok);
        if (outcome.ok) {
          if (draftKey) writeStore("session", draftKey, null);
          if (countKey) {
            const next = (readStore<number>("local", countKey) ?? 0) + 1;
            writeStore("local", countKey, next);
            setDeviceCount(next);
          }
        }
      } catch {
        // No reply (network down, timeout): nothing is lost, and the same clientId makes the retry safe.
        setResult({ ok: false, message: "Nem sikerült elküldeni (nincs kapcsolat). A válaszok megmaradtak, próbáld újra." });
        setSendFailed(true);
      } finally {
        sending.current = false;
      }
    });
  };

  const failed = result != null && !result.ok;

  return (
    <form
      className="grid gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (isLastPage) send();
        else next();
      }}
    >
      {testMode ? <Notice tone="warning">TESZT mód – ezek a válaszok nem számítanak bele az eredményekbe.</Notice> : null}

      {pages.length > 1 ? (
        <p className="text-muted-foreground text-sm tabular-nums" aria-live="polite">
          {pageIndex + 1}. oldal / {pages.length}
        </p>
      ) : null}

      {shownHere.map((question) => {
        const isMissing = missing.includes(question.id);
        return (
          <fieldset key={question.id} id={`q-${question.id}`} className="grid scroll-mt-6 gap-3" aria-invalid={isMissing || undefined}>
            <legend className={cn("mb-2 font-medium", kiosk ? "text-2xl" : "text-base")}>
              {question.label}
              {question.required ? <span className="text-destructive"> *</span> : null}
            </legend>
            {isMissing ? <p className={cn("text-destructive font-medium", kiosk ? "text-lg" : "text-sm")}>Erre a kérdésre még nincs válasz.</p> : null}
            {question.type === "rating" ? (
              <RatingScale question={question} max={question.scaleMax ?? ratingMax} value={answers[question.id]} kiosk={kiosk} onPick={(value) => set(question.id, value)} />
            ) : question.type === "choice" ? (
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={question.label}>
                {question.choices.map((choice) => (
                  <Button
                    key={choice}
                    type="button"
                    role="radio"
                    aria-checked={answers[question.id] === choice}
                    variant={answers[question.id] === choice ? "default" : "outline"}
                    size={kiosk ? "lg" : "default"}
                    className={cn(kiosk && "h-16 px-6 text-xl")}
                    onClick={() => set(question.id, choice)}
                  >
                    {choice}
                  </Button>
                ))}
              </div>
            ) : question.type === "matrix" ? (
              <div className="grid gap-3">
                {(question.rows ?? []).map((row) => {
                  const map = answers[question.id];
                  const picked = map && typeof map === "object" ? map[row.id] : undefined;
                  return (
                    <div key={row.id} className={cn("bg-card grid gap-2 rounded-lg border p-3", isMissing && !picked && "border-destructive")}>
                      <p className={cn("font-medium", kiosk ? "text-xl" : "text-sm")}>{row.label}</p>
                      <div
                        className={cn("grid gap-2", question.choices.length <= 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2 sm:grid-cols-3")}
                        role="radiogroup"
                        aria-label={`${question.label} – ${row.label}`}
                      >
                        {question.choices.map((choice) => (
                          <Button
                            key={choice}
                            type="button"
                            role="radio"
                            aria-checked={picked === choice}
                            variant={picked === choice ? "default" : "outline"}
                            className={cn("h-auto min-h-10 whitespace-normal", kiosk && "min-h-16 text-lg")}
                            onClick={() => setCell(question, row.id, choice)}
                          >
                            {choice}
                          </Button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <Textarea rows={3} value={String(answers[question.id] ?? "")} onChange={(e) => set(question.id, e.target.value)} />
            )}
          </fieldset>
        );
      })}

      {needsCode && isLastPage ? (
        <FormField label="Regisztrációs számod vagy törzsszámod" htmlFor="code">
          <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />
        </FormField>
      ) : null}

      {failed ? (
        <p className={cn("text-destructive font-medium", kiosk ? "text-xl" : "text-sm")} role="alert">
          {result.message}
        </p>
      ) : null}

      <div className="grid gap-3">
        <Button type="submit" size="lg" disabled={pending} className={cn(kiosk && "h-20 text-2xl")}>
          {isLastPage ? (pending ? "Küldés…" : sendFailed && kiosk ? "Újrapróbálás" : "Küldés") : "Tovább"}
        </Button>
        {pageIndex > 0 ? (
          <Button type="button" variant="outline" size="lg" disabled={pending} className={cn(kiosk && "h-16 text-xl")} onClick={() => goTo(pages[pageIndex - 1]!)}>
            Vissza
          </Button>
        ) : null}
      </div>

      {kiosk && deviceCount != null ? (
        <p className="text-muted-foreground text-center text-sm tabular-nums">
          Ezen az eszközön elküldve: {deviceCount}
          {testMode ? " (teszt)" : ""}
        </p>
      ) : null}
    </form>
  );
}

function RatingScale({
  question,
  max,
  value,
  kiosk,
  onPick,
}: {
  question: SurveyFormQuestion;
  max: number;
  value: SurveyFormAnswer | undefined;
  kiosk: boolean;
  onPick: (value: number) => void;
}) {
  const wide = max > 5;
  const nameOf = (n: number) => (n === 1 && question.minLabel ? `1 – ${question.minLabel}` : n === max && question.maxLabel ? `${max} – ${question.maxLabel}` : String(n));
  return (
    <div className="grid gap-2">
      <div className={cn("gap-2", wide ? "grid grid-cols-5 sm:grid-cols-10" : "flex flex-wrap")} role="radiogroup" aria-label={question.label}>
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <Button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={nameOf(n)}
            variant={value === n ? "default" : "outline"}
            className={cn(wide ? (kiosk ? "h-20 w-full text-3xl" : "h-12 w-full text-lg") : kiosk ? "size-20 text-3xl" : "size-12 text-lg")}
            onClick={() => onPick(n)}
          >
            {n}
          </Button>
        ))}
      </div>
      {question.minLabel || question.maxLabel ? (
        <div className={cn("text-muted-foreground flex justify-between gap-4", kiosk ? "text-lg" : "text-sm")}>
          <span>{question.minLabel ? `1 = ${question.minLabel}` : ""}</span>
          <span className="text-right">{question.maxLabel ? `${max} = ${question.maxLabel}` : ""}</span>
        </div>
      ) : null}
    </div>
  );
}
