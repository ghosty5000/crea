import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { approve } from "./publish.js";
import { loadSeed, publicPath } from "./records.js";

const TEXT = { "content-type": "text/plain; charset=utf-8" };
const HTML = { "content-type": "text/html; charset=utf-8" };

function notFound(state) {
  return { status: 404, headers: TEXT, body: "Not found", state };
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function visibleStart(startsAt) {
  const month = MONTHS[Number(startsAt.slice(5, 7)) - 1];
  const day = Number(startsAt.slice(8, 10));
  const year = startsAt.slice(0, 4);
  const hour = Number(startsAt.slice(11, 13));
  const minute = startsAt.slice(14, 16);
  const clockHour = hour % 12 === 0 ? 12 : hour % 12;
  const suffix = hour < 12 ? "AM" : "PM";
  return `${month} ${day}, ${year}, ${clockHour}:${minute} ${suffix}`;
}

function text(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function document(state, tail) {
  const { organization, proposal } = state;
  const when = visibleStart(proposal.startsAt);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text(proposal.title)}</title>
<style>
  body { margin: 0; background: #fff; color: #111; font: 1.125rem/1.5 system-ui, sans-serif; }
  main { max-width: 34rem; margin: 0 auto; padding: 3.5rem 1.25rem; }
  .host { margin: 0; font-size: 0.8rem; letter-spacing: 0.06em; text-transform: uppercase; }
  h1 { margin: 0.4rem 0 1.25rem; font-size: 2.5rem; line-height: 1.1; font-weight: 600; }
  .meta { margin: 0.15rem 0; }
  .summary { margin: 1.25rem 0 0; }
</style>
</head>
<body>
<main>
<p class="host">${text(organization.name)}</p>
<h1>${text(proposal.title)}</h1>
<p class="meta"><time datetime="${text(proposal.startsAt)}">${text(when)}</time></p>
<p class="meta">${text(proposal.place)}</p>
<p class="summary">${text(proposal.summary)}</p>${tail}
</main>
</body>
</html>
`;
}

function proposalPage(state) {
  const action = text(`/proposals/${state.proposal.id}/approve`);
  const form = `\n<form method="post" action="${action}">\n<button type="submit">Publish</button>\n</form>`;
  return document(state, form);
}

export function handle(method, path, state) {
  const id = state.proposal.id;
  const proposalPath = `/proposals/${id}`;

  if (method === "GET" && path === proposalPath) {
    return { status: 200, headers: HTML, body: proposalPage(state), state };
  }

  if (method === "POST" && path === `${proposalPath}/approve`) {
    const proposal = approve(state.proposal);
    const next = proposal === state.proposal ? state : { organization: state.organization, proposal };
    return {
      status: 303,
      headers: { location: publicPath(proposal) },
      body: "",
      state: next,
    };
  }

  const eventPath = publicPath(state.proposal);
  if (method === "GET" && eventPath !== null && path === eventPath) {
    return { status: 200, headers: HTML, body: document(state, ""), state };
  }

  return notFound(state);
}

function main() {
  const seedPath =
    process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
  let state = loadSeed(seedPath);
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    const result = handle(req.method, path, state);
    state = result.state;
    res.writeHead(result.status, result.headers);
    res.end(result.body);
  });
  server.on("error", (err) => {
    console.error(err.message);
    process.exit(1);
  });
  server.listen(4317, "127.0.0.1", () => {
    console.log("listening");
  });
}

const invoked =
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

if (invoked) main();
