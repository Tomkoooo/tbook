import "@/lib/register-modules";
import type { Metadata } from "next";
import { ActionError } from "@tbook/actions";
import { ensureDbConnection } from "@tbook/db";
import { sendHelpRequest } from "@tbook/services";
import { feedback } from "@tbook/modules";
import { KioskShell } from "@/components/feedback/kiosk-shell";
import { SurveyForm, type SurveyFormAnswer } from "@/components/feedback/survey-form";
import { allowPublicAction } from "@/lib/public-rate-limit";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Értékelés", robots: { index: false, follow: false } };

/**
 * The venue tablet (or a hostess's tablet carried round the guests):
 * anonymous answers, resets after each one. The link is the access;
 * `?test=1` stores test answers (left out of results and exports).
 */
export default async function KioskPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ test?: string }> }) {
  const { token } = await params;
  const testMode = (await searchParams).test === "1";
  await ensureDbConnection();
  const survey = await feedback.getKiosk(token);

  if (!survey) {
    return (
      <main className="grid min-h-svh place-items-center p-4">
        <p className="text-muted-foreground text-lg">Ez a kioszk link nem aktív.</p>
      </main>
    );
  }

  async function submit(answers: Record<string, SurveyFormAnswer>, _code: string, meta: { clientId: string }) {
    "use server";
    try {
      // A shared tablet sends from one address; allow a busy queue.
      if (!(await allowPublicAction("kiosk", 120))) return { ok: false, message: "Egy pillanat, próbáld újra." };
      await ensureDbConnection();
      await feedback.submitKiosk(token, answers, { clientId: meta?.clientId, test: testMode });
      return { ok: true };
    } catch (error) {
      if (error instanceof ActionError) return { ok: false, message: error.message };
      console.error("[kiosk submit]", error);
      return { ok: false, message: "Valami hiba történt. Próbáld újra." };
    }
  }

  async function requestHelp(place: string) {
    "use server";
    try {
      if (!(await allowPublicAction("kiosk-help", 6))) return { ok: false, message: "Egy pillanat, próbáld újra." };
      await ensureDbConnection();
      const context = await feedback.getKioskHelpContext(token);
      if (!context) return { ok: false, message: "Ez a kioszk link nem aktív." };
      await sendHelpRequest(context.organizationId, { eventName: context.eventName, place, source: "kiosk" });
      return { ok: true };
    } catch (error) {
      if (error instanceof ActionError) return { ok: false, message: error.message };
      console.error("[kiosk help]", error);
      return { ok: false, message: "Nem sikerült. Kérj segítséget szóban." };
    }
  }

  return (
    <KioskShell requestHelp={requestHelp}>
      <main className="mx-auto grid min-h-svh max-w-3xl content-center gap-8 p-6">
        <header className="grid gap-2 text-center">
          <p className="text-muted-foreground text-lg">{survey.eventName}</p>
          <h1 className="text-4xl font-semibold">{survey.title}</h1>
          {survey.intro ? <p className="text-muted-foreground text-xl whitespace-pre-line">{survey.intro}</p> : null}
        </header>
        <SurveyForm
          questions={survey.questions}
          ratingMax={survey.ratingMax}
          mode="kiosk"
          needsCode={false}
          thankYou={survey.thankYou}
          submit={submit}
          storageKey={survey.id}
          testMode={testMode}
        />
      </main>
    </KioskShell>
  );
}
