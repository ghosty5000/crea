import { env } from "cloudflare:workers";
import { finishSignIn } from "../lib/auth.ts";
import { arrive } from "../lib/landing.ts";
import { noteReason } from "../lib/log.ts";
import type { Reason } from "../lib/log.ts";

// Once WorkOS has said who signed in, `arrive` copies their WorkOS memberships and names the page to land on. A
// failure at WorkOS reaches the request's log line as a fixed reason.
export function loader({ request, context }: { request: Request; context: unknown }) {
  const note = (reason: Reason) => noteReason(context, reason);
  return finishSignIn(request, env, import.meta.env.DEV, (person) => arrive(env, person, note), note);
}
