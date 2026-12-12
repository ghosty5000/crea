// The planned key change's first command, taken from docs/runbook.md and run against a stand-in for doppler.
// A copy that fails must stop the operator: step 2 replaces the current key, and without a saved previous key
// everyone is signed out.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { repo } from "../scripts/live.ts";

const runbook = readFileSync(join(repo, "docs/runbook.md"), "utf8");
const commands = runbook.split("\n").filter((line) => line.includes("doppler secrets set WORKOS_COOKIE_PASSWORD_PREVIOUS"));
const copy = (commands[0] ?? "").trim().replaceAll("<config>", "stg");

const dir = mkdtempSync(join(tmpdir(), "crea-runbook-test-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const saved = join(dir, "saved");

// The stand-in answers `secrets get` with DOPPLER_GET_PRINTS and status DOPPLER_GET_STATUS, and on `secrets set`
// writes what it is piped to the file `saved`, unless DOPPLER_SET_STATUS says the write failed.
writeFileSync(
  join(dir, "doppler"),
  [
    "#!/bin/sh",
    'if [ "$2" = get ]; then printf \'%s\' "$DOPPLER_GET_PRINTS"; exit "${DOPPLER_GET_STATUS:-0}"; fi',
    'if [ "${DOPPLER_SET_STATUS:-0}" != 0 ]; then cat > /dev/null; exit "$DOPPLER_SET_STATUS"; fi',
    `cat > ${JSON.stringify(saved)}`,
  ].join("\n"),
);
chmodSync(join(dir, "doppler"), 0o755);

function run(env: Record<string, string>) {
  rmSync(saved, { force: true });
  return spawnSync("sh", ["-c", copy], { encoding: "utf8", env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, ...env } });
}

test("the runbook has one command that copies the current key to the previous key", () => {
  assert.equal(commands.length, 1);
});

test("a copy that works saves the current key and succeeds", () => {
  const ran = run({ DOPPLER_GET_PRINTS: "the-current-key" });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(readFileSync(saved, "utf8"), "the-current-key");
  assert.doesNotMatch(ran.stdout + ran.stderr, /the-current-key/);
});

test("a write that fails ends the command with a failing status and tells the operator to stop", () => {
  const ran = run({ DOPPLER_GET_PRINTS: "the-current-key", DOPPLER_SET_STATUS: "1" });
  assert.notEqual(ran.status, 0);
  assert.match(ran.stderr, /STOP/);
  assert.doesNotMatch(ran.stdout + ran.stderr, /the-current-key/);
});

test("a read that fails writes nothing, fails and tells the operator to stop", () => {
  const ran = run({ DOPPLER_GET_PRINTS: "", DOPPLER_GET_STATUS: "1" });
  assert.notEqual(ran.status, 0);
  assert.match(ran.stderr, /STOP/);
  assert.equal(existsSync(saved), false);
});

test("a read that gives nothing writes nothing, fails and tells the operator to stop", () => {
  const ran = run({ DOPPLER_GET_PRINTS: "" });
  assert.notEqual(ran.status, 0);
  assert.match(ran.stderr, /STOP/);
  assert.equal(existsSync(saved), false);
});
