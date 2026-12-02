"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@tbook/actions";
import { checkinDisplay } from "@tbook/modules";
import { requireOrgPermission } from "@/lib/admin-auth";

/** The check-in display link, behind event:write. */

export interface DisplayActionResult {
  ok: boolean;
  message?: string;
  displayUrl?: string;
  /** PNG data URL of the link's QR code. */
  displayQr?: string;
}

function fail(error: unknown, label: string): DisplayActionResult {
  if (error instanceof ActionError) return { ok: false, message: error.message };
  console.error(`[${label}]`, error);
  return { ok: false, message: "Something went wrong. Please try again." };
}

export async function issueDisplayLinkAction(eventId: string): Promise<DisplayActionResult> {
  try {
    const { organizationId, userId } = await requireOrgPermission("event:write");
    const displayUrl = await checkinDisplay.issueDisplayToken(organizationId, eventId, userId);
    const displayQr = await checkinDisplay.displayQrDataUrl(displayUrl);
    revalidatePath("/admin/events/[eventId]/display", "page");
    return { ok: true, displayUrl, displayQr, message: "New display link created. A link made before no longer works." };
  } catch (error) {
    return fail(error, "issueDisplayLinkAction");
  }
}

export async function sendTestGreetingAction(eventId: string, name: string): Promise<DisplayActionResult> {
  try {
    const { organizationId } = await requireOrgPermission("event:write");
    await checkinDisplay.sendTestGreeting(organizationId, eventId, name);
    return { ok: true, message: "Sent. Open displays show it within a few seconds." };
  } catch (error) {
    return fail(error, "sendTestGreetingAction");
  }
}
