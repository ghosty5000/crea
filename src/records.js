import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ID = /^[a-z0-9-]+$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;
const ROLES = ["member", "lead"];
const seedFile = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");

function fail(message) {
  throw new Error(message);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function field(object, key) {
  if (!isRecord(object) || !Object.hasOwn(object, key)) fail(`missing ${key}`);
  return object[key];
}

function stringField(object, key) {
  const value = field(object, key);
  if (typeof value !== "string") fail(`missing ${key}`);
  return value;
}

function idField(object, key) {
  const value = stringField(object, key);
  if (!ID.test(value)) fail(`bad id ${value}`);
  return value;
}

function nonEmptyField(object, key) {
  const value = stringField(object, key);
  if (value.length === 0) fail(`empty ${key}`);
  return value;
}

function parseMembers(value) {
  if (!Array.isArray(value)) fail("bad members");
  const seen = new Set();
  return value.map((entry) => {
    const id = idField(entry, "id");
    if (seen.has(id)) fail(`duplicate member ${id}`);
    seen.add(id);
    const name = nonEmptyField(entry, "name");
    const role = stringField(entry, "role");
    if (!ROLES.includes(role)) fail(`bad role ${role}`);
    const password = nonEmptyField(entry, "password");
    return { id, name, role, password };
  });
}

export function loadSeed(path) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const organization = field(raw, "organization");
  const proposal = field(raw, "proposal");
  const publishPolicy = field(organization, "publishPolicy");

  const whoMayPropose = stringField(publishPolicy, "whoMayPropose");
  if (whoMayPropose.length === 0) fail("empty whoMayPropose");

  const whoMustApprove = field(publishPolicy, "whoMustApprove");
  if (
    whoMustApprove !== null &&
    (typeof whoMustApprove !== "string" || whoMustApprove.length === 0)
  ) {
    fail("bad whoMustApprove");
  }

  const minimumLeadTimeDays = field(publishPolicy, "minimumLeadTimeDays");
  if (minimumLeadTimeDays !== null && !Number.isFinite(minimumLeadTimeDays)) {
    fail("bad minimumLeadTimeDays");
  }

  const status = stringField(proposal, "status");
  if (status !== "pending_approval" && status !== "published") fail("bad status");
  if (status === "pending_approval" && whoMustApprove === null) {
    fail("pending_approval requires whoMustApprove");
  }

  const startsAt = stringField(proposal, "startsAt");
  if (!INSTANT.test(startsAt) || Number.isNaN(Date.parse(startsAt))) {
    fail("bad startsAt");
  }

  return {
    organization: {
      id: idField(organization, "id"),
      name: stringField(organization, "name"),
      publishPolicy: {
        whoMayPropose,
        whoMustApprove,
        minimumLeadTimeDays,
      },
      members: parseMembers(field(organization, "members")),
    },
    proposal: {
      id: idField(proposal, "id"),
      title: stringField(proposal, "title"),
      startsAt,
      place: stringField(proposal, "place"),
      summary: stringField(proposal, "summary"),
      status,
    },
  };
}

export function publicPath(proposal) {
  if (proposal.status === "pending_approval") return null;
  return `/events/${proposal.id}`;
}

export function mayFile(member) {
  return ROLES.includes(member.role);
}

export function mayApprove(member) {
  return member.role === "lead";
}

function ms(n) {
  return String(Math.round(n * 1000) / 1000);
}

function bench(path) {
  let used = 0;
  const warm = loadSeed(path);
  used += warm.organization.name.length + warm.proposal.title.length;

  const times = [];
  let errors = 0;
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    try {
      const record = loadSeed(path);
      const elapsed = performance.now() - start;
      used += record.organization.name.length + record.proposal.title.length;
      if (publicPath(record.proposal) === null) used += 1;
      times.push(elapsed);
    } catch {
      errors += 1;
    }
  }
  if (used === 0) errors += 1;

  const sorted = [...times].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  const median = sorted.length === 0 ? 0 : (sorted[mid - 1] + sorted[mid]) / 2;
  const range = sorted.length === 0 ? 0 : sorted.at(-1) - sorted[0];
  console.log(
    `parse_ms median=${ms(median)} range=${ms(range)} errors=${errors} n=10`,
  );
}

function printRecord(record) {
  const path = publicPath(record.proposal);
  console.log(`organization: ${record.organization.name}`);
  console.log(`proposal: ${record.proposal.title}`);
  console.log(`status: ${record.proposal.status}`);
  console.log(`public: ${path ?? "none"}`);
  for (const member of record.organization.members) {
    console.log(`member: ${member.name} role=${member.role}`);
  }
}

const invoked =
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

if (invoked) {
  if (process.argv.includes("--bench")) bench(seedFile);
  else printRecord(loadSeed(seedFile));
}
