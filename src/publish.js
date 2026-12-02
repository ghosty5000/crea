import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadSeed, publicPath } from "./records.js";

const seedFile = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");

export function file(organization, input) {
  return {
    id: input.id,
    title: input.title,
    startsAt: input.startsAt,
    place: input.place,
    summary: input.summary,
    status:
      organization.publishPolicy.whoMustApprove === null ? "published" : "pending_approval",
  };
}

export function approve(proposal) {
  if (proposal.status === "published") return proposal;
  return { ...proposal, status: "published" };
}

function ms(n) {
  return n.toFixed(3);
}

function printProposal(proposal) {
  const path = publicPath(proposal);
  console.log(`status: ${proposal.status}`);
  console.log(`public: ${path ?? "none"}`);
}

function bench() {
  const { proposal } = loadSeed(seedFile);
  approve(proposal);
  const times = [];
  let errors = 0;
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    try {
      const next = approve(proposal);
      const elapsed = performance.now() - start;
      if (next.status !== "published") errors += 1;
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
    `approve_ms median=${ms(median)} range=${ms(range)} errors=${errors} n=10`,
  );
}

function main() {
  const { proposal } = loadSeed(seedFile);
  const once = approve(proposal);
  const twice = approve(once);
  printProposal(proposal);
  printProposal(once);
  printProposal(twice);
}

const invoked =
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

if (invoked) {
  if (process.argv.includes("--bench")) bench();
  else main();
}
