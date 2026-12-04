"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Check, LifeBuoy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/notice";

/** After a request went out the button rests this long, so a nervous double tap doesn't flood the team. */
const COOLDOWN_MS = 60_000;

/**
 * Floating "Segítség kell" button for hostesses (check-in screen, kiosk).
 * One tap opens a short confirmation; the on-site team gets an e-mail.
 * `place` is known (the device's Bejárat) → just confirm; empty → the hostess
 * types where she is.
 */
export function HelpRequestButton({
  send,
  place = "",
}: {
  send: (place: string) => Promise<{ ok: boolean; message?: string }>;
  /** Where the hostess is, when the device knows (the set Bejárat). */
  place?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const where = place || typed.trim();

  const submit = () => {
    if (!where) return;
    setError(null);
    startTransition(async () => {
      let result: { ok: boolean; message?: string };
      try {
        result = await send(where);
      } catch {
        result = { ok: false, message: "Nem sikerült. Kérj segítséget szóban." };
      }
      if (!result.ok) {
        setError(result.message ?? "Nem sikerült. Kérj segítséget szóban.");
        return;
      }
      setOpen(false);
      setTyped("");
      setSent(true);
      timer.current = setTimeout(() => setSent(false), COOLDOWN_MS);
    });
  };

  return (
    <>
      <Button
        type="button"
        size="lg"
        variant={sent ? "secondary" : "default"}
        disabled={sent}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="fixed right-4 bottom-4 z-40 h-14 rounded-full px-6 text-base shadow-lg"
      >
        {sent ? <Check /> : <LifeBuoy />}
        {sent ? "Szóltunk nekik" : "Segítség kell"}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Segítség kell?</DialogTitle>
            <DialogDescription>{place ? `A csapat azonnal e-mailt kap: „${place}”.` : "A csapat azonnal e-mailt kap."}</DialogDescription>
          </DialogHeader>
          {place ? null : (
            <Input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder="Hol vagy? pl. A bejárat, 2. terem"
              maxLength={120}
              autoFocus
              aria-label="Hol vagy?"
              onKeyDown={(event) => {
                if (event.key === "Enter") submit();
              }}
            />
          )}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              Mégse
            </Button>
            <Button type="button" disabled={pending || !where} onClick={submit}>
              {pending ? "Küldés…" : "Segítséget kérek"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
