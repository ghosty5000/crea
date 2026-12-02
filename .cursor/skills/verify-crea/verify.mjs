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
const fileEvidenceDir = join(here, "evidence/file");
const proposalPath = "/proposals/winter-screening";
const approvePath = "/proposals/winter-screening/approve";
const publicPath = "/events/winter-screening";
const springPath = "/proposals/spring-screening";
const springApprovePath = "/proposals/spring-screening/approve";
const springPublicPath = "/events/spring-screening";
const VERIFY = "node .cursor/skills/verify-crea/verify.mjs";
const LEAD = "film-club-lead";
const MEMBER = "film-club-member";
const SPRING = {
  title: "Spring screening",
  startsAt: "2026-04-12T19:00",
  place: "Student center room 1",
  summary: "One public screening of a student film.",
};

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

function seedPassword(memberId) {
  const seed = JSON.parse(readFileSync(join(repo, "data/seed.json"), "utf8"));
  return seed.organization.members.find((member) => member.id === memberId)?.password;
}

function leadPassword() {
  return seedPassword(LEAD);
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

function launchedPid() {
  const pid = readPid();
  if (!alive(pid)) throw new Error(`pid ${pid} is not running`);
  return pid;
}

async function doctor() {
  const pid = launchedPid();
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
  launchedPid();
  mkdirSync(evidenceDir, { recursive: true });
  const unsigned = await http("POST", approvePath);
  const beforePublic = await http("GET", publicPath);
  const lead = await postSignIn(LEAD, leadPassword());
  if (lead.status !== 303 || lead.cookie === null) {
    throw new Error(`lead sign-in returned ${lead.status}`);
  }
  const beforeProposal = await http("GET", proposalPath, { cookie: lead.cookie });
  const posted = await http("POST", approvePath, { cookie: lead.cookie });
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
  const statuses = {
    unsigned: unsigned.status,
    beforePublic: beforePublic.status,
    signIn: lead.status,
    proposal: beforeProposal.status,
    post: posted.status,
    afterPublic: afterPublic.status,
  };
  const problems = [];
  if (unsigned.status !== 303 || unsigned.location !== "/sign-in") {
    problems.push(`POST with no cookie returned ${unsigned.status} location=${unsigned.location}`);
  }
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
  if (problems.length === 0) return { ok: true, ...statuses };
  return {
    ok: false,
    error: `${problems.join(", ")}, run ${VERIFY} cleanup and then ${VERIFY} launch`,
    ...statuses,
  };
}

async function fileProposal() {
  launchedPid();
  mkdirSync(fileEvidenceDir, { recursive: true });
  const member = await postSignIn(MEMBER, seedPassword(MEMBER));
  if (member.status !== 303 || member.cookie === null) {
    throw new Error(`member sign-in returned ${member.status}`);
  }
  const form = await http("GET", "/proposals/new", { cookie: member.cookie });
  const posted = await http("POST", "/proposals/new", { cookie: member.cookie, form: SPRING });
  const again = await http("POST", "/proposals/new", { cookie: member.cookie, form: SPRING });
  const beforePublic = await http("GET", springPublicPath);
  const lead = await postSignIn(LEAD, leadPassword());
  if (lead.status !== 303 || lead.cookie === null) {
    throw new Error(`lead sign-in returned ${lead.status}`);
  }
  const approved = await http("POST", springApprovePath, { cookie: lead.cookie });
  const afterPublic = await http("GET", springPublicPath);
  const winter = await http("GET", publicPath);
  writeFileSync(
    join(fileEvidenceDir, "before-public.txt"),
    `${beforePublic.status} ${springPublicPath}\n${beforePublic.body}\n`,
  );
  writeFileSync(
    join(fileEvidenceDir, "post.txt"),
    `${posted.status} location=${posted.location}\n`,
  );
  writeFileSync(
    join(fileEvidenceDir, "after-public.txt"),
    `${afterPublic.status} ${springPublicPath}\n${afterPublic.body}\n`,
  );
  const result = {
    id: posted.location.replace(/^\/proposals\//, ""),
    memberSignIn: member.status,
    form: form.status,
    post: posted.status,
    again: again.status,
    beforePublic: beforePublic.status,
    leadSignIn: lead.status,
    approve: approved.status,
    publicStatus: afterPublic.status,
    winterStatus: winter.status,
  };
  const problems = [];
  if (form.status !== 200 || !form.body.includes(">File</button>")) {
    problems.push(`form returned ${form.status} without a File button`);
  }
  if (posted.status !== 303 || posted.location !== springPath) {
    problems.push(`POST returned ${posted.status} location=${posted.location}`);
  }
  if (again.status !== 303 || again.location !== springPath) {
    problems.push(`second POST returned ${again.status} location=${again.location}`);
  }
  if (beforePublic.status !== 404 || beforePublic.body.includes("Spring screening")) {
    problems.push("public page was visible before Publish");
  }
  if (approved.status !== 303 || approved.location !== springPublicPath) {
    problems.push(`Publish returned ${approved.status} location=${approved.location}`);
  }
  const shown = [
    "<h1>Spring screening</h1>",
    'datetime="2026-04-12T19:00:00-04:00"',
    "April 12, 2026, 7:00 PM",
  ];
  if (afterPublic.status !== 200 || !shown.every((text) => afterPublic.body.includes(text))) {
    problems.push("public page did not show the screening");
  }
  if (afterPublic.body.includes(">Publish</button>")) {
    problems.push("public page included Publish");
  }
  if (winter.status !== 404) {
    problems.push(`GET ${publicPath} returned ${winter.status}`);
  }
  if (problems.length === 0) return { ok: true, ...result };
  return {
    ok: false,
    error: `${problems.join(", ")}, run ${VERIFY} cleanup and then ${VERIFY} launch`,
    ...result,
  };
}

async function approveAs() {
  const member = option("member");
  const password = member === undefined ? undefined : seedPassword(member);
  if (password === undefined) {
    return {
      ok: false,
      error: `approve-as needs --member with a member id from data/seed.json, run ${VERIFY} approve-as --member ${LEAD}`,
    };
  }
  launchedPid();
  const signedIn = await postSignIn(member, password);
  if (signedIn.status !== 303 || signedIn.cookie === null) {
    throw new Error(`sign-in for ${member} returned ${signedIn.status}`);
  }
  const posted = await http("POST", approvePath, { cookie: signedIn.cookie });
  const page = await http("GET", publicPath);
  const result = { member, status: posted.status, public: page.status };
  if (posted.status === 303 && posted.location === publicPath && page.status === 200) {
    return { ok: true, ...result };
  }
  const next = posted.status === 403 ? `approve-as --member ${LEAD}` : "doctor";
  return {
    ok: false,
    ...result,
    error: `${member} got ${posted.status} from POST ${approvePath} and ${page.status} from GET ${publicPath}, run ${VERIFY} ${next}`,
  };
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

let benchServer = null;

process.on("exit", () => {
  if (benchServer && benchServer.exitCode === null && benchServer.signalCode === null) {
    benchServer.kill("SIGKILL");
  }
});

function startServer() {
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: repo,
    stdio: ["ignore", "pipe", "ignore"],
  });
  benchServer = child;
  return new Promise((resolve, reject) => {
    let stdout = "";
    const timer = setTimeout(() => finish(new Error("server did not listen")), 2000);
    function finish(err) {
      clearTimeout(timer);
      child.stdout.off("data", onData);
      child.off("exit", onExit);
      if (err) reject(err);
      else resolve(child);
    }
    function onData(chunk) {
      stdout += chunk;
      if (stdout.includes("listening\n")) finish();
    }
    function onExit(code) {
      finish(new Error(`server exited ${code} before listening`));
    }
    child.stdout.on("data", onData);
    child.on("exit", onExit);
  });
}

function stopServer(child) {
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

async function onFreshServer(sequence) {
  const child = await startServer();
  try {
    return await sequence();
  } finally {
    await stopServer(child);
  }
}

async function benchFresh(sequence, failure) {
  if (await portOpen()) {
    return { ok: false, error: `port 4317 is already open, run ${VERIFY} cleanup` };
  }
  await onFreshServer(sequence).catch(() => null);
  const times = [];
  let errors = 0;
  for (let i = 0; i < 10; i++) {
    try {
      const sample = await onFreshServer(sequence);
      times.push(sample.elapsed);
      if (sample.error) errors += 1;
    } catch {
      errors += 1;
    }
  }
  times.sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  const median =
    times.length === 0
      ? 0
      : times.length % 2 === 1
        ? times[mid]
        : (times[mid - 1] + times[mid]) / 2;
  const numbers = {
    median: ms(median),
    range: ms(times.length === 0 ? 0 : times.at(-1) - times[0]),
    errors,
    n: 10,
  };
  if (errors === 0) return { ok: true, ...numbers };
  return { ok: false, error: `${errors} of 10 ${failure}`, ...numbers };
}

async function benchApprove() {
  const password = leadPassword();
  return benchFresh(
    async () => {
      const lead = await postSignIn(LEAD, password);
      if (lead.status !== 303 || lead.cookie === null) {
        throw new Error(`lead sign-in returned ${lead.status}`);
      }
      const start = performance.now();
      const posted = await http("POST", approvePath, { cookie: lead.cookie });
      const page = await http("GET", publicPath);
      return {
        elapsed: performance.now() - start,
        error: posted.status !== 303 || posted.location !== publicPath || page.status !== 200,
      };
    },
    `lead sequences were not a 303 to ${publicPath} and a 200 public page, run ${VERIFY} launch and then ${VERIFY} drive-publish`,
  );
}

async function benchFile() {
  const password = seedPassword(MEMBER);
  return benchFresh(
    async () => {
      const member = await postSignIn(MEMBER, password);
      if (member.status !== 303 || member.cookie === null) {
        throw new Error(`member sign-in returned ${member.status}`);
      }
      const start = performance.now();
      const posted = await http("POST", "/proposals/new", { cookie: member.cookie, form: SPRING });
      const page = await http("GET", springPath, { cookie: member.cookie });
      return {
        elapsed: performance.now() - start,
        error: posted.status !== 303 || posted.location !== springPath || page.status !== 200,
      };
    },
    `file sequences were not a 303 to ${springPath} and a 200 proposal page, run ${VERIFY} launch and then ${VERIFY} file-proposal`,
  );
}

async function printJson(run) {
  let result;
  try {
    result = await run();
  } catch (err) {
    const next = err.code === "ECONNREFUSED" || err.code === "ENOENT" ? "launch" : "doctor";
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
    await printJson(drivePublish);
  } else if (command === "approve-as") {
    await printJson(approveAs);
  } else if (command === "bench-approve") {
    await printJson(benchApprove);
  } else if (command === "file-proposal") {
    await printJson(fileProposal);
  } else if (command === "bench-file") {
    await printJson(benchFile);
  } else if (command === "cleanup") {
    cleanup();
  } else {
    throw new Error(
      "use launch, doctor, sign-in, bench-sign-in, drive-publish, approve-as, bench-approve, file-proposal, bench-file, or cleanup",
    );
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
