"use client";

import { startTransition, useActionState, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CameraOff, CheckCircle2, FlaskConical, Loader2, ScanLine, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField, NativeSelect } from "@/components/form-bits";
import { SectionCard } from "@/components/section-card";
import { cn } from "@/lib/utils";
import { scanAction, type ScanActionResult } from "@/app/(admin)/admin/actions";
import { DeviceGatePicker, useDeviceGate } from "./device-gate";

type Tone = "success" | "warning" | "danger" | "test";

const RESULT_TONES: Record<string, Tone> = {
  valid: "success",
  duplicate: "warning",
  wrong_event: "warning",
  wrong_day: "warning",
  invalid: "danger",
  test: "test",
};

/** Large, colour-coded result so the door staff can read it at a glance. */
const TONE_STYLES: Record<Tone, { box: string; Icon: typeof CheckCircle2 }> = {
  success: { box: "border-success/30 bg-success-muted text-success", Icon: CheckCircle2 },
  warning: { box: "border-warning/30 bg-warning-muted text-warning", Icon: AlertTriangle },
  danger: { box: "border-danger/30 bg-danger-muted text-danger", Icon: XCircle },
  // A test ticket's rehearsal scan: plainly "worked", but not the green guest state.
  test: { box: "border-info-border bg-info-soft text-info-soft-foreground", Icon: FlaskConical },
};

const RESULT_TITLES: Record<string, string> = {
  valid: "Admitted",
  duplicate: "Already checked in",
  wrong_event: "Wrong event",
  wrong_day: "Wrong day",
  invalid: "Not valid",
  test: "TESZT belépés – próba, nem valódi vendég",
};

/** Solid full-screen colours of the result flash: unmistakable from across the door. */
const FLASH_STYLES: Record<Tone, string> = {
  success: "bg-success text-success-foreground",
  warning: "bg-warning text-warning-foreground",
  danger: "bg-danger text-danger-foreground",
  test: "bg-info text-info-foreground",
};
/** How long the flash stays (a refusal stays longer; a tap closes it). */
const FLASH_MS: Record<Tone, number> = { success: 1400, test: 1800, warning: 3200, danger: 3200 };

/** Shown (and the page reloaded) when the server could not be reached or the page is out of date after a deploy. */
const FAULT_MESSAGE = "Kapcsolati hiba vagy új verzió – az oldal újratölt. Olvasd be újra a kódot.";

/** A short beep per outcome, so the hostess hears it without looking (best effort: needs a tap on the page first). */
function beep(tone: Tone): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes: Array<[number, number, OscillatorType]> =
      tone === "success" ? [[880, 0.12, "sine"]] : tone === "test" ? [[660, 0.12, "sine"], [880, 0.12, "sine"]] : tone === "warning" ? [[440, 0.15, "square"], [440, 0.15, "square"]] : [[180, 0.45, "sawtooth"]];
    let at = ctx.currentTime;
    for (const [frequency, length, type] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = frequency;
      gain.gain.value = 0.15;
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + length);
      at += length + 0.08;
    }
    setTimeout(() => void ctx.close().catch(() => {}), (at - ctx.currentTime) * 1000 + 200);
  } catch {
    // No audio: the colours and the vibration still tell.
  }
}

interface RecentScan {
  id: number;
  tone: Tone;
  label: string;
  at: number;
  times: number;
}

/** The same code is ignored for this long after it was read, so a held-up phone isn't scanned twice. */
const REPEAT_GUARD_MS = 4000;

/**
 * Door scanner. Three ways in, all feeding the same server action:
 *  - a hardware QR/barcode scanner, which types the code and presses Enter
 *    into the focused field (the most reliable path at a busy door);
 *  - the device camera, for a phone or tablet with no scanner;
 *  - typing the code by hand when a guest's code won't scan.
 *
 * Dated day-pass entries are checked against `day`, which starts as today so
 * a pass for another date is refused at the door; switch it to a specific
 * date, or to every day, when needed.
 */
export function ScanPanel({
  eventId,
  today,
  days,
  gates = [],
  scan = scanAction,
}: {
  eventId: string;
  /** The scan action; the preview page swaps in a lookup-only one. */
  scan?: (eventId: string, formData: FormData) => Promise<ScanActionResult>;
  /** Today's date in the event's time zone, `yyyy-mm-dd`. */
  today: string;
  /** The event's dates when it sells day passes; empty for a one-entry event. */
  days: string[];
  /** The event's entrances (check-in display module); empty = no "Bejárat" picker. */
  gates?: readonly string[];
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [day, setDay] = useState(today);
  const dayRef = useRef(day);
  dayRef.current = day;
  const [gate] = useDeviceGate(eventId, gates);
  const gateRef = useRef(gate);
  gateRef.current = gate;
  const [cameraOn, setCameraOn] = useState(false);
  const lastRead = useRef<{ code: string; at: number }>({ code: "", at: 0 });

  const [state, action, pending] = useActionState(
    async (_prev: ScanActionResult | null, formData: FormData): Promise<ScanActionResult> => {
      try {
        return await scan(eventId, formData);
      } catch (cause) {
        // A thrown action (no network, or the page is older than the server after a deploy) must not take the screen down.
        console.error("[scan]", cause);
        return { ok: false, message: FAULT_MESSAGE };
      }
    },
    null,
  );
  const [flash, setFlash] = useState<{ state: ScanActionResult; tone: Tone } | null>(null);
  const [recent, setRecent] = useState<RecentScan[]>([]);
  const flashing = flash !== null;

  // Every result: full-screen flash + sound, and a line in the recent list (a repeat of the same line counts up instead of looking new).
  useEffect(() => {
    if (!state) return;
    const resultTone: Tone = state.result ? (RESULT_TONES[state.result] ?? "danger") : "danger";
    setFlash({ state, tone: resultTone });
    beep(resultTone);
    const label = state.attendeeName || state.message || (state.result ? (RESULT_TITLES[state.result] ?? "") : "");
    setRecent((list) => {
      const last = list[0];
      if (last && last.label === label && last.tone === resultTone && Date.now() - last.at < 30_000) return [{ ...last, at: Date.now(), times: last.times + 1 }, ...list.slice(1)];
      return [{ id: Date.now(), tone: resultTone, label, at: Date.now(), times: 1 }, ...list].slice(0, 5);
    });
    if (state.message === FAULT_MESSAGE) {
      const timer = setTimeout(() => window.location.reload(), 2500);
      return () => clearTimeout(timer);
    }
  }, [state]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS[flash.tone]);
    return () => clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (pending) return;
    const input = inputRef.current;
    if (!input) return;
    input.value = "";
    if (!cameraOn) input.focus();
    // Buzz on a result so the operator can look at the guest instead of the screen.
    if (state && typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate(state.result === "valid" || state.result === "test" ? 60 : [80, 60, 80]);
    }
  }, [state, pending]);

  const submitCode = useCallback(
    (code: string) => {
      const now = Date.now();
      if (lastRead.current.code === code && now - lastRead.current.at < REPEAT_GUARD_MS) return;
      lastRead.current = { code, at: now };
      const formData = new FormData();
      formData.set("code", code);
      formData.set("day", dayRef.current);
      formData.set("gate", gateRef.current);
      startTransition(() => action(formData));
    },
    [action],
  );

  const tone: Tone | null = state?.result ? (RESULT_TONES[state.result] ?? "danger") : state?.message ? "danger" : null;
  const isToday = day === today;

  return (
    <SectionCard
      title="Scan"
      actions={
        <Button type="button" variant={cameraOn ? "secondary" : "outline"} size="sm" onClick={() => setCameraOn((on) => !on)}>
          {cameraOn ? <CameraOff /> : <Camera />} {cameraOn ? "Stop camera" : "Use camera"}
        </Button>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
        <div className="grid gap-4">
          {gates.length > 0 ? <DeviceGatePicker eventId={eventId} gates={gates} /> : null}
          {days.length > 0 ? (
            <FormField
              label="Admitting for"
              htmlFor="scan-day"
              hint={
                day === "any"
                  ? "Passes for any date are accepted."
                  : isToday
                    ? "Passes dated for another day are refused."
                    : `Only passes dated ${day} are accepted. Switch back to today for normal door duty.`
              }
            >
              <NativeSelect id="scan-day" value={day} onChange={(e) => setDay(e.target.value)}>
                <option value={today}>Today ({today})</option>
                {days
                  .filter((value) => value !== today)
                  .map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                <option value="any">Any day</option>
              </NativeSelect>
            </FormField>
          ) : null}

          <form
            onSubmit={(event) => {
              // Same path as the camera, so a hand scanner's double read is ignored the same way.
              event.preventDefault();
              const code = inputRef.current?.value.trim() ?? "";
              if (inputRef.current) inputRef.current.value = "";
              if (code) submitCode(code);
            }}
          >
            <FormField label="Entry code" htmlFor="code" hint="Scan the QR code with a handheld scanner, or type the registration number and press Enter.">
              <div className="relative">
                <ScanLine className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2" />
                <Input
                  ref={inputRef}
                  id="code"
                  name="code"
                  className="h-12 pl-11 font-mono text-lg md:text-lg"
                  autoComplete="off"
                  autoFocus
                  placeholder="Waiting for a scan…"
                  disabled={pending}
                />
              </div>
            </FormField>
          </form>

          {cameraOn ? <CameraScanner onCode={submitCode} paused={pending || flashing} /> : null}
        </div>

        <div className="min-h-24">
          {pending ? (
            <div className="text-muted-foreground flex h-24 items-center justify-center gap-3 rounded-lg border border-dashed text-lg font-medium" role="status">
              <Loader2 className="size-6 animate-spin" /> Beolvasva…
            </div>
          ) : state && tone ? (
            <ScanResult
              tone={tone}
              title={state.result ? (RESULT_TITLES[state.result] ?? "Result") : null}
              name={state.attendeeName}
              validDate={state.validDate}
              tags={state.tags}
              message={state.message}
            />
          ) : (
            <div className="text-muted-foreground flex h-24 items-center justify-center rounded-lg border border-dashed text-sm">
              The result of the last scan appears here.
            </div>
          )}
          {recent.length > 0 ? (
            <ul className="mt-3 grid gap-1 text-sm" aria-label="Utolsó beolvasások">
              {recent.map((item) => (
                <li key={item.id} className="flex items-center gap-2">
                  <span className={cn("size-2.5 shrink-0 rounded-full", DOT_STYLES[item.tone])} />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.times > 1 ? <span className="rounded-md bg-warning px-1.5 font-bold text-warning-foreground">×{item.times}</span> : null}
                  <span className="text-muted-foreground tabular-nums">{new Date(item.at).toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      {flash ? <ScanFlash tone={flash.tone} state={flash.state} onClose={() => setFlash(null)} /> : null}
    </SectionCard>
  );
}

const DOT_STYLES: Record<Tone, string> = { success: "bg-success", warning: "bg-warning", danger: "bg-danger", test: "bg-info" };

/** The whole screen turns the colour of the outcome for a moment, with the name in big letters; a tap closes it. */
function ScanFlash({ tone, state, onClose }: { tone: Tone; state: ScanActionResult; onClose: () => void }) {
  const { Icon } = TONE_STYLES[tone];
  const title = state.result ? (RESULT_TITLES[state.result] ?? "Result") : "Hiba";
  return (
    <div
      className={cn("animate-in fade-in zoom-in-95 fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center gap-4 p-6 text-center duration-150", FLASH_STYLES[tone])}
      role="alert"
      onClick={onClose}
    >
      <Icon className="size-28 sm:size-40" strokeWidth={2.5} />
      <p className="text-4xl font-black sm:text-6xl">{title}</p>
      {state.attendeeName ? <p className="text-3xl font-bold sm:text-5xl">{state.attendeeName}</p> : null}
      {state.tags?.some((tag) => tag.toLowerCase() === "vip") ? <p className="rounded-md bg-black/25 px-4 py-1 text-3xl font-black tracking-widest uppercase">★ VIP</p> : null}
      {state.message && !state.attendeeName ? <p className="max-w-2xl text-xl sm:text-3xl">{state.message}</p> : null}
    </div>
  );
}

/**
 * Live camera reader for QR codes and common 1-D barcodes. Uses the
 * browser's built-in BarcodeDetector where there is one (fast, handles
 * glare well) and falls back to ZXing in JavaScript where there isn't
 * (Safari, Firefox). The camera needs HTTPS — or localhost.
 */
function CameraScanner({ onCode, paused }: { onCode: (code: string) => void; paused: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopZxing: (() => void) | undefined;

    const emit = (code: string) => {
      if (!pausedRef.current && code) onCodeRef.current(code);
    };

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("This browser can't open the camera here. Camera scanning needs a secure (HTTPS) connection.");
        return;
      }
      const constraints: MediaStreamConstraints = { video: { facingMode: { ideal: "environment" } }, audio: false };

      try {
        const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
        if (Detector) {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          if (stopped) return stream.getTracks().forEach((track) => track.stop());
          video!.srcObject = stream;
          await video!.play();
          const detector = new Detector({ formats: ["qr_code", "code_128", "code_39", "ean_13", "ean_8", "upc_a", "itf", "data_matrix"] });
          let busy = false;
          timer = setInterval(async () => {
            if (busy || video!.readyState < 2) return;
            busy = true;
            try {
              const found = await detector.detect(video!);
              if (found[0]?.rawValue) emit(found[0].rawValue);
            } catch {
              // A frame that can't be decoded is just skipped.
            } finally {
              busy = false;
            }
          }, 160);
          return;
        }

        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (stopped) return;
        const reader = new BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 160 });
        const controls = await reader.decodeFromConstraints(constraints, video!, (result) => {
          if (result) emit(result.getText());
        });
        if (stopped) controls.stop();
        else stopZxing = () => controls.stop();
      } catch (cause) {
        if (stopped) return;
        const denied = cause instanceof DOMException && (cause.name === "NotAllowedError" || cause.name === "SecurityError");
        setError(denied ? "Camera access was blocked. Allow it in the browser's site settings and try again." : "Couldn't start the camera.");
      }
    }

    void start();
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stopZxing?.();
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    };
  }, []);

  if (error) {
    return (
      <p className="text-destructive text-sm" role="alert">
        {error}
      </p>
    );
  }

  return (
    <div className="bg-muted relative aspect-[4/3] w-full overflow-hidden rounded-lg border">
      <video ref={videoRef} className="size-full object-cover" playsInline muted />
      <div className="pointer-events-none absolute inset-[18%] rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgb(0_0_0/0.25)]" />
    </div>
  );
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>> };
}

function ScanResult({
  tone,
  title,
  name,
  validDate,
  tags,
  message,
}: {
  tone: Tone;
  title: string | null;
  name?: string | null;
  validDate?: string | null;
  tags?: string[];
  message?: string | null;
}) {
  const { box, Icon } = TONE_STYLES[tone];
  return (
    <div
      className={cn("flex items-center gap-4 rounded-lg border p-4", box)}
      role={title ? "status" : "alert"}
      aria-live="polite"
    >
      <Icon className="size-8 shrink-0" />
      <div className="min-w-0">
        {title ? <p className="text-xl font-bold">{title}</p> : null}
        {name ? <p className="text-base font-medium">{name}</p> : null}
        {validDate ? <p className="text-sm tabular-nums">Pass for {validDate}</p> : null}
        {tags?.some((tag) => tag.toLowerCase() === "vip") ? (
          <p className="my-1 inline-block rounded-md bg-warning px-3 py-1 text-2xl font-black uppercase tracking-widest text-warning-foreground">★ VIP pass</p>
        ) : null}
        {tags && tags.filter((tag) => tag.toLowerCase() !== "vip").length > 0 ? (
          <p className="text-base font-bold uppercase tracking-wide">{tags.filter((tag) => tag.toLowerCase() !== "vip").join(" · ")}</p>
        ) : null}
        {message ? <p className="text-sm">{message}</p> : null}
      </div>
    </div>
  );
}
