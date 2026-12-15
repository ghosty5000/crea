import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { repo } from "../scripts/live.ts";

// push-secrets.ts runs doppler from PATH and wrangler from its own repository's node_modules. The test runs a
// copy of it in a folder where both are stand-ins, so it reads no Doppler config and nothing reaches Cloudflare.
const dir = mkdtempSync(join(tmpdir(), "crea-push-secrets-test-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
for (const file of ["scripts/live.ts", "scripts/ops/push-secrets.ts", "wrangler.jsonc"]) cpSync(join(repo, file), join(dir, file));
mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
mkdirSync(join(dir, "bin"));
symlinkSync(join(repo, "node_modules/wrangler"), join(dir, "node_modules/wrangler"));
// The stand-in for doppler prints the config the test hands it. The one for wrangler writes down how it was
// called and what it was sent, so a file that is not there means wrangler never ran.
writeFileSync(join(dir, "bin/doppler"), `#!/bin/sh\nprintf '%s' "$STAND_IN_CONFIG"\n`, { mode: 0o755 });
// With STAND_IN_FAIL set, it fails for the preview of that name, as wrangler does for a preview that no longer exists.
writeFileSync(
  join(dir, "node_modules/.bin/wrangler"),
  `#!/bin/sh\necho "wrangler $* <- $(cat)" >> "$STAND_IN_CALLS"\nif [ -n "$STAND_IN_FAIL" ]; then case "$*" in *"--name $STAND_IN_FAIL") exit 1;; esac; fi\n`,
  { mode: 0o755 },
);

const good = {
  WORKOS_API_KEY: "stand-in-api-key-value",
  WORKOS_CLIENT_ID: "stand-in-client-id-value",
  WORKOS_COOKIE_PASSWORD: randomBytes(16).toString("hex"),
  WORKOS_TEST_PASSWORD: "stand-in-test-password-value",
};

// Each run takes about two seconds to load wrangler, so the tests start their runs together, each with its own calls file.
let runs = 0;
function pushTo(to: string[], config: Record<string, string>, failFor = ""): Promise<{ status: number | string; printed: string; calls: string }> {
  const calls = join(dir, `wrangler-calls-${runs++}.txt`);
  const env = { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}`, STAND_IN_CONFIG: JSON.stringify(config), STAND_IN_CALLS: calls, STAND_IN_FAIL: failFor };
  return new Promise((resolve) => {
    execFile(process.execPath, ["scripts/ops/push-secrets.ts", "stg", ...to], { cwd: dir, env }, (err, stdout, stderr) => {
      resolve({ status: err?.code ?? 0, printed: `${stdout}${stderr}`, calls: existsSync(calls) ? readFileSync(calls, "utf8") : "" });
    });
  });
}
const push = (config: Record<string, string>) => pushTo(["deployed"], config);
const pushToPreview = (config: Record<string, string>) => pushTo(["previews", "m1-25-session-hardening"], config);

test("push-secrets sends wrangler the keys wrangler.jsonc requires, and prints their names and no value", async () => {
  assert.equal(good.WORKOS_COOKIE_PASSWORD.length, 32, "the shortest cookie password that may be pushed");
  const { status, printed, calls } = await push(good);
  assert.equal(status, 0, printed);
  const { WORKOS_TEST_PASSWORD, ...required } = good;
  // Since m1-25 the same request also removes the previous cookie key, which this config does not hold: null is how wrangler is told to delete.
  assert.equal(calls, `wrangler secret bulk <- ${JSON.stringify({ ...required, WORKOS_COOKIE_PASSWORD_PREVIOUS: null })}\n`);
  assert.match(printed, /pushed WORKOS_API_KEY, WORKOS_CLIENT_ID, WORKOS_COOKIE_PASSWORD from Doppler config stg/);
  for (const value of Object.values(good)) assert.ok(!printed.includes(value), "a value was printed");
});

test("push-secrets refuses a short cookie password and any placeholder before wrangler runs, naming the key and no value (review finding 4)", async () => {
  const refused: [key: keyof typeof good, value: string][] = [
    ["WORKOS_COOKIE_PASSWORD", randomBytes(16).toString("hex").slice(1)],
    ["WORKOS_COOKIE_PASSWORD", "placeholder-cookie-password-for-github-checks"],
    ["WORKOS_COOKIE_PASSWORD", "PLACEHOLDER-COOKIE-PASSWORD-FOR-GITHUB-CHECKS"],
    ["WORKOS_COOKIE_PASSWORD", `${randomBytes(32).toString("hex")}-Placeholder`],
    ["WORKOS_API_KEY", "placeholder-not-a-key"],
    ["WORKOS_API_KEY", "Placeholder-Not-A-Key"],
    ["WORKOS_CLIENT_ID", "client_placeholder"],
    ["WORKOS_CLIENT_ID", "client_PLACEHOLDER"],
  ];
  const configs = refused.map(([key, value]) => ({ ...good, [key]: value }));
  const answers = await Promise.all(configs.map(push));
  for (const [i, { status, printed, calls }] of answers.entries()) {
    const [key, value] = refused[i];
    assert.notEqual(status, 0, `case ${i}: ${key} was pushed as a ${value.length}-character value`);
    assert.equal(calls, "", `case ${i}: wrangler ran for a refused ${key}`);
    assert.ok(printed.includes(key), `case ${i}: the error does not name ${key}`);
    for (const secret of Object.values(configs[i])) assert.ok(!printed.includes(secret), `case ${i}: a value was printed for a refused ${key}`);
  }
});

// m1-25-session-hardening: the previous cookie key follows Doppler. wrangler's bulk commands set a key sent as text
// and delete a key sent as null, in one request, so what the stand-in was sent is what the Worker ends up with.
const PREVIOUS = "WORKOS_COOKIE_PASSWORD_PREVIOUS";
const { WORKOS_TEST_PASSWORD: _notPushed, ...requiredKeys } = good;
const sentWith = (previous: string | null) => JSON.stringify({ ...requiredKeys, [PREVIOUS]: previous });

test("push-secrets pushes the previous cookie key when Doppler holds one, and prints its name and no value", async () => {
  const previous = randomBytes(16).toString("hex");
  assert.equal(previous.length, 32, "the shortest previous key that may be pushed");
  const withPrevious = { ...good, [PREVIOUS]: previous };
  const [deployed, previews] = await Promise.all([push(withPrevious), pushToPreview(withPrevious)]);
  assert.equal(deployed.status, 0, deployed.printed);
  assert.equal(deployed.calls, `wrangler secret bulk <- ${sentWith(previous)}\n`);
  assert.match(deployed.printed, /pushed WORKOS_COOKIE_PASSWORD_PREVIOUS from Doppler config stg to the deployed Worker/);
  assert.equal(previews.status, 0, previews.printed);
  assert.equal(
    previews.calls,
    [`wrangler preview base-config secret bulk <- ${sentWith(previous)}`, `wrangler preview secret bulk --name m1-25-session-hardening <- ${sentWith(previous)}`, ""].join("\n"),
  );
  for (const { printed } of [deployed, previews]) for (const value of Object.values(withPrevious)) assert.ok(!printed.includes(value), "a value was printed");
});

test("push-secrets run with no previous key in Doppler leaves none on the Worker, even when one was there before", async () => {
  // The run that put one there, then the three ways Doppler can hold none: the key deleted, the key left empty, and a
  // config that never had it. Each later run tells wrangler to delete the key and never asks whether one is there.
  const before = await push({ ...good, [PREVIOUS]: randomBytes(32).toString("hex") });
  assert.equal(before.status, 0, before.printed);
  assert.ok(!before.calls.includes(`"${PREVIOUS}":null`), "the first run was meant to push a previous key");
  const [deleted, empty, previews] = await Promise.all([push(good), push({ ...good, [PREVIOUS]: "" }), pushToPreview(good)]);
  for (const run of [deleted, empty]) {
    assert.equal(run.status, 0, run.printed);
    assert.equal(run.calls, `wrangler secret bulk <- ${sentWith(null)}\n`);
    assert.match(run.printed, /left no WORKOS_COOKIE_PASSWORD_PREVIOUS on the deployed Worker, because Doppler config stg holds none/);
  }
  assert.equal(previews.status, 0, previews.printed);
  assert.equal(
    previews.calls,
    [`wrangler preview base-config secret bulk <- ${sentWith(null)}`, `wrangler preview secret bulk --name m1-25-session-hardening <- ${sentWith(null)}`, ""].join("\n"),
  );
});

test("push-secrets refuses a previous cookie key that is too short or a placeholder before wrangler runs, naming the key and no value", async () => {
  const refused = [
    randomBytes(16).toString("hex").slice(1),
    "0123456789",
    "placeholder-cookie-password-for-github-checks",
    "PLACEHOLDER-COOKIE-PASSWORD-FOR-GITHUB-CHECKS",
    `${randomBytes(32).toString("hex")}-Placeholder`,
  ];
  const configs = refused.map((value) => ({ ...good, [PREVIOUS]: value }));
  const answers = await Promise.all(configs.flatMap((config) => [push(config), pushToPreview(config)]));
  for (const [i, { status, printed, calls }] of answers.entries()) {
    const value = refused[Math.floor(i / 2)];
    assert.notEqual(status, 0, `case ${i}: a ${value.length}-character previous key was pushed`);
    assert.equal(calls, "", `case ${i}: wrangler ran for a refused previous key`);
    assert.ok(printed.includes(PREVIOUS), `case ${i}: the error does not name ${PREVIOUS}`);
    for (const secret of Object.values(configs[Math.floor(i / 2)])) assert.ok(!printed.includes(secret), `case ${i}: a value was printed for a refused previous key`);
  }
});

test("push-secrets tries every named preview when one fails, and names the ones that did not get the keys (m1-25 evaluator finding)", async () => {
  // The leak procedure: a closed branch named first must not leave the open previews after it with the leaked key.
  const run = await pushTo(["previews", "stale-branch", "open-pr-a", "open-pr-b"], good, "stale-branch");
  assert.notEqual(run.status, 0, run.printed);
  for (const name of ["stale-branch", "open-pr-a", "open-pr-b"]) assert.match(run.calls, new RegExp(`--name ${name} <- `), `${name} was not tried`);
  assert.match(run.printed, /these did not get the keys: the preview stale-branch\. Every other target was pushed to/);
  assert.match(run.printed, /left no WORKOS_COOKIE_PASSWORD_PREVIOUS on the preview open-pr-b/);
});
