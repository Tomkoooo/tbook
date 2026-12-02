import { registerModule } from "@tbook/services";
import { CHECKIN_DISPLAY, DEFAULT_GREETING } from "./service";

export * from "./service";
export * from "./model";
export * from "./greeting";

const yesNo = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

export function registerCheckinDisplayModule(): void {
  registerModule({
    key: CHECKIN_DISPLAY,
    name: "Check-in display",
    description:
      "A projector screen at the entrance: the number of guests checked in, and a greeting for each guest as they are checked in. What it says is set here, not in code.",
    scopes: ["org", "event"],
    configFields: [
      { key: "headline", label: "Headline", type: "text", hint: "Shown at the top, e.g. “Üdvözlünk az MVM | Hálózatok Ünnepén!” (| starts a new line). Empty = the event's name." },
      {
        key: "greeting",
        label: "Greeting",
        type: "text",
        hint: `Default “${DEFAULT_GREETING}”. Placeholders: {{name}} full name, {{firstName}} given name, {{lastName}} family name, {{field.<key>}} any registration answer (e.g. {{field.munkaltato}}).`,
      },
      { key: "subGreeting", label: "Second line", type: "text", hint: "Optional smaller line under the greeting, same placeholders (e.g. {{field.munkaltato}})." },
      {
        key: "nameOrder",
        label: "Name order",
        type: "select",
        hint: "How the registered name is split into given and family name.",
        options: [
          { value: "family_first", label: "Family name first (Kovács Anna)" },
          { value: "given_first", label: "Given name first (Anna Kovács)" },
        ],
      },
      { key: "nameCloud", label: "Name cloud", type: "select", hint: "Yes (default): after its greeting each name moves small into a cloud of everyone already in; an idle screen shows the headline and the cloud.", options: yesNo },
      {
        key: "gates",
        label: "Entrances",
        type: "text",
        hint: "For a venue with several doors, e.g. “A, B”. Each door device picks its entrance on the Check-in page; a display opened with ?gate=A shows only entrance A's arrivals (and those without an entrance).",
      },
      {
        key: "counterScope",
        label: "Counter on an entrance's display",
        type: "select",
        options: [
          { value: "all", label: "Every entrance (total)" },
          { value: "gate", label: "Only its own entrance" },
        ],
      },
      { key: "showCounter", label: "Show the counter", type: "select", options: yesNo },
      { key: "counterLabel", label: "Counter label", type: "text", hint: "Default “Beléptetett vendég”." },
      { key: "counterTarget", label: "Counter total", type: "text", hint: "Empty = just the number. “registered” = “/ number of issued entries”. A number = “/ that number”." },
      { key: "greetingSeconds", label: "Greeting length (seconds)", type: "text", hint: "How long each greeting stays, 2–30. Default 5. Arrivals at the same time queue up." },
      {
        key: "theme",
        label: "Theme",
        type: "select",
        options: [
          { value: "mvm", label: "MVM (dark navy, bright accent)" },
          { value: "dark", label: "Dark" },
          { value: "light", label: "Light" },
        ],
      },
      { key: "accentColor", label: "Accent colour", type: "text", hint: "Hex, e.g. #00a0e3. Empty = the theme's." },
      { key: "backgroundColor", label: "Background colour", type: "text", hint: "Hex, e.g. #0b1f4b. Empty = the theme's." },
      { key: "nameColor", label: "Name colour", type: "text", hint: "Hex, e.g. #0b2a4a: the greeting in one solid colour. Empty = the theme's shine." },
      { key: "headlineColor", label: "Headline colour", type: "text", hint: "Hex, e.g. #ffffff. Empty = the theme's." },
      { key: "cloudColor", label: "Name cloud colour", type: "text", hint: "Hex. Empty = the name colour (or the theme's text colour)." },
      { key: "backgroundImage", label: "Background picture", type: "text", hint: "Upload it on the event's Display page (16:9, e.g. 3840×2160; it is scaled to fill the screen), or an https:// link. Empty = the theme's moving background." },
      { key: "logoUrl", label: "Logo", type: "url", hint: "https:// link to a logo image (PNG or SVG, ideally transparent). Empty = no logo." },
      {
        key: "animation",
        label: "Greeting animation",
        type: "select",
        options: [
          { value: "confetti", label: "Confetti" },
          { value: "glow", label: "Glow" },
          { value: "none", label: "None (fade only)" },
        ],
      },
    ],
  });
}
