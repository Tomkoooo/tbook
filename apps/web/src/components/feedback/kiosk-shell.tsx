"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { LogOut, Maximize, Minimize } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HelpRequestButton } from "@/components/help-request-button";

type FullscreenDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type FullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => void };

function fullscreenElement(): Element | null {
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

/** Browser full screen for the whole page (iPad Safari still needs the webkit name). Must run inside a tap/click. */
export function enterFullscreen(): void {
  if (fullscreenElement()) return;
  const root = document.documentElement as FullscreenElement;
  try {
    if (root.requestFullscreen) void root.requestFullscreen().catch(() => {});
    else root.webkitRequestFullscreen?.();
  } catch {
    // Not allowed here (e.g. iPhone Safari): the kiosk still covers the console.
  }
}

function exitFullscreen(): void {
  const doc = document as FullscreenDocument;
  if (!fullscreenElement()) return;
  try {
    if (doc.exitFullscreen) void doc.exitFullscreen().catch(() => {});
    else doc.webkitExitFullscreen?.();
  } catch {
    // Already left.
  }
}

/** "Start kiosk": switches the tablet to full screen in the same tap, then opens the kiosk. */
export function StartKioskButton({ href, children }: { href: string; children: ReactNode }) {
  const router = useRouter();
  return (
    <Button
      onClick={() => {
        enterFullscreen();
        router.push(href);
      }}
    >
      {children}
    </Button>
  );
}

/**
 * The kiosk screen: covers the whole window (no console sidebar or header a
 * guest could tap into), with a small corner toolbar for the hostess —
 * full screen on/off, and Exit, which needs a second tap within 3 s so a
 * guest doesn't leave the kiosk by accident.
 */
export function KioskShell({ exitHref, requestHelp, children }: { exitHref?: string; requestHelp?: (place: string) => Promise<{ ok: boolean; message?: string }>; children: ReactNode }) {
  const router = useRouter();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [armedExit, setArmedExit] = useState(false);
  const disarm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(fullscreenElement()));
    sync();
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
      clearTimeout(disarm.current);
    };
  }, []);

  const onExit = () => {
    if (!exitHref) return;
    if (!armedExit) {
      setArmedExit(true);
      clearTimeout(disarm.current);
      disarm.current = setTimeout(() => setArmedExit(false), 3000);
      return;
    }
    exitFullscreen();
    router.push(exitHref);
  };

  return (
    <div className="bg-background fixed inset-0 z-50 overflow-y-auto">
      <div className="fixed top-2 right-2 z-10 flex gap-1 opacity-60 transition-opacity hover:opacity-100">
        <Button type="button" variant="ghost" size="sm" onClick={isFullscreen ? exitFullscreen : enterFullscreen} aria-label={isFullscreen ? "Exit full screen" : "Full screen"}>
          {isFullscreen ? <Minimize /> : <Maximize />}
          <span className="sr-only sm:not-sr-only">{isFullscreen ? "Exit full screen" : "Full screen"}</span>
        </Button>
        {exitHref ? (
          <Button type="button" variant={armedExit ? "destructive" : "ghost"} size="sm" onClick={onExit}>
            <LogOut />
            {armedExit ? "Tap again to exit" : <span className="sr-only sm:not-sr-only">Exit kiosk</span>}
          </Button>
        ) : null}
      </div>
      {children}
      {requestHelp ? <HelpRequestButton send={requestHelp} /> : null}
    </div>
  );
}
