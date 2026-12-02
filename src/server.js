import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadSeed, publicPath } from "./records.js";

const missing = {
  status: 404,
  headers: { "content-type": "text/plain; charset=utf-8" },
  body: "Not found",
};

function visibleStart(startsAt) {
  const date = startsAt.slice(0, 10);
  const time = startsAt.slice(11, 16);
  const offset = startsAt.slice(19);
  return `${date} ${time} ${offset}`;
}

export function handle(method, path, state) {
  const eventPath = publicPath(state.proposal);
  if (method !== "GET" || eventPath === null || path !== eventPath) return missing;

  const { organization, proposal } = state;
  const when = visibleStart(proposal.startsAt);
  const body = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${organization.name}</title>
</head>
<body>
<h1>${organization.name}</h1>
<p>${proposal.title}</p>
<p>${proposal.place}</p>
<p>${proposal.summary}</p>
<time datetime="${proposal.startsAt}">${when}</time>
</body>
</html>
`;

  return {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body,
  };
}

function main() {
  const seedPath =
    process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
  const state = loadSeed(seedPath);
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    const result = handle(req.method, path, state);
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
