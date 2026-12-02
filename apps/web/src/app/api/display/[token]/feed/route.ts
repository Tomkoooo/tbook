import "@/lib/register-modules";
import { NextResponse, type NextRequest } from "next/server";
import { ensureDbConnection } from "@tbook/db";
import { checkinDisplay } from "@tbook/modules";
import { allowPublicAction } from "@/lib/public-rate-limit";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * What an open check-in display polls (every ~2 s): the count of guests
 * checked in and the new arrivals as ready greeting text (`?gate=` = only
 * that entrance's; `?cloud=1` = also the names checked in so far). The
 * token in the path is the access. Several screens at a venue share one address, so the
 * limit is generous.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await allowPublicAction("display", 300))) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: NO_STORE });
  try {
    await ensureDbConnection();
    const query = request.nextUrl.searchParams;
    const feed = await checkinDisplay.displayFeed(token, query.get("since"), { gate: query.get("gate"), cloud: query.get("cloud") === "1" });
    if (!feed) return NextResponse.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
    return NextResponse.json(feed, { headers: NO_STORE });
  } catch (error) {
    console.error("[display feed]", error);
    return NextResponse.json({ error: "server_error" }, { status: 500, headers: NO_STORE });
  }
}
