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
  return <p>{`Signed in as ${loaderData.email}`}</p>;
}
