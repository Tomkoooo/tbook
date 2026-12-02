"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, ImageUp, MonitorPlay, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField, ResultNotice } from "@/components/form-bits";
import { Notice } from "@/components/notice";
import { issueDisplayLinkAction, sendTestGreetingAction, type DisplayActionResult } from "./actions";

/** Create / replace the display link (shown once, with a QR code) and send a test greeting to open screens. */
export function DisplayLinkPanel({ eventId, hint }: { eventId: string; hint: string }) {
  const [result, setResult] = useState<DisplayActionResult | null>(null);
  const [hasLink, setHasLink] = useState(Boolean(hint));
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-sm">
        {hasLink
          ? hint
            ? `A display link exists (…${hint}). Creating a new one switches the old one off: open the new link on the projector.`
            : "A display link exists. Creating a new one switches the old one off."
          : "No display link yet. Create one and open it on the computer connected to the projector. No sign-in is needed: the link is the access, so share it only with the people running the screen."}
      </p>
      {result?.displayUrl ? (
        <Notice tone="success" title="Open this on the projector (shown once, save it now)">
          <div className="grid gap-3">
            <span className="font-mono break-all">{result.displayUrl}</span>
            {result.displayQr ? (
              // A data: URL generated on the server; next/image adds nothing here.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={result.displayQr} alt="QR code of the display link" className="bg-card size-48 rounded-md border p-2" />
            ) : null}
            <div>
              <Button asChild variant="outline">
                <a href={result.displayUrl} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open the display
                </a>
              </Button>
            </div>
            {result.gateLinks?.length ? (
              <div className="grid gap-3">
                <p className="text-sm font-medium">One screen per entrance (each shows only its own arrivals):</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  {result.gateLinks.map((link) => (
                    <div key={link.gate} className="bg-card grid gap-2 rounded-md border p-3">
                      <p className="font-semibold">Bejárat {link.gate}</p>
                      <span className="font-mono text-xs break-all">{link.url}</span>
                      {/* A data: URL generated on the server; next/image adds nothing here. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={link.qr} alt={`QR code of the entrance ${link.gate} display link`} className="size-40 rounded-md border bg-white p-2" />
                      <div>
                        <Button asChild variant="outline" size="sm">
                          <a href={link.url} target="_blank" rel="noreferrer">
                            <ExternalLink /> Open
                          </a>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </Notice>
      ) : result && !result.ok ? (
        <Notice tone="danger">{result.message}</Notice>
      ) : null}
      <div>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const next = await issueDisplayLinkAction(eventId);
              setResult(next);
              if (next.ok) setHasLink(true);
            })
          }
        >
          <MonitorPlay /> {hasLink ? "Create a new display link" : "Create display link"}
        </Button>
      </div>
    </div>
  );
}

export function TestGreetingPanel({ eventId }: { eventId: string }) {
  const [name, setName] = useState("Teszt Elek");
  const [result, setResult] = useState<DisplayActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-3">
      <FormField label="Sample name" htmlFor="display-test-name" hint="Shown once on every open display with the current settings. No guest is checked in and the counter does not change.">
        <Input id="display-test-name" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
      </FormField>
      <ResultNotice result={result} />
      <div>
        <Button disabled={pending} onClick={() => start(async () => setResult(await sendTestGreetingAction(eventId, name)))}>
          Send a test greeting
        </Button>
      </div>
    </div>
  );
}

/** Upload / replace / remove the display's background picture (stored as WebP in the blob store, kept in the module settings). */
export function BackgroundPanel({ eventId, hasUpload, external }: { eventId: string; hasUpload: boolean; external: string }) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<DisplayActionResult | null>(null);
  const [version, setVersion] = useState(0);
  const [pending, start] = useTransition();
  const endpoint = `/admin/events/${eventId}/display/background`;

  const send = (init: RequestInit, done: string) =>
    start(async () => {
      const response = await fetch(endpoint, init);
      if (response.ok) {
        setResult({ ok: true, message: done });
        setVersion((value) => value + 1);
        router.refresh();
      } else {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        setResult({ ok: false, message: body?.error?.message ?? "Upload failed. Please try again." });
      }
    });

  return (
    <div className="grid gap-3">
      {hasUpload ? (
        // The console's own preview route (org-checked); the version busts the cache after an upload.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`${endpoint}?v=${version}`} alt="Current display background" className="aspect-video w-full max-w-xl rounded-md border object-cover" />
      ) : (
        <p className="text-muted-foreground text-sm">
          {external ? `A linked picture is set (${external}).` : "No picture: the display uses its theme's moving background."} Upload a 16:9 picture (e.g. 3840×2160, PNG or JPG, at most 15 MB). It is
          stored as an optimised WebP and fills the screen on a 4K and a 1080p TV alike.
        </p>
      )}
      <ResultNotice result={result} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={() => fileInput.current?.click()}>
          <ImageUp /> {pending ? "Uploading…" : hasUpload ? "Replace picture" : "Upload picture"}
        </Button>
        {hasUpload || external ? (
          <Button type="button" variant="ghost" disabled={pending} onClick={() => send({ method: "DELETE" }, "Picture removed. Open displays switch back within a few seconds.")}>
            <Trash2 /> Remove
          </Button>
        ) : null}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const body = new FormData();
          body.set("file", file);
          send({ method: "POST", body }, "Picture saved. Open displays show it within a few seconds.");
        }}
      />
    </div>
  );
}
