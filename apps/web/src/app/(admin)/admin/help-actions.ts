"use server";

import { ActionError } from "@tbook/actions";
import { eventRepository } from "@tbook/db";
import { sendHelpRequest, type HelpRequestSource } from "@tbook/services";
import { getSessionUser, requireOrgPermission } from "@/lib/admin-auth";

/**
 * "Segítség kell" from a signed-in hostess: the check-in screen (voucher:scan)
 * or the staff kiosk screen (feedback:kiosk). Re-checks the permission and
 * that the event belongs to the organization; mails the org's help recipients.
 */
export async function requestHelpAction(eventId: string, place: string, source: HelpRequestSource): Promise<{ ok: boolean; message?: string }> {
  try {
    const { organizationId } = await requireOrgPermission(source === "kiosk" ? "feedback:kiosk" : "voucher:scan");
    const event = /^[0-9a-f]{24}$/i.test(eventId) ? await eventRepository.findById(eventId) : null;
    if (!event || String(event.organizationId) !== organizationId) return { ok: false, message: "Ismeretlen esemény." };
    const user = await getSessionUser();
    await sendHelpRequest(organizationId, { eventName: event.name, place, source, from: user?.email ?? null });
    return { ok: true, message: "Szóltunk a csapatnak, jönnek." };
  } catch (error) {
    if (error instanceof ActionError) return { ok: false, message: error.message };
    console.error("[help request]", error);
    return { ok: false, message: "Nem sikerült. Kérj segítséget szóban." };
  }
}
