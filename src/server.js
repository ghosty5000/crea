import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { approve } from "./publish.js";
import { loadSeed, mayApprove, publicPath } from "./records.js";
import { memberFor, openSession } from "./session.js";

const TEXT = { "content-type": "text/plain; charset=utf-8" };
const HTML = { "content-type": "text/html; charset=utf-8" };
const MAX_BODY_BYTES = 4096;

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
  input { box-sizing: border-box; width: 100%; padding: 0.5rem; font: inherit; }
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

function document(state, tail) {
  const { organization, proposal } = state;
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

function proposalPage(state) {
  const action = text(`/proposals/${state.proposal.id}/approve`);
  const form = `\n<form method="post" action="${action}">\n<button type="submit">Publish</button>\n</form>`;
  return document(state, form);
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

export function handle(method, path, state, request = {}) {
  const id = state.proposal.id;
  const proposalPath = `/proposals/${id}`;

  if (method === "GET" && path === proposalPath) {
    const member = sessionMember(request.cookie);
    if (member === null) return toSignIn(state);
    const body = mayApprove(member) ? proposalPage(state) : document(state, "");
    return { status: 200, headers: HTML, body, state };
  }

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
          location: proposalPath,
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

  if (method === "POST" && path === `${proposalPath}/approve`) {
    const member = sessionMember(request.cookie);
    if (member === null) return toSignIn(state);
    if (!mayApprove(member)) {
      return { status: 403, headers: TEXT, body: "Only the lead can publish", state };
    }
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
