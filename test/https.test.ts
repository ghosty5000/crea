import assert from "node:assert/strict";
import test from "node:test";
import { httpsOnly } from "../workers/https.ts";

const HSTS = "max-age=31536000";
// httpsOnly's third argument is import.meta.env.DEV: true under `react-router dev`, false in a deployed build.
const DEV = true;
const DEPLOYED = false;

function app(answer = () => new Response("served", { status: 200, headers: { "Content-Type": "text/plain" } })) {
  const seen: string[] = [];
  const serve = async (request: Request) => {
    seen.push(request.url);
    return answer();
  };
  return { seen, serve };
}

test("http on Crea's public addresses moves permanently to https with the same path and query", async () => {
  for (const build of [DEPLOYED, DEV]) {
    for (const host of [
      "crea.amuir8274.workers.dev",
      "m1-01c-https-redirect-crea.amuir8274.workers.dev",
      "crea.example.com",
    ]) {
      const { seen, serve } = app();
      const res = await httpsOnly(new Request(`http://${host}/o/film-club/e/abc?tab=history&x=1`), serve, build);
      assert.equal(res.status, 301);
      assert.equal(res.headers.get("Location"), `https://${host}/o/film-club/e/abc?tab=history&x=1`);
      assert.deepEqual(seen, []);
    }
  }
});

test("http on another port moves to https on the standard port", async () => {
  const { seen, serve } = app();
  const res = await httpsOnly(new Request("http://crea.amuir8274.workers.dev:8080/health"), serve, DEPLOYED);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("Location"), "https://crea.amuir8274.workers.dev/health");
  assert.deepEqual(seen, []);
});

test("https is served, with Strict-Transport-Security for this host only", async () => {
  const { seen, serve } = app();
  const res = await httpsOnly(new Request("https://crea.amuir8274.workers.dev/health?x=1"), serve, DEPLOYED);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "served");
  assert.equal(res.headers.get("Content-Type"), "text/plain");
  assert.equal(res.headers.get("Strict-Transport-Security"), HSTS);
  assert.deepEqual(seen, ["https://crea.amuir8274.workers.dev/health?x=1"]);
});

test("over https the app's redirect and not-found keep their status, Location and body, with Strict-Transport-Security added", async () => {
  const answers = [
    { status: 302, location: "https://auth.example.com/authorize?state=abc", body: "moved" },
    { status: 404, location: null, body: "not found" },
  ];
  for (const { status, location, body } of answers) {
    const { serve } = app(() => new Response(body, { status, headers: location ? { Location: location } : {} }));
    const res = await httpsOnly(new Request("https://crea.amuir8274.workers.dev/sign-in"), serve, DEPLOYED);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("Location"), location);
    assert.equal(await res.text(), body);
    assert.equal(res.headers.get("Strict-Transport-Security"), HSTS);
  }
});

test("in a development build the local runner's addresses are served over http, with no redirect and no Strict-Transport-Security", async () => {
  for (const url of [
    "http://127.0.0.1:51714/health",
    "http://localhost:5173/health",
    "http://[::1]:5173/health",
    "https://localhost:5173/health",
  ]) {
    const { seen, serve } = app();
    const res = await httpsOnly(new Request(url), serve, DEV);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers.get("Strict-Transport-Security"), null, url);
    assert.deepEqual(seen, [url]);
  }
});

test("in a deployed build local addresses over http move to https and are never served", async () => {
  for (const [url, moved] of [
    ["http://localhost/health", "https://localhost/health"],
    ["http://127.0.0.1/", "https://127.0.0.1/"],
    ["http://[::1]/", "https://[::1]/"],
  ]) {
    const { seen, serve } = app();
    const res = await httpsOnly(new Request(url), serve, DEPLOYED);
    assert.equal(res.status, 301, url);
    assert.equal(res.headers.get("Location"), moved, url);
    assert.deepEqual(seen, [], url);
  }
});

test("headers that claim a local host or https do not exempt a public http request", async () => {
  for (const build of [DEPLOYED, DEV]) {
    const { seen, serve } = app();
    const request = new Request("http://crea.amuir8274.workers.dev/health", {
      headers: { Host: "localhost", "X-Forwarded-Host": "127.0.0.1", "X-Forwarded-Proto": "https" },
    });
    const res = await httpsOnly(request, serve, build);
    assert.equal(res.status, 301);
    assert.equal(res.headers.get("Location"), "https://crea.amuir8274.workers.dev/health");
    assert.deepEqual(seen, []);
  }
});
