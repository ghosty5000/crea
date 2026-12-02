import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadSeed } from "./records.js";

const seedFile = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
const LEAD = "film-club-lead";

// shortcut: sessions never expire and die with the process, add expiry with the later store
const sessions = new Map();

function digest(value) {
  return createHash("sha256").update(value).digest();
}

export function openSession(members, memberId, password) {
  const member = members.find((entry) => entry.id === memberId);
  const matches = timingSafeEqual(digest(member?.password ?? ""), digest(password));
  if (!member || !matches) throw new Error("wrong member id or password");
  const token = randomBytes(32).toString("hex");
  sessions.set(token, member);
  return { token, member };
}

export function memberFor(token) {
  return sessions.get(token) ?? null;
}

function ms(n) {
  return n.toFixed(3);
}

function bench() {
  const { members } = loadSeed(seedFile).organization;
  const lead = members.find((member) => member.id === LEAD);
  openSession(members, LEAD, lead.password);
  const times = [];
  let errors = 0;
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    try {
      const { token, member } = openSession(members, LEAD, lead.password);
      const elapsed = performance.now() - start;
      if (member.id !== LEAD || memberFor(token) !== member) errors += 1;
      times.push(elapsed);
    } catch {
      errors += 1;
    }
  }

  const sorted = [...times].sort((a, b) => a - b);
  const count = sorted.length;
  const mid = Math.floor(count / 2);
  const median =
    count === 0 ? 0 : count % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const range = count === 0 ? 0 : sorted[count - 1] - sorted[0];
  console.log(
    `session_ms median=${ms(median)} range=${ms(range)} errors=${errors} n=10`,
  );
}

function main() {
  const { members } = loadSeed(seedFile).organization;
  const lead = members.find((member) => member.id === LEAD);
  const first = openSession(members, LEAD, lead.password);
  console.log(`session: ${first.member.id}`);
  const second = openSession(members, LEAD, lead.password);
  console.log(`session: ${second.member.id}`);
  console.log(`same-member: ${second.member.id === first.member.id ? "yes" : "no"}`);
  try {
    const denied = openSession(members, LEAD, `${lead.password}-wrong`);
    console.log(`session: ${denied.member.id}`);
  } catch {
    console.log("session: denied");
  }
}

const invoked =
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

if (invoked) {
  if (process.argv.includes("--bench")) bench();
  else main();
}
