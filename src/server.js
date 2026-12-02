import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { approve, file } from "./publish.js";
import { loadSeed, mayApprove, mayFile, publicPath } from "./records.js";
import { memberFor, openSession } from "./session.js";

const TEXT = { "content-type": "text/plain; charset=utf-8" };
const HTML = { "content-type": "text/html; charset=utf-8" };
const MAX_BODY_BYTES = 4096;
// shortcut: one organization in one time zone, move the zone to the organization record when a second organization exists
const ZONE = "America/New_York";
const OFFSET_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  timeZoneName: "longOffset",
});
const WALL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const OFFSET = /^[+-]\d{2}:\d{2}$/;
const BLANK = { title: "", startsAt: "", place: "", summary: "" };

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

const STYLE = `<style>
  body { margin: 0; background: #fff; color: #111; font: 1.125rem/1.5 system-ui, sans-serif; }
  main { max-width: 34rem; margin: 0 auto; padding: 3.5rem 1.25rem; }
  .host { margin: 0; font-size: 0.8rem; letter-spacing: 0.06em; text-transform: uppercase; }
  h1 { margin: 0.4rem 0 1.25rem; font-size: 2.5rem; line-height: 1.1; font-weight: 600; }
  .meta { margin: 0.15rem 0; }
  .summary { margin: 1.25rem 0 0; }
</style>`;

const FORM_STYLE = `
<style>
  label { display: block; margin: 1rem 0 0.25rem; }
  input, textarea { box-sizing: border-box; width: 100%; padding: 0.5rem; font: inherit; }
  button { margin-top: 1.5rem; padding: 0.5rem 1.25rem; font: inherit; }
  [role="alert"] { margin: 0 0 1rem; color: #a00; }
</style>`;

function shell(title, host, content, pageStyle = "") {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text(title)}</title>
${STYLE}${pageStyle}
</head>
<body>
<main>
<p class="host">${text(host)}</p>
${content}
</main>
</body>
</html>
`;
}

function document(organization, proposal, tail) {
  const when = visibleStart(proposal.startsAt);
  return shell(
    proposal.title,
    organization.name,
    `<h1>${text(proposal.title)}</h1>
<p class="meta"><time datetime="${text(proposal.startsAt)}">${text(when)}</time></p>
<p class="meta">${text(proposal.place)}</p>
<p class="summary">${text(proposal.summary)}</p>${tail}`,
  );
}

function proposalPage(organization, proposal) {
  const action = text(`/proposals/${proposal.id}/approve`);
  const form = `\n<form method="post" action="${action}">\n<button type="submit">Publish</button>\n</form>`;
  return document(organization, proposal, form);
}

function filePage(state, typed, problem) {
  const alert = problem ? `\n<p role="alert">${text(problem)}</p>` : "";
  return shell(
    "File a proposal",
    state.organization.name,
    `<h1>File a proposal</h1>${alert}
<form method="post" action="/proposals/new">
<label for="title">Title</label>
<input id="title" name="title" required value="${text(typed.title)}">
<label for="startsAt">Start</label>
<input id="startsAt" name="startsAt" type="datetime-local" required value="${text(typed.startsAt)}">
<label for="place">Place</label>
<input id="place" name="place" required value="${text(typed.place)}">
<label for="summary">Summary</label>
<textarea id="summary" name="summary" required>${text(typed.summary)}</textarea>
<button type="submit">File</button>
</form>`,
    FORM_STYLE,
  );
}

function signInPage(state, attempt) {
  const alert = attempt ? `\n<p role="alert">Wrong member id or password.</p>` : "";
  return shell(
    "Sign in",
    state.organization.name,
    `<h1>Sign in</h1>${alert}
<form method="post" action="/sign-in">
<label for="member">Member id</label>
<input id="member" name="member" autocomplete="username" autocapitalize="none" required value="${text(attempt?.member ?? "")}">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button>
</form>`,
    FORM_STYLE,
  );
}

function sessionMember(cookie = "") {
  const pair = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("crea-session="));
  return memberFor(pair?.slice("crea-session=".length));
}

function toSignIn(state) {
  return { status: 303, headers: { location: "/sign-in" }, body: "", state };
}

// shortcut: the seeded proposal and the filed ones live in two fields because loadSeed returns one proposal, merge them into one list when the seed can hold many
function proposalFor(state, id) {
  if (state.proposal.id === id) return state.proposal;
  return state.filed?.find((proposal) => proposal.id === id) ?? null;
}

function withProposal(state, proposal) {
  if (state.proposal.id === proposal.id) return { ...state, proposal };
  const filed = state.filed.map((entry) => (entry.id === proposal.id ? proposal : entry));
  return { ...state, filed };
}

function offsetAt(time) {
  const zone = OFFSET_FORMAT.formatToParts(time).find((part) => part.type === "timeZoneName");
  return zone.value.slice("GMT".length);
}

function offsetMinutes(offset) {
  const minutes = Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6));
  return offset.startsWith("-") ? -minutes : minutes;
}

function startsAtFrom(wallTime) {
  if (!WALL_TIME.test(wallTime)) return null;
  const asUtc = Date.parse(`${wallTime}:00Z`);
  if (Number.isNaN(asUtc) || new Date(asUtc).toISOString().slice(0, 16) !== wallTime) return null;
  const offset = offsetAt(asUtc - offsetMinutes(offsetAt(asUtc)) * 60000);
  return OFFSET.test(offset) ? `${wallTime}:00${offset}` : null;
}

function parseFiling(typed) {
  const title = typed.title.trim();
  const place = typed.place.trim();
  const summary = typed.summary.trim();
  // shortcut: the id is the title slug, so a second proposal with the same title lands on the first, add an explicit id when titles repeat
  const id = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const startsAt = startsAtFrom(typed.startsAt);
  if (id === "") return { problem: "Type a title with a letter or a digit." };
  if (id === "new") return { problem: "Type a title other than New." };
  if (startsAt === null) return { problem: "Choose a real start date and time." };
  if (place === "") return { problem: "Type a place." };
  if (summary === "") return { problem: "Type a summary." };
  return { input: { id, title, startsAt, place, summary } };
}

function fileProposal(state, body) {
  const form = new URLSearchParams(body);
  const typed = {
    title: form.get("title") ?? "",
    startsAt: form.get("startsAt") ?? "",
    place: form.get("place") ?? "",
    summary: form.get("summary") ?? "",
  };
  const { problem, input } = parseFiling(typed);
  if (problem) {
    return { status: 400, headers: HTML, body: filePage(state, typed, problem), state };
  }
  const next =
    proposalFor(state, input.id) === null
      ? { ...state, filed: [...(state.filed ?? []), file(state.organization, input)] }
      : state;
  return { status: 303, headers: { location: `/proposals/${input.id}` }, body: "", state: next };
}

function proposalRoute(method, rest, state, member, body) {
  if (rest === "new") {
    if (!mayFile(member)) {
      return { status: 403, headers: TEXT, body: "Only a member can file", state };
    }
    if (method === "GET") {
      return { status: 200, headers: HTML, body: filePage(state, BLANK), state };
    }
    if (method === "POST") return fileProposal(state, body);
    return notFound(state);
  }

  const approving = rest.endsWith("/approve");
  const proposal = proposalFor(state, approving ? rest.slice(0, -"/approve".length) : rest);
  if (proposal === null) return notFound(state);

  if (method === "GET" && !approving) {
    const page = mayApprove(member)
      ? proposalPage(state.organization, proposal)
      : document(state.organization, proposal, "");
    return { status: 200, headers: HTML, body: page, state };
  }

  if (method === "POST" && approving) {
    if (!mayApprove(member)) {
      return { status: 403, headers: TEXT, body: "Only the lead can publish", state };
    }
    const published = approve(proposal);
    return {
      status: 303,
      headers: { location: publicPath(published) },
      body: "",
      state: published === proposal ? state : withProposal(state, published),
    };
  }

  return notFound(state);
}

export function handle(method, path, state, request = {}) {
  if (method === "GET" && path === "/sign-in") {
    return { status: 200, headers: HTML, body: signInPage(state), state };
  }

  if (method === "POST" && path === "/sign-in") {
    const form = new URLSearchParams(request.body);
    const member = form.get("member") ?? "";
    const password = form.get("password") ?? "";
    try {
      const { token } = openSession(state.organization.members, member, password);
      return {
        status: 303,
        headers: {
          location: `/proposals/${state.proposal.id}`,
          // shortcut: the cookie is not Secure because the server is plain http on 127.0.0.1, add Secure when it serves https
          "set-cookie": `crea-session=${token}; HttpOnly; SameSite=Lax; Path=/`,
        },
        body: "",
        state,
      };
    } catch {
      return { status: 401, headers: HTML, body: signInPage(state, { member }), state };
    }
  }

  if (path.startsWith("/proposals/")) {
    const member = sessionMember(request.cookie);
    if (member === null) return toSignIn(state);
    return proposalRoute(method, path.slice("/proposals/".length), state, member, request.body);
  }

  if (method === "GET" && path.startsWith("/events/")) {
    const proposal = proposalFor(state, path.slice("/events/".length));
    if (proposal !== null && publicPath(proposal) === path) {
      const body = document(state.organization, proposal, "");
      return { status: 200, headers: HTML, body, state };
    }
  }

  return notFound(state);
}

function main() {
  const seedPath =
    process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
  let state = loadSeed(seedPath);

  function respond(req, res, body) {
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    const result = handle(req.method, path, state, { cookie: req.headers.cookie, body });
    state = result.state;
    res.writeHead(result.status, result.headers);
    res.end(result.body);
  }

  const server = createServer((req, res) => {
    if (req.method !== "POST") {
      respond(req, res);
      return;
    }
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) {
        chunks.push(chunk);
        return;
      }
      req.pause();
      res.writeHead(413, { ...TEXT, connection: "close" });
      res.end("Payload too large");
    });
    req.on("end", () => {
      if (size <= MAX_BODY_BYTES) {
        respond(req, res, Buffer.concat(chunks).toString("utf8"));
      }
    });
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
