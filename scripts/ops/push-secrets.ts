// node scripts/ops/push-secrets.ts <doppler config> deployed
// node scripts/ops/push-secrets.ts <doppler config> previews [<preview name>...]
//
// Copies the keys named under secrets.required in wrangler.jsonc from one Doppler config of project crea to
// Cloudflare. It needs `doppler login` and `wrangler login` on this machine. Until m1-24-go-live both targets get stg.
//
// deployed  The Worker that serves main: wrangler secret bulk.
// previews  The base config every later preview starts from: wrangler preview base-config secret bulk.
//           A preview that already exists keeps its old keys, so each one named here is pushed to as well:
//           wrangler preview secret bulk --name <preview name>. A preview's name is its branch name.
//
// It prints the names of the keys and never a value. The values go from doppler to wrangler through a pipe,
// so they are never written to a file or put on a command line.
//
// It pushes nothing when a key's value says placeholder, in any letter case, or when WORKOS_COOKIE_PASSWORD
// is shorter than 32 characters. A deployed build refuses such a cookie password, and WorkOS such a key.
//
// The previous cookie key, WORKOS_COOKIE_PASSWORD_PREVIOUS, follows Doppler in both directions, in the same request
// as the other keys. When the config holds one it is pushed, under the same two rules. When the config holds none
// it is removed from the target, whether or not one was there, so deleting it in Doppler and pushing again is all
// that the last step of a planned key change and the leak procedure take (docs/runbook.md, "Changing the cookie key").
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { unstable_readConfig } from "wrangler";
import { repo } from "../live.ts";

const PREVIOUS = "WORKOS_COOKIE_PASSWORD_PREVIOUS";
const USAGE = "usage: node scripts/ops/push-secrets.ts <doppler config> deployed | previews [<preview name>...]";
const [config, target, ...previews] = process.argv.slice(2);
if (!config || (target !== "deployed" && target !== "previews") || (target === "deployed" && previews.length > 0)) {
  console.error(USAGE);
  process.exit(1);
}

const names = unstable_readConfig({ config: join(repo, "wrangler.jsonc") }).secrets?.required ?? [];
if (names.length === 0) throw new Error("wrangler.jsonc names no keys under secrets.required");

const doppler = spawnSync("doppler", ["secrets", "download", "--project", "crea", "--config", config, "--no-file", "--format", "json"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
if (doppler.status !== 0) throw new Error(`doppler could not read config ${config} of project crea, run doppler login`);
const all: Record<string, unknown> = JSON.parse(doppler.stdout);
const keys: Record<string, string> = {};
for (const name of names) {
  const value = all[name];
  if (typeof value !== "string" || value === "") throw new Error(`Doppler config ${config} has no ${name}`);
  if (value.toLowerCase().includes("placeholder")) throw new Error(`${name} in Doppler config ${config} is a placeholder, so nothing was pushed`);
  if (name === "WORKOS_COOKIE_PASSWORD" && value.length < 32) throw new Error(`${name} in Doppler config ${config} is shorter than 32 characters, so nothing was pushed`);
  keys[name] = value;
}
// wrangler.jsonc cannot name the previous key, because a key named there must be on every Worker. Doppler holds
// none when the name is missing or its value is empty.
const held = all[PREVIOUS] ?? "";
if (typeof held !== "string") throw new Error(`${PREVIOUS} in Doppler config ${config} is not text, so nothing was pushed`);
const previous: string = held;
if (previous.toLowerCase().includes("placeholder")) throw new Error(`${PREVIOUS} in Doppler config ${config} is a placeholder, so nothing was pushed`);
if (previous !== "" && previous.length < 32) throw new Error(`${PREVIOUS} in Doppler config ${config} is shorter than 32 characters, so nothing was pushed`);
// What wrangler is sent. It removes a key whose value is null, and leaves alone a key that was never there.
const sent: Record<string, string | null> = { ...keys, [PREVIOUS]: previous === "" ? null : previous };

// Wrangler names the keys it saved. Should a value ever show in its output, it is hidden before printing.
function hidden(text: string): string {
  return [...Object.values(keys), ...(previous === "" ? [] : [previous])].reduce((shown, value) => shown.replaceAll(value, "<hidden>"), text);
}

function push(to: string, args: string[]): void {
  const wrangler = spawnSync(join(repo, "node_modules/.bin/wrangler"), args, { cwd: repo, input: JSON.stringify(sent), encoding: "utf8" });
  process.stdout.write(hidden(`${wrangler.stdout}${wrangler.stderr}`));
  if (wrangler.status !== 0) throw new Error(`wrangler ${args.join(" ")} failed, so ${to} did not get the keys`);
  console.log(`pushed ${names.join(", ")} from Doppler config ${config} to ${to}`);
  if (previous === "") console.log(`left no ${PREVIOUS} on ${to}, because Doppler config ${config} holds none`);
  else console.log(`pushed ${PREVIOUS} from Doppler config ${config} to ${to}: sessions sealed with it still open, so delete it from Doppler and push again in 7 days`);
}

if (target === "deployed") {
  push("the deployed Worker", ["secret", "bulk"]);
} else {
  // Every named preview is tried, even after one fails: in the leak procedure a preview skipped because an earlier
  // name was closed or mistyped would keep the leaked key. The failures are named together at the end.
  const failed: string[] = [];
  const attempt = (to: string, args: string[]) => {
    try {
      push(to, args);
    } catch (err) {
      console.error((err as Error).message);
      failed.push(to);
    }
  };
  attempt("the base config of later previews", ["preview", "base-config", "secret", "bulk"]);
  for (const preview of previews) attempt(`the preview ${preview}`, ["preview", "secret", "bulk", "--name", preview]);
  if (failed.length > 0) throw new Error(`these did not get the keys: ${failed.join("; ")}. Every other target was pushed to. Fix or drop those names and run again`);
}
