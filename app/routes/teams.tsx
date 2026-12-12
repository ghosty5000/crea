import { env } from "cloudflare:workers";
import { data, Link, redirect } from "react-router";
import { openSession } from "../lib/auth.ts";
import { UserText } from "../components/UserText.tsx";
import { homeOf } from "../lib/landing.ts";
import { teamsFor } from "../lib/store.ts";
import type { Route } from "./+types/teams";

// Every answer here depends on one browser's cookie and can show one person's email, so no cache may keep it.
const NO_STORE = { "Cache-Control": "private, no-store" };

// /teams, where a person lands after sign-in when they are not on exactly one team. It lists only the teams the
// person has a membership row in right now. A person on one team is sent on to that team's page.
export async function loader({ request }: Route.LoaderArgs) {
  const opened = await openSession(request, env.WORKOS_COOKIE_PASSWORD, env.WORKOS_COOKIE_PASSWORD_PREVIOUS, import.meta.env.DEV);
  if (!opened) throw redirect("/sign-in", { headers: NO_STORE });
  // During a planned key change, a session the previous key opened goes back to the browser sealed with the
  // current key, on the redirect as well as on the page.
  const resealed: Record<string, string> = opened.resealed ? { "Set-Cookie": opened.resealed } : {};
  const teams = await teamsFor(env.DB, opened.session.userId);
  if (teams.length === 1) throw redirect(homeOf(teams), { headers: { ...NO_STORE, ...resealed } });
  return data({ teams, email: opened.session.email }, { headers: resealed });
}

export function headers() {
  return NO_STORE;
}

const textControl = "inline-flex h-11 items-center t-sub font-medium";

export default function Teams({ loaderData }: Route.ComponentProps) {
  const { teams, email } = loaderData;
  // No Shell: its top bar names one team, and this page is for a person who is on several or on none. The bar here
  // holds what a person on no team still needs: who they are signed in as, and Sign out.
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-gutter py-2 rule-b">
        <span className="t-headline">Crea</span>
        <div className="flex flex-wrap items-center gap-x-5">
          <span className="t-sub text-label-2 wrap-anywhere">{email}</span>
          <form method="post" action="/sign-out">
            <button type="submit" className={textControl}>
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="px-gutter py-8">
        <h1>Your teams</h1>
        {teams.length === 0 ? (
          <p className="mt-4">You are not on a team yet.</p>
        ) : (
          <ul className="mt-4">
            {teams.map((team) => (
              <li key={team.slug} className="rule-b">
                <Link to={homeOf([team])} className="flex min-h-11 items-center py-2 t-headline name wrap-anywhere">
                  {/* A team's name is text a person typed: it takes its own direction (AGENTS.md, UserText). */}
                  <UserText>{team.name}</UserText>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
