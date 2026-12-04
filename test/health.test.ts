import assert from "node:assert/strict";
import test from "node:test";

test("the health loader answers ok with the release", async () => {
  Object.assign(globalThis, { __CREA_RELEASE__: "test-release" });
  const { loader } = await import("../app/routes/health.ts");
  const res = loader();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, release: "test-release" });
});
