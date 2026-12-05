import { env } from "cloudflare:workers";
import { redirect } from "react-router";
import { readSession } from "../lib/auth.ts";
import type { Route } from "./+types/whoami";

export async function loader({ request }: Route.LoaderArgs) {
  const session = await readSession(request, env.WORKOS_COOKIE_PASSWORD, import.meta.env.DEV);
  if (!session) throw redirect("/sign-in");
  return { email: session.email };
}

export default function Whoami({ loaderData }: Route.ComponentProps) {
  return <p>{`Signed in as ${loaderData.email}`}</p>;
}
