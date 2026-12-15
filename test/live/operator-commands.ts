// node test/live/operator-commands.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// The operator's four commands ("m1-09-operator-commands" in PLAN-m1.md), each run as the operator runs it,
// `node scripts/ops/ops.ts <command> ... --local <state folder>`, twice, against the database of the runner that
// serves the pages, then the pages a person meets:
//   create-team makes a team and its WorkOS organization; invite sends one invitation that expires in 7 days; the
//   person accepts it and signs in, and lands on their team's empty Events page; a lead files an event and take-down
//   takes it off the public page with one history row; remove-member with WorkOS failing still deletes the row and
//   says the WorkOS step needs a retry, the gate refuses the removed member on their next request and the sign-in
//   callback does not add them back; the retry finishes WorkOS's step; and an invite after the removal lets them in
//   again with the role it names.
//
// WorkOS is the stand-in in test/lib/workos-stand-in.ts, on a local port, so no WorkOS key is needed and nothing is
// emailed. "Accepts it" is the stand-in turning the invitation into a membership, and "signs in" is what the callback
// does with that membership (addMemberFromWorkos), then a session sealed here with WORKOS_COOKIE_PASSWORD, as the other
// gate scripts do. WorkOS staging is not asked anything: that needs its key and stays a check by hand.
//
// If CREA_EVIDENCE_DIR is set, it saves there what each command printed, each page it read without any cookie value,
// and the new member's Events page at 375 and 1280 px.
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { repo } from "../../scripts/live.ts";
import { startWorkosStandIn } from "../lib/workos-stand-in.ts";
import { designChecks } from "./lib/design-checks.ts";
import { ask, browserCookie, cookieFor, served } from "./lib/gate-runner.ts";
import { driveTeam } from "./lib/operator-store.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const NEXT = "npm run live -- operator-commands";
// This drive's own team, so a second drive on the same launched runner starts from nothing (driveTeam says why).
const TEAM = driveTeam();
const NEWCOMER = { email: "newcomer@example.com", name: "Noor Newcomer" };
const LEAD = { email: "lead@example.com", name: "Lin Lead" };

function save(file: string, text: string | Buffer): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), text);
}

function node(file: string, args: string[], env: Record<string, string>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [join(repo, file), ...args], { cwd: repo, env: { ...process.env, ...env }, encoding: "utf8", timeout: 120_000 }, (err, stdout, stderr) =>
      resolve({ code: err ? Number(err.code ?? 1) : 0, out: `${stdout}${err ? stderr.slice(-2000) : ""}` }),
    );
  });
}

async function main(): Promise<LiveResult> {
  const given = process.env.CREA_URL;
  if (!given) return { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
  if (!cookiePassword) return { ok: false, error: `WORKOS_COOKIE_PASSWORD is not set, so no session could be sealed, run doppler run -p crea -c dev -- ${NEXT}` };
  const runner = await served(given);
  const standIn = await startWorkosStandIn();
  const problems: string[] = [];
  const facts: Record<string, unknown> = { runner: runner.own ? "own" : "given", team: TEAM.slug };
  let n = 0;
  try {
    const { base, stateDir } = runner;
    // One operator command, as `npm run ops -- <args>` runs it. Its output is saved as evidence.
    const ops = async (...args: string[]) => {
      const run = await node("scripts/ops/ops.ts", [...args, "--local", stateDir], { WORKOS_API_KEY: standIn.key, CREA_WORKOS_URL: standIn.url });
      save(`ops-${String(++n).padStart(2, "0")}-${args[0]}.txt`, `$ npm run ops -- ${args.map((a) => (a.includes(" ") ? JSON.stringify(a) : a)).join(" ")}\n${run.out}exit ${run.code}\n`);
      const last = run.out.trim().split("\n").filter((l) => l.startsWith("{")).at(-1);
      return { ...run, done: last ? (JSON.parse(last) as Record<string, unknown>) : {} };
    };
    const helper = async (...args: string[]) => {
      const run = await node("test/live/lib/operator-store.ts", [stateDir, ...args], {});
      if (run.code !== 0) throw new Error(`test/live/lib/operator-store.ts ${args.join(" ")} failed: ${run.out.slice(-500)}`);
      return JSON.parse(run.out.trim().split("\n").at(-1) ?? "{}") as Record<string, unknown>;
    };
    const expect = (what: string, ok: boolean, detail = "") => {
      if (!ok) problems.push(`${what}${detail ? ` (${detail})` : ""}`);
    };
    // Accepting an invitation at the stand-in, then the callback's copy of each WorkOS membership the person holds.
    const acceptAndSignIn = async (email: string, name: string) => {
      const invitation = standIn.invitations.find((i) => i.email === email && i.state === "pending");
      const userId = invitation ? standIn.accept(invitation.id) : standIn.addUser(email);
      const joined = [];
      for (const m of standIn.memberships.filter((m) => m.user_id === userId && m.status === "active")) joined.push((await helper("arrive", m.organization_id, userId, m.role, name)).joined);
      return { userId, joined };
    };

    // create-team, twice.
    const made = await ops("create-team", TEAM.name, TEAM.slug, TEAM.zone);
    const madeAgain = await ops("create-team", TEAM.name, TEAM.slug, TEAM.zone);
    expect("create-team did not make the team and its WorkOS organization", made.code === 0 && made.done.ok === true && made.done.facts !== undefined && standIn.organizations.length === 1, made.out);
    expect("create-team run again changed something or failed", madeAgain.code === 0 && /already linked/.test(madeAgain.out) && standIn.organizations.length === 1, madeAgain.out);
    facts.workosOrganizations = standIn.organizations.length;

    // invite, twice: one email.
    const invited = await ops("invite", TEAM.slug, NEWCOMER.email, "member");
    const invitedAgain = await ops("invite", TEAM.slug, NEWCOMER.email, "member");
    const invitation = standIn.invitations.find((i) => i.email === NEWCOMER.email);
    const days = invitation ? Math.round((Date.parse(invitation.expires_at) - Date.now()) / 86_400_000) : null;
    expect("invite did not send one invitation as member", invited.code === 0 && invitedAgain.code === 0 && standIn.sent.filter((s) => s.email === NEWCOMER.email).length === 1 && invitation?.role_slug === "member", `${invited.out}${invitedAgain.out}`);
    expect("the invitation does not expire in 7 days", days === 7, String(days));
    facts.invitationsSent = standIn.sent.length;
    facts.invitationExpiresInDays = days;

    // The newcomer accepts, signs in, and lands on the team's empty Events page.
    const newcomer = await acceptAndSignIn(NEWCOMER.email, NEWCOMER.name);
    facts.newcomerJoined = newcomer.joined;
    const cookie = await cookieFor({ id: newcomer.userId, email: NEWCOMER.email }, cookiePassword, base);
    const landing = await ask(base, "/teams", "the newcomer", cookie, evidence, "page-1-teams-newcomer.txt");
    const page = await ask(base, `/o/${TEAM.slug}`, "the newcomer", cookie, evidence, "page-2-events-newcomer.txt");
    expect("the newcomer's /teams did not send them to their team's page", landing.status === 302 && landing.location === `/o/${TEAM.slug}`, `${landing.status} ${landing.location}`);
    expect("the newcomer's team page is not the Events page with the team's and their name", page.status === 200 && page.body.includes(">Events<") && page.body.includes(`>${TEAM.name}<`) && page.body.includes(`>${NEWCOMER.name}<`), String(page.status));
    facts.landedOn = landing.location;
    facts.newcomerPage = page.status;
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext();
      await context.addCookies(browserCookie(cookie, base));
      const tab = await context.newPage();
      for (const width of [375, 1280]) {
        await tab.setViewportSize({ width, height: 800 });
        await tab.goto(`${base}/teams`, { waitUntil: "networkidle" });
        await tab.evaluate(() => document.fonts.ready.then(() => undefined));
        if (width === 375) facts.seen = (await tab.locator("body").innerText()).replace(/\s+/g, " ").trim().slice(0, 120);
        save(`page-events-newcomer-${width}.png`, await tab.screenshot({ fullPage: true }));
      }
    } finally {
      await browser.close();
    }
    facts.design = await designChecks(`${base}/o/${TEAM.slug}`, browserCookie(cookie, base));
    expect("the newcomer's Events page fails the design checks", Array.isArray(facts.design) && (facts.design as unknown[]).length === 0, JSON.stringify(facts.design));

    // A lead files an event, which publishes at once; take-down, twice, takes it off the public page.
    await ops("invite", TEAM.slug, LEAD.email, "lead");
    const lead = await acceptAndSignIn(LEAD.email, LEAD.name);
    const filed = await helper("file", TEAM.slug, lead.userId);
    const eventId = String(filed.id);
    const before = await helper("public", TEAM.slug, eventId);
    const down = await ops("take-down", TEAM.slug, eventId);
    const downAgain = await ops("take-down", TEAM.slug, eventId);
    const after = await helper("public", TEAM.slug, eventId);
    const history = (await helper("history", eventId)).history as { action: string; actor_kind: string }[];
    expect("the lead's event was not public before the take-down", filed.status === "published" && before.public === "Open night", JSON.stringify(before));
    expect("take-down did not take the event off the public page", down.code === 0 && after.public === null, down.out);
    expect("take-down run twice did not leave one took_down history row by the operator", downAgain.code === 0 && /already taken down/.test(downAgain.out) && history.filter((h) => h.action === "took_down" && h.actor_kind === "operator").length === 1, JSON.stringify(history));
    facts.takeDown = { publicBefore: before.public !== null, publicAfter: after.public !== null, tookDownRows: history.filter((h) => h.action === "took_down").length };

    // remove-member while WorkOS fails: the row goes, the command says WorkOS needs a retry, and the gate refuses.
    standIn.failing.add("DELETE /user_management/organization_memberships");
    const failed = await ops("remove-member", TEAM.slug, NEWCOMER.email);
    standIn.failing.clear();
    expect("remove-member with WorkOS failing did not exit 1 saying the WorkOS step needs a retry", failed.code === 1 && /needs a retry/.test(failed.out) && failed.out.includes(`next: npm run ops -- remove-member ${TEAM.slug} ${NEWCOMER.email}`), failed.out);
    const refused = await ask(base, `/o/${TEAM.slug}`, "the removed newcomer", cookie, evidence, "page-3-events-removed.txt");
    const signInAgain = await helper("arrive", standIn.memberships.find((m) => m.user_id === newcomer.userId)?.organization_id ?? "", newcomer.userId, "member", NEWCOMER.name);
    const stillRefused = await ask(base, `/o/${TEAM.slug}`, "the removed newcomer, after signing in again", cookie, evidence, "page-4-events-removed-signed-in-again.txt");
    expect("the gate did not refuse the removed member on their next request", refused.status === 404, String(refused.status));
    expect("signing in again with the WorkOS membership left behind added the removed member back", signInAgain.joined === "removed" && stillRefused.status === 404, `${signInAgain.joined} ${stillRefused.status}`);
    facts.removedNextRequest = refused.status;
    facts.removedSignInAgain = signInAgain.joined;
    const retried = await ops("remove-member", TEAM.slug, NEWCOMER.email);
    const retriedAgain = await ops("remove-member", TEAM.slug, NEWCOMER.email);
    expect("the retry of remove-member did not delete the WorkOS membership", retried.code === 0 && retriedAgain.code === 0 && standIn.memberships.every((m) => m.user_id !== newcomer.userId), retried.out);

    // Invited back as a lead: an invited row, an invitation with that role, and in again with that role.
    const back = await ops("invite", TEAM.slug, NEWCOMER.email, "lead");
    const changes = (await helper("changes", TEAM.slug, newcomer.userId)).changes as { action: string; role: string | null }[];
    const rejoined = await acceptAndSignIn(NEWCOMER.email, NEWCOMER.name);
    const welcomeBack = await ask(base, `/o/${TEAM.slug}`, "the newcomer, invited back", cookie, evidence, "page-5-events-invited-back.txt");
    expect("invite after the removal did not write an invited row as lead", back.code === 0 && changes.at(-1)?.action === "invited" && changes.at(-1)?.role === "lead", JSON.stringify(changes));
    expect("the person invited back was not let in again", rejoined.joined.join() === "added" && welcomeBack.status === 200, `${rejoined.joined} ${welcomeBack.status}`);
    facts.changes = changes.map((c) => `${c.action}${c.role ? ` ${c.role}` : ""}`);
    facts.invitedBack = welcomeBack.status;
    facts.invitationsSent = standIn.sent.length;

    if (problems.length === 0) return { ok: true, ...facts };
    return { ok: false, error: `${problems.join("; ")}, run ${NEXT}`, ...facts };
  } finally {
    await standIn.close();
    await runner.stop();
  }
}

let result: LiveResult;
try {
  result = await main();
} catch (err) {
  result = { ok: false, error: `${(err as Error).message}, run ${NEXT}` };
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
