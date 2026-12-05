import { describe, it } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";
import crea from "../scripts/lint/crea.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester();
// oxlint exports no Rule type to write a plugin against, so the plugin types only the AST it reads.
const run = (name: keyof typeof crea.rules, tests: Parameters<RuleTester["run"]>[2]) =>
  tester.run(name, crea.rules[name] as unknown as Parameters<RuleTester["run"]>[1], tests);

run("fetch-needs-deadline", {
  valid: [
    "await fetch(url, { signal: AbortSignal.timeout(10_000) });",
    "await fetch(url, { method: 'POST', body, signal });",
    "await globalThis.fetch(url, { ...init, signal: deadline });",
    "await fetch(url, { 'signal': deadline });",
    "const key = 'signal'; await fetch(url, { [key]: null, signal: deadline });",
    "await client.fetch(url);",
  ],
  invalid: [
    { code: "await fetch(url);", errors: 1 },
    { code: "await fetch(url, { method: 'POST' });", errors: 1 },
    { code: "await fetch(url, init);", errors: 1 },
    { code: "await globalThis.fetch(url);", errors: 1 },
    { code: "await globalThis['fetch'](url);", errors: 1 },
    { code: "const signal = 'headers'; await fetch(url, { [signal]: {} });", errors: 1 },
    { code: "await fetch(url, { signal: deadline, ...init });", errors: 1 },
    { code: "const key = 'signal'; await fetch(url, { signal: deadline, [key]: null });", errors: 1 },
  ],
});
