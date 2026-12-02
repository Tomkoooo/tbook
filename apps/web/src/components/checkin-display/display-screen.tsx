"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { checkinDisplay } from "@tbook/modules";
import { Button } from "@/components/ui/button";
import styles from "./display-screen.module.css";

type DisplayConfig = checkinDisplay.DisplayConfig;
type Arrival = checkinDisplay.DisplayArrival;
type Feed = checkinDisplay.DisplayFeed;

const POLL_MS = 2000;
/** At most this many greetings wait; older ones are skipped so the screen never lags far behind the door. */
const MAX_BACKLOG = 5;
const COUNT_ANIMATION_MS = 900;

const THEMES: Record<DisplayConfig["theme"], { bg: string; bg2: string; fg: string; muted: string; accent: string; accent2: string }> = {
  mvm: { bg: "#071a45", bg2: "#0d2f78", fg: "#ffffff", muted: "rgba(255,255,255,0.72)", accent: "#00a8e8", accent2: "#7ed957" },
  dark: { bg: "#0b0b10", bg2: "#1c1c28", fg: "#ffffff", muted: "rgba(255,255,255,0.7)", accent: "#f5b800", accent2: "#ff6a3d" },
  light: { bg: "#f6f7fb", bg2: "#dfe6f5", fg: "#0b1220", muted: "rgba(11,18,32,0.65)", accent: "#2563eb", accent2: "#14b8a6" },
};

function themeVars(config: DisplayConfig): CSSProperties {
  const theme = THEMES[config.theme] ?? THEMES["mvm"];
  return {
    "--display-bg": config.backgroundColor || theme.bg,
    "--display-bg2": config.backgroundColor ? `color-mix(in srgb, ${config.backgroundColor} 70%, #ffffff 12%)` : theme.bg2,
    "--display-fg": theme.fg,
    "--display-muted": theme.muted,
    "--display-accent": config.accentColor || theme.accent,
    "--display-accent2": config.accentColor ? `color-mix(in srgb, ${config.accentColor} 60%, #ffffff 40%)` : theme.accent2,
  } as CSSProperties;
}

/** Counts from the shown number to the target with an ease-out, so the counter visibly ticks up. */
function useAnimatedNumber(target: number): number {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);
  useEffect(() => {
    const from = shownRef.current;
    if (from === target) return;
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / COUNT_ANIMATION_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      const value = Math.round(from + (target - from) * eased);
      shownRef.current = value;
      setShown(value);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}

/** Keeps the projector from sleeping while the page is open (where the browser allows it). */
function useWakeLock() {
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<Sentinel> } };
    let sentinel: Sentinel | null = null;
    const request = () => {
      if (document.visibilityState !== "visible" || !nav.wakeLock) return;
      nav.wakeLock
        .request("screen")
        .then((s) => (sentinel = s))
        .catch(() => {});
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      document.removeEventListener("visibilitychange", request);
      sentinel?.release().catch(() => {});
    };
  }, []);
}

const CONFETTI_PIECES = Array.from({ length: 36 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: ((i * 53) % 60) / 100,
  duration: 2.2 + ((i * 29) % 12) / 10,
  rotate: (i * 47) % 360,
  alt: i % 3,
}));

function Confetti() {
  return (
    <div className={styles.confetti} aria-hidden>
      {CONFETTI_PIECES.map((piece, i) => (
        <span
          key={i}
          className={`${styles.piece} ${piece.alt === 1 ? styles.pieceAlt : piece.alt === 2 ? styles.pieceLight : ""}`}
          style={
            {
              "--left": `${piece.left}%`,
              "--delay": `${piece.delay}s`,
              "--duration": `${piece.duration}s`,
              "--rotate": `${piece.rotate}deg`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

export function DisplayScreen({ token, eventName: initialEventName, initialConfig }: { token: string; eventName: string; initialConfig: DisplayConfig }) {
  const [config, setConfig] = useState(initialConfig);
  const [eventName, setEventName] = useState(initialEventName);
  const [count, setCount] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [current, setCurrent] = useState<Arrival | null>(null);
  const [queue, setQueue] = useState<Arrival[]>([]);
  const [offline, setOffline] = useState(false);
  const [closed, setClosed] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const cursor = useRef<string | null>(null);
  const seen = useRef<Set<string>>(new Set());
  const shownCount = useAnimatedNumber(count);
  useWakeLock();

  // Poll the feed; keep the last state through network blips.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const poll = async () => {
      try {
        const query = cursor.current ? `?since=${encodeURIComponent(cursor.current)}` : "";
        const response = await fetch(`/api/display/${encodeURIComponent(token)}/feed${query}`, { cache: "no-store" });
        if (response.status === 404) {
          setClosed(true);
          failures = 0;
        } else if (!response.ok) {
          throw new Error(String(response.status));
        } else {
          const feed = (await response.json()) as Feed;
          failures = 0;
          setClosed(false);
          setOffline(false);
          cursor.current = feed.cursor;
          setCount(feed.count);
          setTotal(feed.total);
          setConfig(feed.config);
          setEventName(feed.eventName);
          const fresh = feed.arrivals.filter((arrival) => !seen.current.has(arrival.id));
          for (const arrival of fresh) seen.current.add(arrival.id);
          if (seen.current.size > 2000) seen.current = new Set([...seen.current].slice(-500));
          if (fresh.length) setQueue((waiting) => [...waiting, ...fresh].slice(-MAX_BACKLOG));
        }
      } catch {
        failures += 1;
        if (failures >= 3) setOffline(true);
      }
      if (!stopped) timer = setTimeout(poll, failures ? Math.min(10_000, POLL_MS * (failures + 1)) : POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [token]);

  // Show the queued greetings one by one.
  useEffect(() => {
    if (current || queue.length === 0) return;
    setCurrent(queue[0]!);
    setQueue((waiting) => waiting.slice(1));
  }, [current, queue]);

  useEffect(() => {
    if (!current) return;
    // A shorter turn when others are waiting, so a busy door doesn't fall behind.
    const seconds = queue.length > 0 ? Math.max(2, Math.ceil(config.greetingSeconds * 0.6)) : config.greetingSeconds;
    const timer = setTimeout(() => setCurrent(null), seconds * 1000);
    return () => clearTimeout(timer);
  }, [current]); // the turn length is fixed when the greeting appears

  // The fullscreen button and status hide when the mouse is still.
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = useCallback(() => {
    setShowControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setShowControls(false), 4000);
  }, []);
  useEffect(() => {
    wake();
    return () => clearTimeout(hideTimer.current);
  }, [wake]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  const vars = useMemo(() => themeVars(config), [config]);
  const headline = config.headline || eventName;
  const greeting = current;

  return (
    <main className={`${styles.screen} ${showControls ? "" : styles.hideCursor}`} style={vars} onMouseMove={wake}>
      <div className={styles.backdrop} aria-hidden>
        <span className={`${styles.blob} ${styles.blobA}`} />
        <span className={`${styles.blob} ${styles.blobB}`} />
        <span className={`${styles.blob} ${styles.blobC}`} />
      </div>

      <header className={styles.header}>
        {config.logoUrl ? (
          // An organizer-set https logo of any size; next/image would need the host allow-listed.
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.logo} src={config.logoUrl} alt="" />
        ) : null}
        <p className={styles.headline}>{headline}</p>
      </header>

      <section className={styles.stage} aria-live="polite">
        {closed ? (
          <p className={styles.notice}>Ez a kivetítő link nem aktív.</p>
        ) : greeting ? (
          <div key={greeting.id} className={`${styles.greeting} ${config.animation === "glow" ? styles.glow : ""}`}>
            <p className={styles.greetingText}>{greeting.greeting}</p>
            {greeting.sub ? <p className={styles.subText}>{greeting.sub}</p> : null}
            {greeting.test ? <p className={styles.testBadge}>Teszt</p> : null}
          </div>
        ) : (
          <div key="idle" className={styles.idle}>
            <p className={styles.idleText}>{headline}</p>
          </div>
        )}
        {greeting && config.animation === "confetti" ? <Confetti key={`c-${greeting.id}`} /> : null}
      </section>

      {config.showCounter && !closed ? (
        <footer className={`${styles.counter} ${greeting ? styles.counterSmall : ""}`}>
          <span key={count} className={styles.counterNumber}>
            {shownCount.toLocaleString("hu-HU")}
            {total !== null ? <span className={styles.counterTotal}> / {total.toLocaleString("hu-HU")}</span> : null}
          </span>
          <span className={styles.counterLabel}>{config.counterLabel}</span>
        </footer>
      ) : null}

      {/* Stays visible while the connection is down, so staff notice without moving the mouse. */}
      {offline ? <span className={styles.status}>Nincs kapcsolat — újrapróbálom…</span> : null}
      <div className={`${styles.controls} ${showControls ? "" : styles.controlsHidden}`}>
        <Button variant="secondary" size="sm" onClick={toggleFullscreen}>
          Teljes képernyő
        </Button>
      </div>
    </main>
  );
}
