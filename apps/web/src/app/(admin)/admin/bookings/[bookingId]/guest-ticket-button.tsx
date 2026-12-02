"use client";

import { useState, useTransition } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sendGuestTicketAction } from "./guest-actions";

/** Sends one guest their own ticket: to their own address, or to one typed here (a guest without one). */
export function GuestTicketButton({ bookingId, attendeeIndex, ownEmail }: { bookingId: string; attendeeIndex: number; ownEmail: string }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(ownEmail);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid justify-items-end gap-1">
      {open ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="guest@example.com" className="h-8 w-56" aria-label="Send the ticket to" />
          <Button
            size="sm"
            disabled={pending || !to.trim()}
            onClick={() =>
              start(async () => {
                const result = await sendGuestTicketAction(bookingId, attendeeIndex, to);
                setMessage(result.message ?? null);
                if (result.ok) setOpen(false);
              })
            }
          >
            <Send /> Send
          </Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          <Send /> Send ticket…
        </Button>
      )}
      {message ? <p className="text-muted-foreground text-xs">{message}</p> : null}
    </div>
  );
}
