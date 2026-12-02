import "@/lib/register-modules";
import type { Metadata } from "next";
import { ensureDbConnection } from "@tbook/db";
import { checkinDisplay } from "@tbook/modules";
import { DisplayScreen } from "@/components/checkin-display/display-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Kivetítő", robots: { index: false, follow: false } };

/** The check-in display on the projector. The link is the access; it polls /api/display/[token]/feed. */
export default async function CheckinDisplayScreenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await ensureDbConnection();
  const display = await checkinDisplay.getDisplay(token);

  if (!display) {
    return (
      <main className="grid min-h-svh place-items-center p-4">
        <p className="text-muted-foreground text-lg">Ez a kivetítő link nem aktív.</p>
      </main>
    );
  }

  return <DisplayScreen token={token} eventName={display.eventName} initialConfig={display.config} />;
}
