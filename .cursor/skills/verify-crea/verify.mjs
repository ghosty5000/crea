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
const evidenceDir = join(here, "evidence/publish");
const proposalPath = "/proposals/winter-screening";
const approvePath = "/proposals/winter-screening/approve";
const publicPath = "/events/winter-screening";

function http(method, path) {
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: "127.0.0.1", port: 4317, path, method },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            location: res.headers.location ?? "",
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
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
  const page = await http("GET", proposalPath);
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

function cleanup() {
  const pid = readPid();
  if (alive(pid)) process.kill(pid, "SIGTERM");
  rmSync(pidFile, { force: true });
  rmSync(logFile, { force: true });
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
  } else if (command === "drive-publish") {
    await drivePublish();
  } else if (command === "cleanup") {
    cleanup();
  } else {
    throw new Error("use launch, doctor, drive-publish, or cleanup");
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
