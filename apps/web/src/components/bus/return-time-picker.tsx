"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/notice";

const TEXT = {
  hu: {
    title: "Visszaindulás ideje",
    missing: "Még nincs kiválasztva! Kérjük, a Budapestre tartó úton jelöld, mikor induljon vissza a busz.",
    chosen: (time: string) => `A busz ${time}-kor indul vissza. Ezt az időpontot látják az utasok.`,
    change: "Módosítható: koppints egy másik időpontra.",
    clear: "Törlés",
  },
  en: {
    title: "Return departure",
    missing: "Not chosen yet. The captain picks it on the way to the venue.",
    chosen: (time: string) => `The bus leaves for home at ${time}. Guests see this time.`,
    change: "Tap another time to change it.",
    clear: "Clear",
  },
} as const;

/**
 * The bus's return departure: one tap on a time saves it. Required for the
 * captain (a warning until set); an organizer may also clear it (`allowClear`).
 * `demo`: the choice stays in this browser tab only.
 */
export function ReturnTimePicker({
  options,
  value,
  onSet,
  lang = "hu",
  allowClear = false,
  demo = false,
}: {
  options: string[];
  value: string;
  onSet: (time: string | null) => Promise<{ ok: boolean; message?: string }>;
  lang?: keyof typeof TEXT;
  allowClear?: boolean;
  demo?: boolean;
}) {
  const t = TEXT[lang];
  const router = useRouter();
  const [current, setCurrent] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // A newer value from the server (another device, the periodic refresh) wins.
  useEffect(() => {
    if (!demo) setCurrent(value);
  }, [value, demo]);
  const shown = current;

  const choose = (time: string | null) => {
    setCurrent(time ?? "");
    if (demo) return;
    startTransition(async () => {
      const result = await onSet(time);
      setError(result.ok ? null : (result.message ?? "Error"));
      if (!result.ok) setCurrent(value);
      router.refresh();
    });
  };

  return (
    <section className="bg-card grid gap-3 rounded-xl border p-4" aria-labelledby="return-time-title">
      <h2 id="return-time-title" className="flex items-center gap-2 text-base font-semibold">
        <Clock className="size-4" /> {t.title}
      </h2>
      {shown ? (
        <Notice tone="success" title={shown}>
          {t.chosen(shown)} {t.change}
        </Notice>
      ) : (
        <Notice tone="warning">{t.missing}</Notice>
      )}
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-7" role="radiogroup" aria-label={t.title}>
        {options.map((time) => (
          <Button
            key={time}
            type="button"
            role="radio"
            aria-checked={shown === time}
            variant={shown === time ? "default" : "outline"}
            disabled={pending}
            onClick={() => (shown === time ? undefined : choose(time))}
            className="tabular-nums"
          >
            {time}
          </Button>
        ))}
        {allowClear && shown ? (
          <Button type="button" variant="ghost" disabled={pending} onClick={() => choose(null)}>
            {t.clear}
          </Button>
        ) : null}
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </section>
  );
}
