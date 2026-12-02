"use client";

import { useState, useTransition } from "react";
import { ExternalLink, MonitorPlay } from "lucide-react";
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
