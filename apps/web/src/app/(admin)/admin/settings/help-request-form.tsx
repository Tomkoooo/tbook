"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FormField, ResultNotice } from "@/components/form-bits";
import { SectionCard } from "@/components/section-card";
import { saveHelpRequestSettingsAction, type SettingsActionResult } from "../settings-actions";

export function HelpRequestForm({ emails }: { emails: string[] }) {
  const [state, action, pending] = useActionState(
    async (_prev: SettingsActionResult | null, formData: FormData) => saveHelpRequestSettingsAction(formData),
    null,
  );
  return (
    <SectionCard title="Segítségkérés" description="Who is e-mailed at once when a hostess taps „Segítség kell” on the check-in screen or a kiosk.">
      <form action={action} className="grid gap-4">
        <FormField label="Recipients" htmlFor="emails" hint="Any number of addresses, one per line or separated by commas. Sent through the organization's SMTP when set up, otherwise the platform's mailer.">
          <Textarea id="emails" name="emails" rows={4} defaultValue={emails.join("\n")} placeholder="onsite@example.com" />
        </FormField>
        <ResultNotice result={state} />
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}
