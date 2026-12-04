"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/**
 * Last-resort boundary: a client-side error (often a page left open across a
 * deploy) shows a plain reload button instead of a blank "Application error".
 */
export default function GlobalRouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app error]", error);
  }, [error]);
  return (
    <main className="grid min-h-svh place-items-center p-6">
      <div className="grid max-w-md gap-4 text-center">
        <h1 className="text-2xl font-semibold">Valami elromlott</h1>
        <p className="text-muted-foreground">Lehet, hogy új verzió érkezett. Töltsd újra az oldalt; ha így sem megy, szólj az adminisztrátornak.</p>
        <div className="flex justify-center gap-2">
          <Button onClick={() => window.location.reload()}>Újratöltés</Button>
          <Button variant="outline" onClick={reset}>
            Újra
          </Button>
        </div>
      </div>
    </main>
  );
}
