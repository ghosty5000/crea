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
writeFileSync(join(dir, "node_modules/.bin/wrangler"), `#!/bin/sh\necho "wrangler $* <- $(cat)" >> "$STAND_IN_CALLS"\n`, { mode: 0o755 });

const good = {
  WORKOS_API_KEY: "stand-in-api-key-value",
  WORKOS_CLIENT_ID: "stand-in-client-id-value",
  WORKOS_COOKIE_PASSWORD: randomBytes(16).toString("hex"),
  WORKOS_TEST_PASSWORD: "stand-in-test-password-value",
};

// Each run takes about two seconds to load wrangler, so the tests start their runs together, each with its own calls file.
let runs = 0;
function push(config: Record<string, string>): Promise<{ status: number | string; printed: string; calls: string }> {
  const calls = join(dir, `wrangler-calls-${runs++}.txt`);
  const env = { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}`, STAND_IN_CONFIG: JSON.stringify(config), STAND_IN_CALLS: calls };
  return new Promise((resolve) => {
    execFile(process.execPath, ["scripts/ops/push-secrets.ts", "stg", "deployed"], { cwd: dir, env }, (err, stdout, stderr) => {
      resolve({ status: err?.code ?? 0, printed: `${stdout}${stderr}`, calls: existsSync(calls) ? readFileSync(calls, "utf8") : "" });
    });
  });
}

test("push-secrets sends wrangler the keys wrangler.jsonc requires, and prints their names and no value", async () => {
  assert.equal(good.WORKOS_COOKIE_PASSWORD.length, 32, "the shortest cookie password that may be pushed");
  const { status, printed, calls } = await push(good);
  assert.equal(status, 0, printed);
  const { WORKOS_TEST_PASSWORD, ...required } = good;
  assert.equal(calls, `wrangler secret bulk <- ${JSON.stringify(required)}\n`);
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
