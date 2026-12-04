import { ActionError } from "@tbook/actions";
import { organizationRepository } from "@tbook/db";
import { sendMail, type MailTransporter } from "./mailer";

/**
 * "Segítség kell": a hostess at the check-in door or a feedback kiosk asks
 * the on-site team for help. Nothing is stored — every address the
 * organization listed (settings → Segítségkérés; any number) gets a short
 * e-mail at once: through the org's own SMTP when it has one, otherwise the
 * platform mailer (EMAIL_* env) — see resolveSmtpConfig.
 */

export type HelpRequestSource = "check-in" | "kiosk";

const SOURCE_LABELS: Record<HelpRequestSource, string> = { "check-in": "Beléptetés", kiosk: "Kioszk" };

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export interface HelpRequestInput {
  eventName: string;
  /** Where the hostess is: the device's Bejárat, or what she typed. */
  place: string;
  source: HelpRequestSource;
  /** Who asked, when known (signed-in member). */
  from?: string | null;
}

/** Mails the organization's help recipients. Returns how many addresses were reached. */
export async function sendHelpRequest(organizationId: string, input: HelpRequestInput, transporter?: MailTransporter): Promise<number> {
  const place = input.place.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!place) throw ActionError.validation("Írd le, hol vagy.");
  const org = await organizationRepository.findById(organizationId);
  if (!org) throw ActionError.notFound("Organization not found");
  const recipients = org.settings?.helpRequests?.notifyEmails ?? [];
  if (recipients.length === 0) throw ActionError.validation("Nincs beállítva, kit értesítsünk. Szólj az adminisztrátornak (Beállítások → Segítségkérés).");

  const subject = `Segítség kell: ${place} – ${input.eventName}`;
  const time = new Date().toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Budapest" });
  const html =
    `<p><strong>Segítséget kérnek: ${escapeHtml(place)}</strong></p>` +
    `<p>${escapeHtml(input.eventName)} · ${SOURCE_LABELS[input.source]} · ${time}${input.from ? ` · ${escapeHtml(input.from)}` : ""}</p>`;

  const results = await Promise.allSettled(recipients.map((to) => sendMail(organizationId, { to, subject, html }, transporter)));
  const sent = results.filter((result) => result.status === "fulfilled").length;
  if (sent === 0) {
    console.error("[help request] no e-mail could be sent", results.map((result) => (result.status === "rejected" ? String(result.reason) : "")));
    throw ActionError.validation("Az értesítést nem sikerült elküldeni. Kérj segítséget szóban.");
  }
  return sent;
}
