import { env } from "cloudflare:workers";
import { useEffect } from "react";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { control, describedBy, Field } from "../components/Field.tsx";
import { Shell } from "../components/Shell.tsx";
import { gate } from "../lib/gate.ts";
import { BUTTON, checkForm, FIELD_ORDER, outcomeFor, readForm } from "../lib/propose.ts";
import type { FormErrors, FormValues } from "../lib/propose.ts";
import { fileEvent, newFormToken, Refusal } from "../lib/store.ts";
import { timeZones, zoneName } from "../lib/time.ts";
import type { Route } from "./+types/new-event";

// The page shows one team to one of its members and holds a token for one submit, so no cache may keep it.
const NO_STORE = { "Cache-Control": "private, no-store" };

// What the page says when it is not the form.
export const NOT_ALLOWED = ["Only leads can add events in this team.", "Ask a lead to add your event."] as const;
export const TOO_LONG = ["This form was too long to send.", "Shorten the summary and send it again."] as const;
// What the form says above its fields when nothing was saved and no one field is at fault.
const again = (button: string) => `Press ${button} again to send it.`;
export const NOT_SENT = {
  expired: (button: string) => `This form was open for more than an hour, so it was not sent. ${again(button)}`,
  token: (button: string) => `This form could not be sent. ${again(button)}`,
  unreadable: (button: string) => `This form could not be read, so nothing was saved. ${again(button)}`,
  refused: "This event could not be saved. Check each field and send it again.",
} as const;
// Under the button: what pressing it does (the founder's prototype, CreateViews.swift, NewEventForm).
export const NOTE = { published: "You can publish, so this goes live at once.", pending_approval: "Someone who can approve reviews this first." } as const;
// The button's words while the form is on its way (docs/ui.md, "Design every state").
const SENDING = { Publish: "Publishing", Propose: "Proposing" } as const satisfies Record<(typeof BUTTON)[keyof typeof BUTTON], string>;

// The New event form, /o/<slug>/events/new. The gate comes first: it lets a member of this team through and answers
// everyone else itself. Then the publish rule says what a filing by this person would become, which is the word on
// the button, or that this team does not let them propose, which is a page that says so and holds no form.
export async function loader({ request, params }: Route.LoaderArgs) {
  const { access, headers } = await gate(request, params.slug, env, import.meta.env.DEV);
  const shell = { organization: { name: access.organization.name, slug: access.organization.slug }, member: { name: access.member.name } };
  const outcome = outcomeFor(access.organization, access.member);
  if (outcome === "refused") return data({ ...shell, form: null }, { status: 403, headers });
  const zone = access.organization.time_zone;
  const zones = timeZones();
  return data(
    {
      ...shell,
      form: {
        // Good for one submit by this person in this team for an hour: a form sent twice makes one event.
        token: await newFormToken(access),
        outcome,
        // The team's zone, which the picker starts on, in the everyday words the public page uses for it.
        zone: { value: zone, name: zoneName(new Date(), zone) },
        // The platform's own list, and the team's zone too when the platform lists it under another spelling.
        zones: zones.includes(zone) ? zones : [zone, ...zones],
      },
    },
    { headers },
  );
}

// What the action answers when nothing was saved. `token` is a new form token, sent when the form's own can no
// longer be used, so pressing the button again works whether or not the page is loaded again first.
type Problem = { kind: "fields"; values: FormValues; errors: FormErrors; notSent?: string; token?: string } | { kind: "too_long" } | { kind: "not_allowed" };

// Files the event. The gate comes first here too. Then, in this order: the request must be short enough to read, the
// team must let this person propose, and every field must be one the store will save. fileEvent then writes the
// event, its first revision, its history row and the used token in one batch, or finds the event this form already
// made. Either way the person lands on that event's host view.
export async function action({ request, params }: Route.ActionArgs) {
  const { access, headers } = await gate(request, params.slug, env, import.meta.env.DEV);
  const problem = (problem: Problem, status: number) => data(problem, { status, headers });
  const outcome = outcomeFor(access.organization, access.member);
  if (outcome === "refused") return problem({ kind: "not_allowed" }, 403);
  const button = BUTTON[outcome];
  const form = await readForm(request);
  if (form === "too_long") return problem({ kind: "too_long" }, 413);
  const blank: FormValues = { title: "", starts: "", time_zone: access.organization.time_zone, place: "", summary: "" };
  if (form === "unreadable") return problem({ kind: "fields", values: blank, errors: {}, notSent: NOT_SENT.unreadable(button) }, 400);
  const checked = checkForm(form, access.organization.time_zone);
  // The token the form was sent with goes back with it, so a form that was handed a new token after an expired one
  // keeps that new one through a later field error (evaluator on #41), and no new token is written for a typing slip.
  if (!checked.ok) return problem({ kind: "fields", values: checked.values, errors: checked.errors, token: form.get("token") ?? undefined }, 400);
  let filed;
  try {
    filed = await fileEvent(access, checked.event, form.get("token") ?? "");
  } catch (err) {
    // The store checks the same fields again. If it ever refuses what this page let through, the person keeps what
    // they typed and nothing is saved.
    if (!(err instanceof Refusal)) throw err;
    return problem({ kind: "fields", values: checked.values, errors: {}, notSent: NOT_SENT.refused }, 400);
  }
  if (!filed.ok) {
    if (filed.reason === "not_allowed") return problem({ kind: "not_allowed" }, 403);
    return problem({ kind: "fields", values: checked.values, errors: {}, notSent: NOT_SENT[filed.reason](button), token: await newFormToken(access) }, 400);
  }
  headers.set("Cache-Control", NO_STORE["Cache-Control"]);
  // ?filed marks the one arrival that follows the filing, where the status line plays its acknowledgement. A second
  // submit of the same form lands on the same event without it.
  return redirect(`/o/${access.organization.slug}/events/${filed.id}${filed.replay ? "" : "?filed=1"}`, { headers });
}

export function headers() {
  return NO_STORE;
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: loaderData ? `New event · ${loaderData.organization.name} · Crea` : "Crea" }];
}

const textControl = "inline-flex h-11 items-center t-sub font-medium";

// One sentence and a way on, inside the shell, for the two answers that hold no form.
function Notice({ lines, to, link }: { lines: readonly [string, string]; to: string; link: string }) {
  return (
    <div className="mt-6">
      <p className="t-title3">{lines[0]}</p>
      <p className="mt-1 t-sub text-label-2">{lines[1]}</p>
      <Link to={to} className={`mt-2 ${textControl}`}>
        {link}
      </Link>
    </div>
  );
}

export default function NewEvent({ loaderData, actionData }: Route.ComponentProps) {
  const { organization, member, form } = loaderData;
  const home = `/o/${organization.slug}`;
  const problem = actionData as Problem | undefined;
  const fields = problem?.kind === "fields" ? problem : undefined;
  const errors = fields?.errors ?? {};
  const firstWrong = FIELD_ORDER.find((name) => errors[name]);
  const sending = useNavigation().state === "submitting";
  // After a submit that came back with messages, the first field at fault takes the focus, so a keyboard or a
  // screen reader starts where the fix is. A page sent whole by the server does the same with autofocus below.
  useEffect(() => {
    if (firstWrong) document.getElementById(firstWrong)?.focus();
  }, [firstWrong, fields]);

  if (!form || problem?.kind === "not_allowed") {
    return (
      // No New event button on the page that says this person cannot add one: the top bar's steps down to a word.
      <Shell organization={organization} member={member} pageHasMainAction>
        <div className="max-w-2xl">
          <h1>New event</h1>
          <Notice lines={NOT_ALLOWED} to={home} link="Back to events" />
        </div>
      </Shell>
    );
  }
  if (problem?.kind === "too_long") {
    return (
      <Shell organization={organization} member={member}>
        <div className="max-w-2xl">
          <h1>New event</h1>
          <Notice lines={TOO_LONG} to={`${home}/events/new`} link="Back to the form" />
        </div>
      </Shell>
    );
  }

  const button = BUTTON[form.outcome];
  const values: FormValues = fields?.values ?? { title: "", starts: "", time_zone: form.zone.value, place: "", summary: "" };
  // A zone the form sent that is not in the list stays in the form as typed, so its message has a field to sit under.
  const zones = form.zones.includes(values.time_zone) ? form.zones : [values.time_zone, ...form.zones];
  return (
    // The form's button is this page's one primary, so the top bar's New event steps down to a plain word.
    <Shell organization={organization} member={member} pageHasMainAction>
      <div className="max-w-2xl">
        <h1>New event</h1>
        {/* noValidate: the messages are Crea's own, in the page, the same in every browser. The server checks every field. */}
        <Form method="post" noValidate className="mt-6 flex flex-col gap-6">
          {fields?.notSent ? (
            <p role="alert" className="t-sub text-red">
              {fields.notSent}
            </p>
          ) : null}
          <input type="hidden" name="token" value={fields?.token ?? form.token} />
          <Field id="title" label="Title" error={errors.title}>
            <input
              id="title"
              name="title"
              type="text"
              dir="auto"
              required
              autoComplete="off"
              placeholder="Event name"
              defaultValue={values.title}
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={describedBy("title", errors.title)}
              autoFocus={firstWrong === "title"}
              className={control(errors.title)}
            />
          </Field>
          <div className="grid gap-6 sm:grid-cols-2">
            <Field id="starts" label="Date and time" error={errors.starts}>
              <input
                id="starts"
                name="starts"
                type="datetime-local"
                required
                defaultValue={values.starts}
                aria-invalid={errors.starts ? true : undefined}
                aria-describedby={describedBy("starts", errors.starts)}
                autoFocus={firstWrong === "starts"}
                className={`${control(errors.starts)} tnum`}
              />
            </Field>
            <Field id="time_zone" label="Time zone" error={errors.time_zone}>
              <select
                id="time_zone"
                name="time_zone"
                defaultValue={values.time_zone}
                aria-invalid={errors.time_zone ? true : undefined}
                aria-describedby={describedBy("time_zone", errors.time_zone)}
                autoFocus={firstWrong === "time_zone"}
                className={control(errors.time_zone)}
              >
                {zones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone === form.zone.value ? `${form.zone.name} (${zone})` : zone}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field id="place" label="Place" optional error={errors.place}>
            <input
              id="place"
              name="place"
              type="text"
              dir="auto"
              autoComplete="off"
              placeholder="Room or address"
              defaultValue={values.place}
              aria-invalid={errors.place ? true : undefined}
              aria-describedby={describedBy("place", errors.place)}
              autoFocus={firstWrong === "place"}
              className={control(errors.place)}
            />
          </Field>
          <Field id="summary" label="Summary" optional error={errors.summary}>
            <textarea
              id="summary"
              name="summary"
              dir="auto"
              rows={5}
              placeholder="What happens, who it's for"
              defaultValue={values.summary}
              aria-invalid={errors.summary ? true : undefined}
              aria-describedby={describedBy("summary", errors.summary)}
              autoFocus={firstWrong === "summary"}
              className={`${control(errors.summary)} py-2`}
            />
          </Field>
          <div className="flex flex-col gap-3">
            <p className="t-foot text-label-2">{NOTE[form.outcome]}</p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              {/* While the form is on its way the button keeps its place, names what is happening and takes no second press. */}
              <button type="submit" aria-disabled={sending ? true : undefined} onClick={sending ? (event) => event.preventDefault() : undefined} className="inline-flex h-11 min-w-28 items-center justify-center rounded-ctl px-4 t-sub font-medium btn-primary">
                {sending ? SENDING[button] : button}
              </button>
              <Link to={home} className={textControl}>
                Cancel
              </Link>
            </div>
          </div>
        </Form>
      </div>
    </Shell>
  );
}
