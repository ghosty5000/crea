import { env } from "cloudflare:workers";
import { finishSignIn } from "../lib/auth.ts";
import { arrive } from "../lib/landing.ts";

// Once WorkOS has said who signed in, `arrive` copies their WorkOS memberships and names the page to land on.
export function loader({ request }: { request: Request }) {
  return finishSignIn(request, env, import.meta.env.DEV, (person) => arrive(env, person));
}
