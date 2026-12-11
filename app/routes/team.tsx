import { env } from "cloudflare:workers";
import { data } from "react-router";
import { Shell } from "../components/Shell.tsx";
import { gate } from "../lib/gate.ts";
import type { Route } from "./+types/team";

// The page shows one team to one of its members, so no cache may keep it.
const NO_STORE = { "Cache-Control": "private, no-store" };

// A team's own page, /o/<slug>. The gate comes first: it lets a member of this team through and answers everyone
// else itself. `m1-10-events-home` fills the page with the team's events.
export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { access, headers } = await gate(request, params.slug, env, import.meta.env.DEV, context);
  // React Router adds a loader's Set-Cookie to the page's answer beside what headers() returns.
  return data({ organization: { name: access.organization.name, slug: access.organization.slug }, member: { name: access.member.name } }, { headers });
}

export function headers() {
  return NO_STORE;
}

export default function Team({ loaderData }: Route.ComponentProps) {
  return (
    <Shell organization={loaderData.organization} member={loaderData.member}>
      <h1>Events</h1>
    </Shell>
  );
}
