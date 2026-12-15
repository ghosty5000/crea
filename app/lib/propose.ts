// What the New event form at /o/<slug>/events/new decides before anything is saved ("m1-11-propose" in PLAN-m1.md,
// with the boxes marked 11 under "m1-17-time-zones" and "m1-18-any-text"): what a filing by this person would become,
// whether a form's body is short enough to read, and whether its fields can be saved. Everything here is pure or
// reads only the request, so a unit test can ask it anything. The store checks the same fields again when it saves.
import { file } from "./rules.ts";
import type { Membership, Organization } from "./rules.ts";
import { isInstant, isTimeZone, TEXT_LIMITS } from "./store.ts";
import type { NewEvent } from "./store.ts";
import { instantOf } from "./time.ts";

// What a filing by this person in this organization would become: published at once, held for a lead, or refused
// because the organization does not let this person propose. It asks rules.file itself, the function fileEvent saves
// by, so the form's button and the page's refusal cannot say one thing while the store does another.
export type FilingOutcome = "published" | "pending_approval" | "refused";
export function outcomeFor(organization: Organization, member: Membership): FilingOutcome {
  const filing = file(organization, member, { title: "", starts_at: "", place: "", summary: "" });
  return "refused" in filing ? "refused" : filing.status;
}

// The plan's two words for the form's one button, by the rule.
export const BUTTON = { published: "Publish", pending_approval: "Propose" } as const satisfies Record<Exclude<FilingOutcome, "refused">, string>;

// ---------- The request's body ----------

// "Over 64 KB for the whole request: a styled page saying the form was too long" (m1-18-any-text).
export const MAX_FORM_BYTES = 64 * 1024;

// A posted form's fields, or why they were not read. The body is read piece by piece and dropped as soon as it passes
// the limit, so a body of any size costs at most the limit to refuse, whatever Content-Length says.
export async function readForm(request: Request, limit = MAX_FORM_BYTES): Promise<URLSearchParams | "too_long" | "unreadable"> {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > limit) return "too_long";
  // The form posts in the browser's default encoding. A body in any other is not this form.
  if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return "unreadable";
  const pieces: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return "too_long";
      }
      pieces.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.byteLength;
  }
  return new URLSearchParams(new TextDecoder().decode(bytes));
}

// ---------- The fields ----------

// The form's fields as text, the way the form holds them: what a person typed, for the form to show again.
export type FormValues = { title: string; starts: string; time_zone: string; place: string; summary: string };
export type FieldName = keyof FormValues;
// One message per field, at most.
export type FormErrors = Partial<Record<FieldName, string>>;
export type CheckedForm = { ok: true; values: FormValues; event: Required<NewEvent> } | { ok: false; values: FormValues; errors: FormErrors };

const count = (text: string) => [...text].length;
const numeral = (n: number) => n.toLocaleString("en-US");

// A line of text as typed: a tab, a line break or any other control character becomes a space, since a title or a
// place is one line, and the spaces at its ends go.
// Characters that turn the direction of the text that follows them, such as U+202E, go too: in a title they would
// turn the rest of the tab title around (evaluator on #41). Each line still finds its own direction (UserText).
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;
const oneLine = (value: string | null) => (value ?? "").replace(BIDI_CONTROLS, "").replace(/\p{Cc}+/gu, " ").trim();
// Several lines of text as typed: a browser sends each line break as two characters, which a person sees as one, so
// they are made one before the text is counted. Other control characters go; tabs and line breaks stay.
const lines = (value: string | null) =>
  (value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .replace(BIDI_CONTROLS, "")
    .trim();
// Something a person can see: not only spaces, control characters or characters that draw nothing, such as a
// zero-width space.
// The Hangul fillers and the blank Braille pattern are letters that draw nothing (evaluator on #41).
const visible = (text: string) => /[^\s\p{Cc}\p{Cf}\p{Z}\u115F\u1160\u3164\uFFA0\u2800]/u.test(text);

const tooLong = (what: string, limit: number, length: number) => `Shorten the ${what} to ${numeral(limit)} characters or fewer. It has ${numeral(length)}.`;

// The words under a field, each saying what is wrong and how to fix it (docs/ui.md, "Design every state").
export const MESSAGES = {
  title: "Enter a title.",
  starts: "Enter a date and time.",
  no_such_time: "The clocks go forward at that time, so it does not exist on that day. Pick another time.",
  twice: "The clocks go back at that time, so it happens twice on that day. Pick another time.",
  time_zone: "Pick a time zone from the list.",
} as const;

// Reads the form's five fields, as unknown text, and says whether they make an event the store will save. The limits
// are the store's own, counted in characters as a person sees them and never in bytes. The typed values come back
// either way, whole, so the form can show them again. `defaultZone` is the organization's zone, used when the form
// sent none.
export function checkForm(form: URLSearchParams, defaultZone: string): CheckedForm {
  const values: FormValues = {
    title: oneLine(form.get("title")),
    starts: (form.get("starts") ?? "").trim(),
    time_zone: (form.get("time_zone") ?? "").trim() || defaultZone,
    place: oneLine(form.get("place")),
    summary: lines(form.get("summary")),
  };
  const errors: FormErrors = {};
  if (!visible(values.title)) errors.title = MESSAGES.title;
  else if (count(values.title) > TEXT_LIMITS.title) errors.title = tooLong("title", TEXT_LIMITS.title, count(values.title));
  if (count(values.place) > TEXT_LIMITS.place) errors.place = tooLong("place", TEXT_LIMITS.place, count(values.place));
  if (count(values.summary) > TEXT_LIMITS.summary) errors.summary = tooLong("summary", TEXT_LIMITS.summary, count(values.summary));
  let starts_at = "";
  if (!isTimeZone(values.time_zone)) {
    errors.time_zone = MESSAGES.time_zone;
    // The time cannot be read without its zone. It is still checked for being a date and time at all.
    if (!instantOf(values.starts, "UTC").ok) errors.starts = MESSAGES.starts;
  } else {
    const typed = instantOf(values.starts, values.time_zone);
    // A moment the store cannot keep, such as one past the year 9999, is not a date a person meant.
    if (typed.ok && isInstant(typed.instant)) starts_at = typed.instant;
    else if (typed.ok) errors.starts = MESSAGES.starts;
    else errors.starts = typed.reason === "unreadable" ? MESSAGES.starts : MESSAGES[typed.reason];
  }
  if (Object.keys(errors).length > 0) return { ok: false, values, errors };
  return { ok: true, values, event: { title: values.title, starts_at, time_zone: values.time_zone, place: values.place, summary: values.summary } };
}

// The form's fields in the order a person meets them, so the first one with a message can take the focus.
export const FIELD_ORDER: readonly FieldName[] = ["title", "starts", "time_zone", "place", "summary"];
