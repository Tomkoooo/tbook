import { headers } from "next/headers";

function fromHeaders(h: Pick<Headers, "get">): string {
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * The console's absolute base URL: NEXT_PUBLIC_APP_URL, else the request's
 * host (from `request` when given, so route handlers don't need next/headers).
 */
export async function appBaseUrl(request?: Request): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return fromHeaders(request ? request.headers : await headers());
}
