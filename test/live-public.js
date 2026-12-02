import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed } from "../src/records.js";
import { approve } from "../src/publish.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const seedPath = join(root, "data/seed.json");
const serverJs = join(root, "src/server.js");
const publicPath = "/events/winter-screening";

const guest = [
  "Film Club",
  "Winter screening",
  "Student center room 1",
  "One public screening of a student film.",
  'datetime="2026-12-20T19:00:00-05:00"',
  "December 20, 2026, 7:00 PM",
];

let current = null;

process.on("exit", () => {
  if (current && current.exitCode === null && current.signalCode === null) {
    current.kill("SIGKILL");
  }
});

function get(path) {
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: "127.0.0.1", port: 4317, path, method: "GET" },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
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

function start(seed) {
  const child = spawn(process.execPath, [serverJs, seed], {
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

async function getReady(path, child) {
  await started(child);
  return get(path);
}

function writeSnapshot() {
  const { organization, proposal } = loadSeed(seedPath);
  const dir = mkdtempSync(join(tmpdir(), "crea-public-"));
  try {
    writeFileSync(
      join(dir, "snapshot.json"),
      JSON.stringify({ organization, proposal: approve(proposal) }),
    );
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  return dir;
}

async function withServer(seed, fn) {
  const child = start(seed);
  try {
    return await fn(child);
  } finally {
    await stop(child);
    if (current === child) current = null;
  }
}

function assertPass(firstRoot, firstPublic, secondRoot, secondPublic) {
  const problems = [];
  if (firstRoot.status !== 404) problems.push("first GET /");
  if (secondRoot.status !== 404) problems.push("second GET /");
  if (firstPublic.status !== 404 || firstPublic.body.includes("Winter screening")) {
    problems.push("first public response");
  }
  if (secondPublic.status !== 200) problems.push("second public status");
  for (const text of guest) {
    if (!secondPublic.body.includes(text)) problems.push(`missing ${text}`);
  }
  if (problems.length > 0) throw new Error(problems.join(", "));
}

async function runLive() {
  let dir;
  try {
    const first = await withServer(seedPath, async (child) => {
      const rootRes = await getReady("/", child);
      console.log(`${rootRes.status} /`);
      const eventRes = await get(publicPath);
      console.log(`${eventRes.status} ${publicPath}`);
      return { rootRes, eventRes };
    });

    dir = writeSnapshot();
    const second = await withServer(join(dir, "snapshot.json"), async (child) => {
      const rootRes = await getReady("/", child);
      console.log(`${rootRes.status} /`);
      const eventRes = await get(publicPath);
      console.log(`${eventRes.status} ${publicPath}`);
      return { rootRes, eventRes };
    });

    assertPass(first.rootRes, first.eventRes, second.rootRes, second.eventRes);
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

async function runBench() {
  const dir = writeSnapshot();
  try {
    await withServer(join(dir, "snapshot.json"), async (child) => {
      await getReady(publicPath, child);
      const times = [];
      let errors = 0;
      for (let i = 0; i < 10; i++) {
        const start = performance.now();
        try {
          const res = await get(publicPath);
          times.push(performance.now() - start);
          if (res.status !== 200) errors += 1;
        } catch {
          errors += 1;
        }
      }
      const sorted = [...times].sort((a, b) => a - b);
      const median = sorted.length >= 6 ? (sorted[4] + sorted[5]) / 2 : 0;
      const range = sorted.length === 0 ? 0 : sorted.at(-1) - sorted[0];
      console.log(
        `get_ms median=${median.toFixed(3)} range=${range.toFixed(3)} errors=${errors} n=10`,
      );
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

try {
  if (process.argv.includes("--bench")) await runBench();
  else await runLive();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
