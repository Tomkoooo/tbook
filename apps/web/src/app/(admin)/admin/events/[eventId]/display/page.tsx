import Link from "next/link";
import { CHECKIN_DISPLAY, checkinDisplay } from "@tbook/modules";
import { parseMediaRef, resolveModules } from "@tbook/services";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/description-list";
import { PageTitle } from "@/components/page-title";
import { SectionCard } from "@/components/section-card";
import { requireAdminPage } from "@/lib/admin-page";
import { eventPath } from "@/lib/event-routes";
import { requireEvent, requireEventModule } from "@/lib/require-module";
import { BackgroundPanel, DisplayLinkPanel, TestGreetingPanel } from "./display-link-panel";

export const dynamic = "force-dynamic";

const THEME_LABELS: Record<checkinDisplay.DisplayTheme, string> = { mvm: "MVM (dark navy)", dark: "Dark", light: "Light" };
const ANIMATION_LABELS: Record<checkinDisplay.DisplayAnimation, string> = { confetti: "Confetti", glow: "Glow", none: "Fade only" };

/** The check-in display ("kivetítő"): its link, a test greeting, and what it shows (set in the event's Modules card). */
export default async function CheckinDisplayPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const { organizationId } = await requireAdminPage("event:write");
  const event = await requireEvent(organizationId, eventId);
  const off = await requireEventModule(organizationId, event, CHECKIN_DISPLAY, "Check-in display");
  if (off) return off;
  const config = checkinDisplay.displayConfigFrom((await resolveModules({ organizationId, event })).config(CHECKIN_DISPLAY));
  const link = await checkinDisplay.getDisplayLinkState(organizationId, eventId);
  const sample = checkinDisplay.renderGreeting(config.greeting, { fullName: "Horváthné Kostyó Mónika", order: config.nameOrder });
  const counter =
    config.counterTarget === "registered" ? "number / issued entries" : config.counterTarget ? `number / ${config.counterTarget}` : "number only";

  return (
    <>
      <PageTitle
        title="Check-in display"
        back={{ href: eventPath(eventId), label: event.name }}
        description="A projector screen at the entrance: how many guests are in, and a greeting for each guest as they are checked in at the door."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Display link">
          <DisplayLinkPanel eventId={eventId} hint={link?.hint ?? ""} />
        </SectionCard>
        <SectionCard title="Test on the projector">
          <TestGreetingPanel eventId={eventId} />
        </SectionCard>
      </div>
      <SectionCard title="Background picture" description="Your own design behind the headline, the greeting and the name cloud. Set the name and headline colours to match it in the settings.">
        <BackgroundPanel eventId={eventId} hasUpload={Boolean(parseMediaRef(config.backgroundImage))} external={parseMediaRef(config.backgroundImage) ? "" : config.backgroundImage} />
      </SectionCard>
      <SectionCard
        title="What it shows"
        description="Change these in the event's Modules card (Check-in display → settings). Open displays pick up a change within a few seconds."
        actions={
          <Button asChild variant="outline">
            <Link href={eventPath(eventId)}>Edit settings</Link>
          </Button>
        }
      >
        <DescriptionList
          items={[
            { label: "Headline", value: config.headline || event.name },
            {
              label: "Entrances",
              value: config.gates.length
                ? `${config.gates.join(", ")} — add ?gate=${config.gates[0]} to the display link (or pick it on the screen); counter: ${config.counterScope === "gate" ? "own entrance" : "every entrance"}`
                : "One entrance",
            },
            { label: "Name cloud", value: config.nameCloud ? "On" : "Off" },
            {
              label: "Colours",
              value: [config.nameColor && `name ${config.nameColor}`, config.headlineColor && `headline ${config.headlineColor}`, config.cloudColor && `cloud ${config.cloudColor}`].filter(Boolean).join(", ") || "The theme's",
            },
            { label: "Greeting", value: `${config.greeting} — e.g. “${sample}”` },
            { label: "Second line", value: config.subGreeting || "—" },
            { label: "Name order", value: config.nameOrder === "given_first" ? "Given name first" : "Family name first" },
            { label: "Counter", value: config.showCounter ? `${config.counterLabel}: ${counter}` : "Hidden" },
            { label: "Greeting length", value: `${config.greetingSeconds} s` },
            { label: "Theme", value: THEME_LABELS[config.theme] + (config.accentColor ? `, accent ${config.accentColor}` : "") + (config.backgroundColor ? `, background ${config.backgroundColor}` : "") },
            { label: "Logo", value: config.logoUrl || "—" },
            { label: "Animation", value: ANIMATION_LABELS[config.animation] },
          ]}
        />
      </SectionCard>
    </>
  );
}
