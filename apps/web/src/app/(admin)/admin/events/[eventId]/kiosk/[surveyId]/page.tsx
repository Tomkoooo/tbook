import { notFound } from "next/navigation";
import { ActionError } from "@tbook/actions";
import { FEEDBACK, feedback } from "@tbook/modules";
import { KioskShell } from "@/components/feedback/kiosk-shell";
import { SurveyForm, type SurveyFormAnswer } from "@/components/feedback/survey-form";
import { requireOrgPermission } from "@/lib/admin-auth";
import { requireAdminPage } from "@/lib/admin-page";
import { eventPath } from "@/lib/event-routes";
import { requestHelpAction } from "@/app/(admin)/admin/help-actions";
import { requireEvent, requireEventModule } from "@/lib/require-module";

export const dynamic = "force-dynamic";

/** The kiosk screen for a signed-in member: same form and storage as the kiosk link. */
export default async function StaffKioskPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string; surveyId: string }>;
  searchParams: Promise<{ test?: string }>;
}) {
  const { eventId, surveyId } = await params;
  const testMode = (await searchParams).test === "1";
  const { organizationId } = await requireAdminPage("feedback:kiosk");
  const event = await requireEvent(organizationId, eventId);
  const off = await requireEventModule(organizationId, event, FEEDBACK, "Kiosk");
  if (off) return off;
  // The kiosk must belong to the event in the path (getSurveyForOrg also checks the organization).
  const survey = await feedback.getSurveyForOrg(organizationId, surveyId).catch((error) => {
    if (error instanceof ActionError) return null;
    throw error;
  });
  if (!survey || String(survey.eventId) !== eventId) notFound();
  const kiosk = await feedback.getKioskForOrg(organizationId, surveyId);
  if (!kiosk) notFound();

  async function submit(answers: Record<string, SurveyFormAnswer>, _code: string, meta: { clientId: string }) {
    "use server";
    try {
      const context = await requireOrgPermission("feedback:kiosk");
      await feedback.submitKioskForOrg(context.organizationId, surveyId, answers, { clientId: meta?.clientId, test: testMode });
      return { ok: true };
    } catch (error) {
      if (error instanceof ActionError) return { ok: false, message: error.message };
      console.error("[staff kiosk submit]", error);
      return { ok: false, message: "Valami hiba történt. Próbáld újra." };
    }
  }

  async function requestHelp(place: string) {
    "use server";
    return requestHelpAction(eventId, place, "kiosk");
  }

  // Full window, like the kiosk link: no console navigation for guests to tap into. Results stay on the Feedback page.
  return (
    <KioskShell exitHref={eventPath(eventId, "kiosk")} requestHelp={requestHelp}>
      <main className="mx-auto grid min-h-svh max-w-3xl content-center gap-8 p-6">
        <header className="grid gap-2 text-center">
          <p className="text-muted-foreground text-lg">{kiosk.eventName}</p>
          <h1 className="text-4xl font-semibold">{kiosk.title}</h1>
          {kiosk.intro ? <p className="text-muted-foreground text-xl whitespace-pre-line">{kiosk.intro}</p> : null}
        </header>
        <SurveyForm
          questions={kiosk.questions}
          ratingMax={kiosk.ratingMax}
          mode="kiosk"
          needsCode={false}
          thankYou={kiosk.thankYou}
          submit={submit}
          storageKey={kiosk.id}
          testMode={testMode}
        />
      </main>
    </KioskShell>
  );
}
