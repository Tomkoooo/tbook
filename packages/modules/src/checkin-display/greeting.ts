import { givenName } from "../shared/attendees";

export type NameOrder = "family_first" | "given_first";

export interface GreetingInput {
  /** The guest's full name as registered (the voucher's display name). */
  fullName: string;
  order: NameOrder;
  /** The guest's registration answers, by field key. */
  fields?: Record<string, unknown>;
}

/** The name parts a greeting can use. */
export function splitName(fullName: string, order: NameOrder): { name: string; firstName: string; lastName: string } {
  const name = fullName.trim().replace(/\s+/g, " ");
  const firstName = givenName(name, order);
  let lastName = "";
  if (firstName && firstName !== name) {
    if (order === "given_first" && name.startsWith(firstName)) lastName = name.slice(firstName.length).trim();
    else if (name.endsWith(firstName)) lastName = name.slice(0, name.length - firstName.length).trim();
  }
  return { name, firstName, lastName };
}

function fieldText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(fieldText).filter(Boolean).join(", ");
  if (typeof value === "object") return "";
  return String(value).trim();
}

/**
 * Fills a greeting template set by the organizer, e.g.
 * "Üdvözlünk, {{firstName}}!". Placeholders: {{name}} (full name),
 * {{firstName}} (given name, Hungarian married names handled as in
 * e-mails), {{lastName}} (the rest of the name), {{field.<key>}} (any
 * registration answer). Unknown placeholders render empty. The result is
 * plain text (the screen renders it as text, never as HTML).
 */
export function renderGreeting(template: string, input: GreetingInput): string {
  const parts = splitName(input.fullName, input.order);
  const fields = input.fields ?? {};
  return template
    .replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_match, key: string) => {
      if (key === "name") return parts.name;
      if (key === "firstName") return parts.firstName;
      if (key === "lastName") return parts.lastName;
      if (key.startsWith("field.")) return fieldText(fields[key.slice(6)]);
      return "";
    })
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,!.?])/g, "$1")
    .trim();
}
