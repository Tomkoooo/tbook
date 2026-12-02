import "@/lib/register-modules";
import { ensureDbConnection } from "@tbook/db";
import { checkinDisplay } from "@tbook/modules";

export const dynamic = "force-dynamic";

/**
 * The check-in display's uploaded background picture. The token in the path
 * is the access; the screen adds `?v=<hash>` so a new upload is a new URL
 * and the TV may keep the picture cached meanwhile.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await ensureDbConnection();
  const picture = await checkinDisplay.displayBackground(token);
  if (!picture) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(picture.data), {
    headers: {
      "Content-Type": picture.contentType,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
