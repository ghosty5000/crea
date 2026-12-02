import { spawn } from "node:child_process";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed } from "../src/records.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const seedPath = join(root, "data/seed.json");
const serverJs = join(root, "src/server.js");
const proposalPath = "/proposals/winter-screening/approve";
const publicPath = "/events/winter-screening";
const LEAD = "film-club-lead";
const leadPassword = loadSeed(seedPath).organization.members.find(
  (member) => member.id === LEAD,
).password;

let current = null;

process.on("exit", () => {
  if (current && current.exitCode === null && current.signalCode === null) {
    current.kill("SIGKILL");
  }
});

function call(method, path, { cookie, form } = {}) {
  const headers = {};
  const body = form === undefined ? "" : new URLSearchParams(form).toString();
  if (form !== undefined) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    headers["content-length"] = Buffer.byteLength(body);
  }
  if (cookie !== undefined) headers.cookie = cookie;
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: "127.0.0.1", port: 4317, path, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            location: res.headers.location,
            setCookie: res.headers["set-cookie"] ?? [],
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function signInLead() {
  const res = await call("POST", "/sign-in", { form: { member: LEAD, password: leadPassword } });
  const cookie = res.setCookie
    .map((line) => line.split(";")[0])
    .find((pair) => pair.startsWith("crea-session="));
  if (res.status !== 303 || cookie === undefined) {
    throw new Error(`lead sign-in returned ${res.status}`);
  }
  return { status: res.status, cookie };
}

function stop(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), 1000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

function start() {
  const child = spawn(process.execPath, [serverJs, seedPath], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  current = child;
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  child.stderrText = () => stderr;
  return child;
}

function started(child) {
  return new Promise((resolve, reject) => {
    let stdout = "";
    const timer = setTimeout(() => finish(new Error("server did not listen")), 1000);
    function finish(err) {
      clearTimeout(timer);
      child.stdout.off("data", onData);
      child.off("exit", onExit);
      if (err) reject(err);
      else resolve();
    }
    function onData(chunk) {
      stdout += chunk;
      if (stdout.includes("listening\n")) finish();
    }
    function onExit(code) {
      finish(new Error(`server exited ${code}: ${child.stderrText()}`));
    }
    child.stdout.on("data", onData);
    child.on("exit", onExit);
  });
}

async function withServer(fn) {
  const child = start();
  try {
    await started(child);
    return await fn();
  } finally {
    await stop(child);
    if (current === child) current = null;
  }
}

function print(status, path) {
  console.log(`${status} ${path}`);
}

async function runLive() {
  await withServer(async () => {
    const rootRes = await call("GET", "/");
    print(rootRes.status, "/");
    const hidden = await call("GET", publicPath);
    print(hidden.status, publicPath);
    const lead = await signInLead();
    print(lead.status, "/sign-in");
    const first = await call("POST", proposalPath, { cookie: lead.cookie });
    print(first.status, proposalPath);
    const page = await call("GET", publicPath);
    print(page.status, publicPath);
    const second = await call("POST", proposalPath, { cookie: lead.cookie });
    print(second.status, proposalPath);

    const problems = [];
    if (rootRes.status !== 404) problems.push("GET /");
    if (hidden.status !== 404) problems.push("public page before publish");
    if (first.status !== 303 || first.location !== publicPath) problems.push("first POST");
    if (page.status !== 200 || !page.body.includes("Winter screening")) problems.push("public page");
    if (second.status !== 303 || second.location !== publicPath) problems.push("second POST");
    if (problems.length > 0) throw new Error(problems.join(", "));
  });
}

async function once() {
  return withServer(async () => {
    const { cookie } = await signInLead();
    const start = performance.now();
    const posted = await call("POST", proposalPath, { cookie });
    const page = await call("GET", publicPath);
    return {
      elapsed: performance.now() - start,
      error: posted.status !== 303 || page.status !== 200,
    };
  });
}

async function runBench() {
  await once();
  const times = [];
  let errors = 0;
  for (let i = 0; i < 10; i++) {
    try {
      const sample = await once();
      times.push(sample.elapsed);
      if (sample.error) errors += 1;
    } catch {
      errors += 1;
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted.length >= 6 ? (sorted[4] + sorted[5]) / 2 : 0;
  const range = sorted.length === 0 ? 0 : sorted.at(-1) - sorted[0];
  console.log(
    `approve_get_ms median=${median.toFixed(3)} range=${range.toFixed(3)} errors=${errors} n=10`,
  );
  if (errors !== 0) process.exitCode = 1;
}

try {
  if (process.argv.includes("--bench")) await runBench();
  else await runLive();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
