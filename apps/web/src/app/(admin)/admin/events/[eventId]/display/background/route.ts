import "@/lib/register-modules";
import { revalidatePath } from "next/cache";
import { ActionError } from "@tbook/actions";
import { checkinDisplay } from "@tbook/modules";
import { DISPLAY_BACKGROUND_MAX_BYTES } from "@tbook/services";
import { requireOrgPermission } from "@/lib/admin-auth";
import { jsonError } from "@/lib/product-access-server";

/**
 * The check-in display's background picture (event:write).
 *   GET    → the current upload (console preview)
 *   POST   multipart { file } → stores it (WebP, ≤3840×2160) in the event's module config
 *   DELETE → back to the theme's background
 * A route rather than a server action: a designer's 4K PNG is several MB.
 */

export async function GET(_request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const { organizationId } = await requireOrgPermission("event:write");
    const picture = await checkinDisplay.eventDisplayBackground(organizationId, (await params).eventId);
    if (!picture) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(picture.data), {
      headers: { "Content-Type": picture.contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const { organizationId, userId } = await requireOrgPermission("event:write");
    const { eventId } = await params;
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) throw ActionError.validation("Choose a picture to upload.");
    if (file.size > DISPLAY_BACKGROUND_MAX_BYTES) throw ActionError.validation("The picture can be at most 15 MB.");
    const ref = await checkinDisplay.setDisplayBackground(organizationId, eventId, Buffer.from(await file.arrayBuffer()), userId);
    revalidatePath("/admin/events/[eventId]/display", "page");
    return Response.json({ backgroundImage: ref });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const { organizationId, userId } = await requireOrgPermission("event:write");
    await checkinDisplay.setDisplayBackground(organizationId, (await params).eventId, null, userId);
    revalidatePath("/admin/events/[eventId]/display", "page");
    return Response.json({ backgroundImage: "" });
  } catch (error) {
    return jsonError(error);
  }
}
