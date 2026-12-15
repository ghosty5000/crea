import { env } from "cloudflare:workers";
import { data, redirect } from "react-router";
import { openSession } from "../lib/auth.ts";
import type { Route } from "./+types/whoami";

// The page shows one person's email and the redirect answers one browser's cookie, so no cache may keep either.
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function loader({ request }: Route.LoaderArgs) {
  const opened = await openSession(request, env.WORKOS_COOKIE_PASSWORD, env.WORKOS_COOKIE_PASSWORD_PREVIOUS, import.meta.env.DEV);
  if (!opened) throw redirect("/sign-in", { headers: NO_STORE });
  // During a planned key change, a session the previous key opened goes back to the browser sealed with the
  // current key. React Router adds a loader's Set-Cookie to the page's answer beside what headers() returns.
  return data({ email: opened.session.email }, opened.resealed ? { headers: { "Set-Cookie": opened.resealed } } : undefined);
}

export function headers() {
  return NO_STORE;
}

export default function Whoami({ loaderData }: Route.ComponentProps) {
  // No Shell: its top bar names a team and a person and links to pages that sign-in alone does not know or have yet.
  return (
    <main className="px-gutter py-8">
      <h1>Your account</h1>
      <p className="wrap-anywhere">{`Signed in as ${loaderData.email}`}</p>
    </main>
  );
}
