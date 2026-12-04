"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { checkinDisplay } from "@tbook/modules";
import { Button } from "@/components/ui/button";
import { cloudSize, scatterRank } from "@/lib/display-cloud";
import styles from "./display-screen.module.css";

type DisplayConfig = checkinDisplay.DisplayConfig;
type Arrival = checkinDisplay.DisplayArrival;
type Feed = checkinDisplay.DisplayFeed;
type CloudName = checkinDisplay.CloudName;

const POLL_MS = 2000;
/** At most this many greetings wait; older ones are skipped so the screen never lags far behind the door. */
const MAX_BACKLOG = 5;
const COUNT_ANIMATION_MS = 900;
/** The cloud is re-read now and then, so an undone check-in leaves it and a missed one joins. */
const CLOUD_REFRESH_MS = 5 * 60 * 1000;
const CLOUD_LIMIT = 1500;
/** The same guest is not greeted again within this time. */
const REPEAT_GREETING_MS = 60_000;
/** How long the big name takes to fly into its place in the cloud. */
const LAND_MS = 1400;

const THEMES: Record<DisplayConfig["theme"], { bg: string; bg2: string; fg: string; muted: string; accent: string; accent2: string }> = {
  mvm: { bg: "#071a45", bg2: "#0d2f78", fg: "#ffffff", muted: "rgba(255,255,255,0.72)", accent: "#00a8e8", accent2: "#7ed957" },
  dark: { bg: "#0b0b10", bg2: "#1c1c28", fg: "#ffffff", muted: "rgba(255,255,255,0.7)", accent: "#f5b800", accent2: "#ff6a3d" },
  light: { bg: "#f6f7fb", bg2: "#dfe6f5", fg: "#0b1220", muted: "rgba(11,18,32,0.65)", accent: "#2563eb", accent2: "#14b8a6" },
};

/** Whether a hex colour is dark (so a light veil sets it off). */
function isDark(hex: string): boolean {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? [...value].map((c) => c + c).join("") : value;
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.5;
}

function themeVars(config: DisplayConfig): CSSProperties {
  const theme = THEMES[config.theme] ?? THEMES["mvm"];
  const name = config.nameColor || theme.fg;
  return {
    "--display-bg": config.backgroundColor || theme.bg,
    "--display-bg2": config.backgroundColor ? `color-mix(in srgb, ${config.backgroundColor} 70%, #ffffff 12%)` : theme.bg2,
    "--display-fg": theme.fg,
    "--display-muted": theme.muted,
    "--display-accent": config.accentColor || theme.accent,
    "--display-accent2": config.accentColor ? `color-mix(in srgb, ${config.accentColor} 60%, #ffffff 40%)` : theme.accent2,
    "--display-name": name,
    // Behind the big name over the cloud: light behind a dark name, dark behind a light one.
    "--display-veil": isDark(name) ? "rgb(255 255 255 / 0.72)" : "rgb(0 0 0 / 0.5)",
    "--display-headline": config.headlineColor || (config.nameCloud ? theme.fg : theme.muted),
    "--display-cloud": config.cloudColor || config.nameColor || theme.fg,
  } as CSSProperties;
}

const reducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** The background picture's address: an upload goes through the screen's token-gated route. */
function backgroundUrl(token: string, image: string): string {
  const upload = /^\/media\/([a-f0-9]{64})\.\w+$/.exec(image);
  if (upload) return `/api/display/${encodeURIComponent(token)}/background?v=${upload[1]}`;
  return /^https:\/\//i.test(image) ? image : "";
}

/** "Üdvözlünk az MVM | Hálózatok Ünnepén!" → two lines. */
function HeadlineText({ text }: { text: string }) {
  const lines = text
    .split("|")
    .map((line) => line.trim())
    .filter(Boolean);
  return (
    <>
      {lines.map((line, i) => (
        <span key={i} className={styles.headlineLine}>
          {line}
        </span>
      ))}
    </>
  );
}

/** Tracks an element's size (the cloud's area). */
function useElementSize<T extends HTMLElement>(): [React.RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize((previous) => (Math.abs(previous.width - width) < 1 && Math.abs(previous.height - height) < 1 ? previous : { width, height }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

/**
 * Everyone already in, small, behind the greeting. One font size for all
 * (see lib/display-cloud.ts); names scattered in a stable order so a new one
 * lands somewhere in the middle; older names fainter. The name being greeted
 * keeps its place but stays invisible until the big name has flown into it.
 */
const NameCloud = memo(function NameCloud({
  names,
  hiddenId,
  dim,
  cloudRef,
  size,
}: {
  names: CloudName[];
  hiddenId: string | null;
  dim: boolean;
  cloudRef: React.RefObject<HTMLDivElement | null>;
  size: { width: number; height: number };
}) {
  // Measured only after mount (size is 0 until then), so the server and the first client render agree.
  const vmin = size.width > 0 ? Math.min(window.innerWidth, window.innerHeight) : 1080;
  const layout = useMemo(() => {
    const { fontPx, visible } = cloudSize({ width: size.width, height: size.height, lengths: names.map((entry) => entry.name.length), minPx: vmin * 0.0085, maxPx: vmin * 0.034 });
    const shown = names.slice(names.length - visible);
    const age = new Map(shown.map((entry, i) => [entry.id, shown.length > 1 ? i / (shown.length - 1) : 1]));
    const scattered = [...shown].sort((a, b) => scatterRank(a.id) - scatterRank(b.id));
    return { fontPx, scattered, age };
  }, [names, size.width, size.height, vmin]);
  return (
    <div ref={cloudRef} className={`${styles.cloud} ${dim ? styles.cloudDim : ""}`} style={{ fontSize: `${layout.fontPx}px` } as CSSProperties} aria-hidden>
      {layout.scattered.map((entry) => (
        <span
          key={entry.id}
          data-cloud-id={entry.id}
          className={`${styles.cloudName} ${entry.id === hiddenId ? styles.cloudNameHidden : ""}`}
          style={{ opacity: entry.id === hiddenId ? 0 : 0.42 + 0.53 * (layout.age.get(entry.id) ?? 1) } as CSSProperties}
        >
          {entry.name}
        </span>
      ))}
    </div>
  );
});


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

export function DisplayScreen({
  token,
  eventName: initialEventName,
  initialConfig,
  gate: requestedGate,
}: {
  token: string;
  eventName: string;
  initialConfig: DisplayConfig;
  /** `?gate=` of the link: this screen shows only that entrance's arrivals. */
  gate: string | null;
}) {
  const [config, setConfig] = useState(initialConfig);
  const [eventName, setEventName] = useState(initialEventName);
  const [gate, setGate] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [current, setCurrent] = useState<Arrival | null>(null);
  const [queue, setQueue] = useState<Arrival[]>([]);
  const [cloud, setCloud] = useState<CloudName[]>([]);
  const [landing, setLanding] = useState(false);
  const [offline, setOffline] = useState(false);
  const [closed, setClosed] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const cursor = useRef<string | null>(null);
  const seen = useRef<Set<string>>(new Set());
  const greeted = useRef<Map<string, number>>(new Map());
  const configRef = useRef(config);
  configRef.current = config;
  const greetingRef = useRef<HTMLDivElement>(null);
  const greetingTextRef = useRef<HTMLParagraphElement>(null);
  const [cloudRef, cloudArea] = useElementSize<HTMLDivElement>();
  const shownCount = useAnimatedNumber(count);
  useWakeLock();

  const addToCloud = useCallback((entries: CloudName[]) => {
    const fresh = entries.filter((entry) => entry.name);
    if (!fresh.length) return;
    setCloud((names) => {
      const have = new Set(names.map((entry) => entry.id));
      const added = fresh.filter((entry) => !have.has(entry.id));
      return added.length ? [...names, ...added].slice(-CLOUD_LIMIT) : names;
    });
  }, []);

  // The TV remembers the names (up to CLOUD_LIMIT, hundreds is fine): a reloaded or offline screen shows them at once; the server's list replaces them as soon as it answers.
  const storageKey = `tbook.display.cloud.${token.slice(-8)}.${requestedGate ?? ""}`;
  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]") as CloudName[];
      if (Array.isArray(stored)) setCloud((names) => (names.length ? names : stored.filter((e) => e && typeof e.id === "string" && typeof e.name === "string").slice(-CLOUD_LIMIT)));
    } catch {
      // No storage (private mode) or damaged data: the server's list is enough.
    }
  }, [storageKey]);
  useEffect(() => {
    if (cloud.length === 0) return;
    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(cloud.slice(-CLOUD_LIMIT)));
      } catch {
        // Full or unavailable: skip.
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [cloud, storageKey]);

  // Poll the feed; keep the last state through network blips.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let cloudAt = 0;
    const poll = async () => {
      try {
        const query = new URLSearchParams();
        if (cursor.current) query.set("since", cursor.current);
        if (requestedGate) query.set("gate", requestedGate);
        const wantCloud = Date.now() - cloudAt > CLOUD_REFRESH_MS;
        if (wantCloud) query.set("cloud", "1");
        const response = await fetch(`/api/display/${encodeURIComponent(token)}/feed?${query.toString()}`, { cache: "no-store" });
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
          setGate(feed.gate);
          if (wantCloud) {
            cloudAt = Date.now();
            // The server's list is the truth; names still waiting for their greeting join when it starts.
            if (feed.cloud) setCloud(feed.cloud.slice(-CLOUD_LIMIT));
          }
          // The same guest read twice (a double scan, a rehearsal ticket) is greeted once.
          const now = Date.now();
          const fresh = feed.arrivals.filter((arrival) => {
            if (seen.current.has(arrival.id)) return false;
            seen.current.add(arrival.id);
            if (now - (greeted.current.get(arrival.key) ?? 0) < REPEAT_GREETING_MS) return false;
            greeted.current.set(arrival.key, now);
            return true;
          });
          if (greeted.current.size > 500) greeted.current = new Map([...greeted.current].slice(-200));
          if (seen.current.size > 2000) seen.current = new Set([...seen.current].slice(-500));
          if (fresh.length) {
            setQueue((waiting) => {
              const all = [...waiting, ...fresh];
              // Skipped greetings (a burst at the door) still join the cloud.
              const skipped = all.slice(0, Math.max(0, all.length - MAX_BACKLOG));
              if (skipped.length) addToCloud(skipped.map((arrival) => ({ id: arrival.key, name: arrival.name })));
              return all.slice(-MAX_BACKLOG);
            });
          }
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
  }, [token, requestedGate, addToCloud]);

  // Show the queued greetings one by one; each takes its (hidden) place in the cloud as it starts.
  useEffect(() => {
    if (current || queue.length === 0) return;
    const next = queue[0]!;
    setCurrent(next);
    setQueue((waiting) => waiting.slice(1));
    if (configRef.current.nameCloud) addToCloud([{ id: next.key, name: next.name }]);
  }, [current, queue, addToCloud]);

  useEffect(() => {
    if (!current) return;
    setLanding(false);
    // A shorter turn when others are waiting, so a busy door doesn't fall behind.
    const seconds = queue.length > 0 ? Math.max(2, Math.ceil(config.greetingSeconds * 0.6)) : config.greetingSeconds;
    let animation: Animation | undefined;
    const timer = setTimeout(() => {
      // "Kúszik": the big name shrinks and flies into its place in the cloud, then the next one comes.
      const box = greetingRef.current;
      const text = greetingTextRef.current;
      const target = cloudRef.current?.querySelector<HTMLElement>(`[data-cloud-id="${CSS.escape(current.key)}"]`);
      if (!configRef.current.nameCloud || !box || !text || !target || reducedMotion() || typeof box.animate !== "function") {
        setCurrent(null);
        return;
      }
      const to = target.getBoundingClientRect();
      const from = text.getBoundingClientRect();
      const frame = box.getBoundingClientRect();
      const scale = Number.parseFloat(getComputedStyle(target).fontSize) / Number.parseFloat(getComputedStyle(text).fontSize) || 0.1;
      box.style.transformOrigin = `${from.left + from.width / 2 - frame.left}px ${from.top + from.height / 2 - frame.top}px`;
      const dx = to.left + to.width / 2 - (from.left + from.width / 2);
      const dy = to.top + to.height / 2 - (from.top + from.height / 2);
      setLanding(true);
      animation = box.animate(
        [
          { transform: "none", opacity: 1 },
          { transform: `translate(${dx * 0.15}px, ${dy * 0.15}px) scale(${Math.max(scale, 0.6)})`, opacity: 1, offset: 0.35 },
          { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.85 },
        ],
        { duration: LAND_MS, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "forwards" },
      );
      animation.onfinish = () => setCurrent(null);
    }, seconds * 1000);
    return () => {
      clearTimeout(timer);
      animation?.cancel();
    };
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

  const chooseGate = (value: string | null) => {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set("gate", value);
    else url.searchParams.delete("gate");
    window.location.assign(url.toString());
  };

  const vars = useMemo(() => themeVars(config), [config]);
  const headline = config.headline || eventName;
  const greeting = current;
  const picture = config.backgroundImage ? backgroundUrl(token, config.backgroundImage) : "";
  const withCloud = config.nameCloud && !closed;

  return (
    <main className={`${styles.screen} ${showControls ? "" : styles.hideCursor}`} style={vars} onMouseMove={wake}>
      {picture ? (
        <div className={styles.picture} style={{ backgroundImage: `url("${encodeURI(picture)}")` } as CSSProperties} aria-hidden />
      ) : (
        <div className={styles.backdrop} aria-hidden>
          <span className={`${styles.blob} ${styles.blobA}`} />
          <span className={`${styles.blob} ${styles.blobB}`} />
          <span className={`${styles.blob} ${styles.blobC}`} />
        </div>
      )}

      <header className={`${styles.header} ${withCloud ? styles.headerLarge : ""}`}>
        {config.logoUrl ? (
          // An organizer-set https logo of any size; next/image would need the host allow-listed.
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.logo} src={config.logoUrl} alt="" />
        ) : null}
        <p className={styles.headline}>
          <HeadlineText text={headline} />
        </p>
      </header>

      {withCloud ? <NameCloud names={cloud} hiddenId={greeting?.key ?? null} dim={Boolean(greeting) && !landing} cloudRef={cloudRef} size={cloudArea} /> : null}

      <section className={styles.stage} aria-live="polite">
        {withCloud && greeting ? <div className={`${styles.veil} ${landing ? styles.veilOff : ""}`} aria-hidden /> : null}
        {closed ? (
          <p className={styles.notice}>Ez a kivetítő link nem aktív.</p>
        ) : greeting ? (
          <div ref={greetingRef} key={greeting.id} className={`${styles.greeting} ${config.animation === "glow" ? styles.glow : ""} ${landing ? styles.greetingLanding : ""}`}>
            <p ref={greetingTextRef} className={`${styles.greetingText} ${config.nameColor ? styles.greetingSolid : ""}`}>
              {greeting.greeting}
            </p>
            {greeting.sub ? <p className={styles.subText}>{greeting.sub}</p> : null}
          </div>
        ) : withCloud ? null : (
          <div key="idle" className={styles.idle}>
            <p className={styles.idleText}>
              <HeadlineText text={headline} />
            </p>
          </div>
        )}
        {greeting && !landing && config.animation === "confetti" ? <Confetti key={`c-${greeting.id}`} /> : null}
      </section>

      {config.showCounter && !closed ? (
        <footer className={`${styles.counter} ${greeting || withCloud ? styles.counterSmall : ""}`}>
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
        {config.gates.length > 0 ? (
          <>
            <span className={styles.gateLabel}>{gate ? `Bejárat: ${gate}` : "Minden bejárat"}</span>
            {config.gates.map((value) => (
              <Button key={value} variant={gate === value ? "default" : "secondary"} size="sm" onClick={() => chooseGate(value)}>
                {value}
              </Button>
            ))}
            {gate ? (
              <Button variant="secondary" size="sm" onClick={() => chooseGate(null)}>
                Mind
              </Button>
            ) : null}
          </>
        ) : null}
        <Button variant="secondary" size="sm" onClick={toggleFullscreen}>
          Teljes képernyő
        </Button>
      </div>
    </main>
  );
}
