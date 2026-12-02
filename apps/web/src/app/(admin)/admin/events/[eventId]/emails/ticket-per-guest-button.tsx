"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResultNotice } from "@/components/form-bits";
import { eventPath } from "@/lib/event-routes";
import { ensureTicketPerGuestEmailAction, type EmailActionResult } from "@/app/(admin)/admin/email-actions";

/** Creates the "voucher to every guest" e-mail from the preset (or opens it); the send itself happens on the e-mail's page. */
export function TicketPerGuestButton({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [result, setResult] = useState<EmailActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="grid gap-3">
      <div>
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const outcome = await ensureTicketPerGuestEmailAction(eventId);
              if (outcome.ok && outcome.id) router.push(eventPath(eventId, "emails", outcome.id));
              else setResult(outcome);
            })
          }
        >
          <Ticket /> Set up the voucher e-mail…
        </Button>
      </div>
      <ResultNotice result={result} />
    </div>
  );
}
