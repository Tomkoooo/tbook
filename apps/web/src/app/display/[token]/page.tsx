import "@/lib/register-modules";
import type { Metadata } from "next";
import { ensureDbConnection } from "@tbook/db";
import { checkinDisplay } from "@tbook/modules";
import { DisplayScreen } from "@/components/checkin-display/display-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Kivetítő", robots: { index: false, follow: false } };

/** The check-in display on the projector. The link is the access; it polls /api/display/[token]/feed. `?gate=A` = only entrance A's arrivals. */
export default async function CheckinDisplayScreenPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const rawGate = (await searchParams).gate;
  const gate = (Array.isArray(rawGate) ? rawGate[0] : rawGate)?.trim() || null;
  await ensureDbConnection();
  const display = await checkinDisplay.getDisplay(token);

  if (!display) {
    return (
      <main className="grid min-h-svh place-items-center p-4">
        <p className="text-muted-foreground text-lg">Ez a kivetítő link nem aktív.</p>
      </main>
    );
  }

  return <DisplayScreen token={token} eventName={display.eventName} initialConfig={display.config} gate={gate} />;
}
