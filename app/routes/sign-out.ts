import { env } from "cloudflare:workers";
import { signOut } from "../lib/auth.ts";

// The top bar's Sign out button posts here. A GET reaches the same function, which refuses it with a 405.
export function action({ request }: { request: Request }) {
  return signOut(request, env.WORKOS_COOKIE_PASSWORD, import.meta.env.DEV, env.WORKOS_COOKIE_PASSWORD_PREVIOUS);
}

export const loader = action;
