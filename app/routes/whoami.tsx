import { env } from "cloudflare:workers";
import { redirect } from "react-router";
import { readSession } from "../lib/auth.ts";
import type { Route } from "./+types/whoami";

// The page shows one person's email and the redirect answers one browser's cookie, so no cache may keep either.
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function loader({ request }: Route.LoaderArgs) {
  const session = await readSession(request, env.WORKOS_COOKIE_PASSWORD, import.meta.env.DEV);
  if (!session) throw redirect("/sign-in", { headers: NO_STORE });
  return { email: session.email };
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
