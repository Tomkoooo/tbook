import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, Tablet } from "lucide-react";
import { ActionError } from "@tbook/actions";
import { FEEDBACK, feedback } from "@tbook/modules";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { PageTitle } from "@/components/page-title";
import { SectionCard } from "@/components/section-card";
import { SimpleTable } from "@/components/simple-table";
import { Stat } from "@/components/stat";
import { requireAdminPage } from "@/lib/admin-page";
import { eventPath } from "@/lib/event-routes";
import { hasPermissionOrFallback } from "@/lib/permission-fallbacks";
import { requireEvent, requireEventModule } from "@/lib/require-module";
import { LiveRefresh } from "../../check-in/live-refresh";
import { KioskLinkPanel, SurveyEditor } from "../survey-editor";

export const dynamic = "force-dynamic";

export default async function SurveyPage({ params }: { params: Promise<{ eventId: string; surveyId: string }> }) {
  const { eventId, surveyId } = await params;
  const { organizationId, permissions } = await requireAdminPage("feedback:manage");
  const event = await requireEvent(organizationId, eventId);
  const off = await requireEventModule(organizationId, event, FEEDBACK, "Feedback");
  if (off) return off;
  const { survey, total, testCount, bySource, questions } = await feedback.surveyResults(organizationId, surveyId).catch((error) => {
    if (error instanceof ActionError) return notFound();
    throw error;
  });
  if (String(survey.eventId) !== eventId) notFound();
  // One overall average only when every rating question uses the same scale.
  const ratings = questions.filter((q) => q.average != null);
  const scales = new Set(ratings.map((q) => feedback.scaleMaxOf(q.question)));
  const overall = ratings.length && scales.size === 1 ? ratings.reduce((sum, q) => sum + q.average!, 0) / ratings.length : null;
  const overallMax = scales.size === 1 ? [...scales][0]! : feedback.RATING_MAX;

  return (
    <>
      <PageTitle
        back={{ href: eventPath(eventId, "feedback"), label: "Feedback" }}
        title={survey.title}
        description={
          (survey.kind === "kiosk" ? "Kiosk — anonymous answers at the venue" : "Survey — once per guest, stored anonymously") +
          (survey.active ? "" : " · switched off (not open for answers)")
        }
        actions={
          <>
            {survey.kind === "kiosk" && hasPermissionOrFallback(permissions, "feedback:kiosk") ? (
              <Button asChild variant="outline">
                <Link href={eventPath(eventId, "kiosk", surveyId)}>
                  <Tablet /> Run as kiosk
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link href={eventPath(eventId, "feedback", surveyId, "export")} prefetch={false}>
                <Download /> Answers (xlsx)
              </Link>
            </Button>
          </>
        }
      />

      <LiveRefresh seconds={15} />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <Stat label="Answers" value={total} />
        <Stat label="Average rating" value={overall == null ? "—" : `${overall.toFixed(2)} / ${overallMax}`} />
        <Stat label="From the website / email" value={(bySource.survey ?? 0) + (bySource.api ?? 0)} />
        <Stat label="From the kiosk" value={bySource.kiosk ?? 0} />
        <Stat label="Test answers (not counted)" value={testCount} />
      </div>

      <SectionCard title="Results">
        {total === 0 ? (
          <EmptyState title="No answers yet" />
        ) : (
          <div className="grid gap-6">
            {questions.map((result) => {
              const max = Math.max(1, ...result.counts.map((c) => c.count));
              return (
                <div key={result.question.id} className="grid gap-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium">{result.question.label}</p>
                    <p className="text-muted-foreground text-sm tabular-nums">
                      {result.average != null ? `átlag ${result.average.toFixed(2)} · ` : ""}
                      {result.answered} answers
                    </p>
                  </div>
                  {result.rows.length > 0 ? (
                    <SimpleTable
                      rows={result.rows}
                      rowKey={(row) => row.row.id}
                      caption={result.question.label}
                      columns={[
                        { key: "row", header: "Row", wrap: true, mobile: "title", cell: (row) => row.row.label },
                        ...result.question.choices.map((choice, index) => ({
                          key: `c${index}`,
                          header: choice,
                          align: "right" as const,
                          cell: (row: (typeof result.rows)[number]) => {
                            const count = row.counts[index]?.count ?? 0;
                            return (
                              <span className="tabular-nums">
                                {count}
                                {row.answered ? <span className="text-muted-foreground"> ({Math.round((count / row.answered) * 100)}%)</span> : null}
                              </span>
                            );
                          },
                        })),
                        { key: "n", header: "Answers", align: "right" as const, cell: (row) => <span className="tabular-nums">{row.answered}</span> },
                      ]}
                    />
                  ) : null}
                  {result.counts.length > 0 ? (
                    <div className="grid gap-1">
                      {result.counts.map((count) => (
                        <div key={count.label} className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2 text-sm">
                          <span className="truncate">{result.question.type === "rating" ? `${count.label} ★` : count.label}</span>
                          <meter className="h-3 w-full" min={0} max={max} value={count.count} aria-label={`${count.label}: ${count.count}`} />
                          <span className="text-right tabular-nums">{count.count}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {result.texts.length > 0 ? (
                    <ul className="grid max-h-72 gap-1 overflow-y-auto text-sm">
                      {result.texts.map((text, index) => (
                        <li key={index} className="bg-muted rounded-md px-3 py-2 whitespace-pre-line">
                          {text}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      {survey.kind === "kiosk" ? (
        <SectionCard title="Kiosk link">
          <KioskLinkPanel surveyId={surveyId} hint={survey.kioskTokenHint} />
        </SectionCard>
      ) : (
        <SectionCard title="Sharing">
          <p className="text-muted-foreground text-sm">
            In an event email, <span className="font-mono">{"{{feedbackUrl}}"}</span> becomes each guest&apos;s personal link to the first open survey. Guests
            without a link enter their registration number or ID. Website: <span className="font-mono">GET /api/v1/surveys?eventId={eventId}</span>,{" "}
            <span className="font-mono">POST /api/v1/surveys/{surveyId}/responses</span>.
          </p>
        </SectionCard>
      )}

      <SectionCard title="Edit">
        <SurveyEditor
          eventId={eventId}
          value={{
            id: surveyId,
            kind: survey.kind,
            title: survey.title,
            intro: survey.intro,
            thankYou: survey.thankYou,
            active: survey.active,
            questions: survey.questions.map(feedback.publicQuestion),
          }}
        />
      </SectionCard>
    </>
  );
}
