#!/usr/bin/env node
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");
const runDir = join(here, "run");
const pidFile = join(runDir, "server.pid");
const logFile = join(runDir, "server.log");
const cookieFile = join(runDir, "session.cookie");
const evidenceDir = join(here, "evidence/publish");
const proposalPath = "/proposals/winter-screening";
const approvePath = "/proposals/winter-screening/approve";
const publicPath = "/events/winter-screening";
const VERIFY = "node .cursor/skills/verify-crea/verify.mjs";
const LEAD = "film-club-lead";

function http(method, path, { form, cookie } = {}) {
  const headers = {};
  const body = form === undefined ? "" : new URLSearchParams(form).toString();
  if (form !== undefined) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    headers["content-length"] = Buffer.byteLength(body);
  }
  if (cookie !== undefined) headers.cookie = `crea-session=${cookie}`;
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: "127.0.0.1", port: 4317, path, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            location: res.headers.location ?? "",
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

async function postSignIn(member, password) {
  const res = await http("POST", "/sign-in", { form: { member, password } });
  const pair = res.setCookie.map((line) => line.match(/^crea-session=([^;]+)/)).find(Boolean);
  return { ...res, cookie: pair?.[1] ?? null };
}

function leadPassword() {
  const seed = JSON.parse(readFileSync(join(repo, "data/seed.json"), "utf8"));
  return seed.organization.members.find((member) => member.id === LEAD).password;
}

function option(name) {
  const at = process.argv.indexOf(`--${name}`, 3);
  return at === -1 ? undefined : process.argv[at + 1];
}

function portOpen() {
  return new Promise((resolve) => {
    const socket = connect(4317, "127.0.0.1");
    socket.once("connect", () => {
      socket.end();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readPid() {
  return Number(readFileSync(pidFile, "utf8").trim());
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function launch() {
  mkdirSync(runDir, { recursive: true });
  const fd = openSync(logFile, "w");
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: repo,
    detached: true,
    stdio: ["ignore", fd, fd],
  });
  child.unref();
  closeSync(fd);
  for (let i = 0; i < 20; i++) {
    await sleep(100);
    const log = readFileSync(logFile, "utf8");
    if (log.includes("listening\n")) {
      writeFileSync(pidFile, `${child.pid}\n`);
      return child.pid;
    }
    if (!alive(child.pid)) throw new Error("server exited before listening");
  }
  process.kill(child.pid, "SIGTERM");
  throw new Error("server did not listen");
}

async function doctor() {
  const pid = readPid();
  if (!alive(pid)) throw new Error(`pid ${pid} is not running`);
  const lead = await postSignIn(LEAD, leadPassword());
  if (lead.status !== 303 || lead.cookie === null) {
    throw new Error(`lead sign-in returned ${lead.status}`);
  }
  const page = await http("GET", proposalPath, { cookie: lead.cookie });
  if (page.status !== 200) throw new Error(`proposal page ${page.status}`);
  if (!page.body.includes(">Publish</button>")) throw new Error("Publish button missing");
  if (!page.body.includes("Winter screening")) throw new Error("screening title missing");
  console.log(`doctor pid=${pid} proposal=200 publish=yes`);
}

async function drivePublish() {
  await doctor();
  mkdirSync(evidenceDir, { recursive: true });
  const beforePublic = await http("GET", publicPath);
  const beforeProposal = await http("GET", proposalPath);
  const posted = await http("POST", approvePath);
  const afterPublic = await http("GET", publicPath);
  writeFileSync(
    join(evidenceDir, "before-public.txt"),
    `${beforePublic.status} ${publicPath}\n${beforePublic.body}\n`,
  );
  writeFileSync(
    join(evidenceDir, "before-proposal.txt"),
    `${beforeProposal.status} ${proposalPath}\n${beforeProposal.body}\n`,
  );
  writeFileSync(
    join(evidenceDir, "post.txt"),
    `${posted.status} location=${posted.location}\n`,
  );
  writeFileSync(
    join(evidenceDir, "after-public.txt"),
    `${afterPublic.status} ${publicPath}\n${afterPublic.body}\n`,
  );
  const problems = [];
  if (beforePublic.status !== 404 || beforePublic.body.includes("Winter screening")) {
    problems.push("public page was visible before Publish");
  }
  if (beforeProposal.status !== 200 || !beforeProposal.body.includes(">Publish</button>")) {
    problems.push("proposal page had no Publish button");
  }
  if (posted.status !== 303 || posted.location !== publicPath) {
    problems.push(`POST returned ${posted.status} location=${posted.location}`);
  }
  if (afterPublic.status !== 200 || !afterPublic.body.includes("<h1>Winter screening</h1>")) {
    problems.push("public page did not show the screening");
  }
  if (afterPublic.body.includes(">Publish</button>")) {
    problems.push("public page included Publish");
  }
  if (problems.length > 0) throw new Error(problems.join(", "));
  console.log("drive-publish pass");
}

async function signIn() {
  const member = option("member");
  const password = option("password");
  if (member === undefined || password === undefined) {
    return {
      ok: false,
      error: `sign-in needs --member and --password, run ${VERIFY} sign-in --member ${LEAD} --password <password from data/seed.json>`,
    };
  }
  rmSync(cookieFile, { force: true });
  const res = await postSignIn(member, password);
  if (res.status === 401) {
    return {
      ok: false,
      status: 401,
      error: `wrong member id or password for ${member}, run ${VERIFY} sign-in with a member id and password from data/seed.json`,
    };
  }
  if (res.status !== 303 || res.cookie === null) {
    return {
      ok: false,
      status: res.status,
      error: `sign-in returned ${res.status} without a crea-session cookie, run ${VERIFY} doctor`,
    };
  }
  mkdirSync(runDir, { recursive: true });
  writeFileSync(cookieFile, res.cookie);
  return { ok: true, member, location: res.location };
}

function ms(n) {
  return Number(n.toFixed(3));
}

async function benchSignIn() {
  const password = leadPassword();
  await postSignIn(LEAD, password);
  const times = [];
  let errors = 0;
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    const res = await postSignIn(LEAD, password);
    times.push(performance.now() - start);
    if (res.status !== 303 || res.cookie === null) errors += 1;
  }
  times.sort((a, b) => a - b);
  const numbers = {
    median: ms((times[4] + times[5]) / 2),
    range: ms(times[9] - times[0]),
    errors,
    n: 10,
  };
  if (errors === 0) return { ok: true, ...numbers };
  return {
    ok: false,
    error: `${errors} of 10 sign-ins were not 303 with a crea-session cookie, run ${VERIFY} doctor`,
    ...numbers,
  };
}

async function printJson(run) {
  let result;
  try {
    result = await run();
  } catch (err) {
    const next = err.code === "ECONNREFUSED" ? "launch" : "doctor";
    result = { ok: false, error: `${err.message}, run ${VERIFY} ${next}` };
  }
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}

function cleanup() {
  const pid = readPid();
  if (alive(pid)) process.kill(pid, "SIGTERM");
  rmSync(pidFile, { force: true });
  rmSync(logFile, { force: true });
  rmSync(cookieFile, { force: true });
  console.log(`cleanup stopped ${pid}`);
}

const command = process.argv[2];
try {
  if (command === "launch") {
    if (await portOpen()) throw new Error("port 4317 is already open");
    const pid = await launch();
    console.log(`launch pid=${pid}`);
  } else if (command === "doctor") {
    await doctor();
  } else if (command === "sign-in") {
    await printJson(signIn);
  } else if (command === "bench-sign-in") {
    await printJson(benchSignIn);
  } else if (command === "drive-publish") {
    await drivePublish();
  } else if (command === "cleanup") {
    cleanup();
  } else {
    throw new Error("use launch, doctor, sign-in, bench-sign-in, drive-publish, or cleanup");
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
