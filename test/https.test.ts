import assert from "node:assert/strict";
import test from "node:test";
import { httpsOnly } from "../workers/https.ts";

const HSTS = "max-age=31536000";

function app() {
  const seen: string[] = [];
  const serve = async (request: Request) => {
    seen.push(request.url);
    return new Response("served", { status: 200, headers: { "Content-Type": "text/plain" } });
  };
  return { seen, serve };
}

test("http on Crea's public addresses moves permanently to https with the same path and query", async () => {
  for (const host of [
    "crea.amuir8274.workers.dev",
    "m1-01c-https-redirect-crea.amuir8274.workers.dev",
    "crea.example.com",
  ]) {
    const { seen, serve } = app();
    const res = await httpsOnly(new Request(`http://${host}/o/film-club/e/abc?tab=history&x=1`), serve);
    assert.equal(res.status, 301);
    assert.equal(res.headers.get("Location"), `https://${host}/o/film-club/e/abc?tab=history&x=1`);
    assert.deepEqual(seen, []);
  }
});

test("http on another port moves to https on the standard port", async () => {
  const { seen, serve } = app();
  const res = await httpsOnly(new Request("http://crea.amuir8274.workers.dev:8080/health"), serve);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("Location"), "https://crea.amuir8274.workers.dev/health");
  assert.deepEqual(seen, []);
});

test("https is served, with Strict-Transport-Security for this host only", async () => {
  const { seen, serve } = app();
  const res = await httpsOnly(new Request("https://crea.amuir8274.workers.dev/health?x=1"), serve);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "served");
  assert.equal(res.headers.get("Content-Type"), "text/plain");
  assert.equal(res.headers.get("Strict-Transport-Security"), HSTS);
  assert.deepEqual(seen, ["https://crea.amuir8274.workers.dev/health?x=1"]);
});

test("the local runner's addresses are served over http, with no redirect and no Strict-Transport-Security", async () => {
  for (const url of [
    "http://127.0.0.1:51714/health",
    "http://localhost:5173/health",
    "http://[::1]:5173/health",
    "https://localhost:5173/health",
  ]) {
    const { seen, serve } = app();
    const res = await httpsOnly(new Request(url), serve);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers.get("Strict-Transport-Security"), null, url);
    assert.deepEqual(seen, [url]);
  }
});

test("headers that claim a local host or https do not exempt a public http request", async () => {
  const { seen, serve } = app();
  const request = new Request("http://crea.amuir8274.workers.dev/health", {
    headers: { Host: "localhost", "X-Forwarded-Host": "127.0.0.1", "X-Forwarded-Proto": "https" },
  });
  const res = await httpsOnly(request, serve);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("Location"), "https://crea.amuir8274.workers.dev/health");
  assert.deepEqual(seen, []);
});
