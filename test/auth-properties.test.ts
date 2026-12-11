// Property tests for the session cookie, which alone says who a request is from (PLAN-m1.md, m1-25-session-hardening).
// fast-check makes up sessions, cookie keys and times, and each rule below must hold for every one of them, not
// only for the examples in test/auth.test.ts. The rules are the plan's: a sealed session always opens to the same
// person; a cookie with any one byte changed, cut short or extended never opens; a cookie never opens after its
// seven days, whatever the clock says before then; a cookie sealed with any other key never opens; the version
// mark cannot be swapped. The last test holds the same rules for the two keys of a planned key change.
//
// Each test was first run against a copy of app/lib/auth.ts with the check it guards broken, and failed. The PR
// that added this file lists each break and the failure it gave.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { openSession, readSession, sessionCookie } from "../app/lib/auth.ts";

// A failure prints the assertion that failed beside the made-up case, not the case alone.
fc.configureGlobal({ includeErrorInReport: true });

// The build argument of auth.ts: false is a deployed build, which is the one strangers reach.
const DEPLOYED = false;
const ADDRESS = new URL("https://crea.amuir8274.workers.dev/o/film-club");
const SECOND = 1000;
const SEVEN_DAYS = 7 * 24 * 60 * 60 * SECOND;
const MARK = "v1.";

// What a browser sends back for one Set-Cookie value: its name and value, without the flags.
const pair = (setCookie: string) => setCookie.split(";")[0];
const valueOf = (setCookie: string) => pair(setCookie).slice("crea-session=".length);
const maxAge = (setCookie: string) => Number(/; Max-Age=(\d+)/.exec(setCookie)?.[1]);
const asking = (value: string) => new Request(ADDRESS, { headers: { Cookie: `crea-session=${value}` } });

// Any text WorkOS could answer with: every Unicode character, not only the ones an email usually holds.
const text = fc.string({ unit: "binary", minLength: 1, maxLength: 40 });
const session = fc.record({ userId: text, email: text, sessionId: text }, { noNullPrototype: true });

// A cookie key a deployed build accepts: at least 32 characters, and not a placeholder.
const usable = (key: string) => key.length >= 32 && !key.toLowerCase().includes("placeholder");
const key = fc.string({ unit: "binary", minLength: 32, maxLength: 80 }).filter(usable);
const character = fc.string({ unit: "binary", minLength: 1, maxLength: 1 });

// A key that is not `first`: one made up on its own, or one as near to `first` as a key can be. A near key has one
// character changed, one added at either end, its last one dropped, or its letters in the other case.
function keyOtherThan(...taken: string[]) {
  const [first] = taken;
  const characters = [...first];
  const near = fc.oneof(
    fc.tuple(fc.nat({ max: characters.length - 1 }), character).map(([i, c]) => characters.map((kept, at) => (at === i ? c : kept)).join("")),
    character.map((c) => first + c),
    character.map((c) => c + first),
    fc.constant(characters.slice(0, -1).join("")),
    fc.constantFrom(first.toUpperCase(), first.toLowerCase()),
  );
  return fc.oneof(key, near).filter((other) => usable(other) && !taken.includes(other));
}
const twoKeys = key.chain((first) => fc.tuple(fc.constant(first), keyOtherThan(first)));
const threeKeys = twoKeys.chain(([first, second]) => fc.tuple(fc.constant(first), fc.constant(second), keyOtherThan(first, second)));

// Any millisecond from 1970 to 2200 as the moment a session is sealed. Half the draws fall on a whole second,
// where the seven days end on the very millisecond the session's own end names.
const moment = fc.oneof(fc.integer({ min: 0, max: Date.UTC(2200, 0, 1) }), fc.integer({ min: 0, max: Date.UTC(2200, 0, 1) / SECOND }).map((seconds) => seconds * SECOND));
// How long after sealing a request arrives while the session still has at least a second left. The cookie keeps
// its end in whole seconds, so the last second of the seventh day is not promised.
const withinSevenDays = fc.integer({ min: 0, max: SEVEN_DAYS - SECOND });
// How long after the seven days a request arrives: the very millisecond they end, the next one, or any up to a century on.
const afterwards = fc.oneof(fc.constantFrom(0, 1), fc.integer({ min: 0, max: 100 * 365 * 24 * 60 * 60 * SECOND }));

// auth.ts's key and cipher, rebuilt here as in test/auth.test.ts, so a test can seal under a mark auth.ts never uses.
async function sealUnder(mark: string, record: unknown, cookiePassword: string): Promise<string> {
  const encoder = new TextEncoder();
  const secret = await crypto.subtle.importKey("raw", encoder.encode(cookiePassword), "HKDF", false, ["deriveKey"]);
  const sealingKey = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encoder.encode("crea-session") }, secret, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(mark) }, sealingKey, encoder.encode(JSON.stringify(record)));
  return Buffer.concat([iv, new Uint8Array(box)]).toString("base64url");
}

test("a sealed session always opens to the same person", async () => {
  await fc.assert(
    fc.asyncProperty(session, key, moment, withinSevenDays, async (person, cookiePassword, sealedAt, age) => {
      const cookie = await sessionCookie(person, cookiePassword, ADDRESS, DEPLOYED, sealedAt);
      assert.deepEqual(await readSession(asking(valueOf(cookie)), cookiePassword, DEPLOYED, sealedAt + age), person);
    }),
  );
});

// One character a request can carry in a cookie value: any byte but the three that end a header or a cookie. The
// characters base64 treats specially come up often, because a reader that forgives them is the likely mistake.
const octet = fc.oneof(fc.constantFrom(..."=+/-_. \tAQgw"), fc.integer({ min: 1, max: 255 }).map((code) => String.fromCharCode(code))).filter((c) => !";\r\n".includes(c));
const octets = fc.string({ unit: octet, minLength: 1, maxLength: 8 });
// The three ways to damage a cookie value. Each takes the value and gives the damaged one. The numbers pick
// places in the value, wherever its length puts them.
const damage = fc.oneof(
  fc.tuple(fc.nat(), octet).map(([at, c]) => ({ how: "one byte changed", to: (value: string) => value.slice(0, at % value.length) + c + value.slice((at % value.length) + 1) })),
  fc.tuple(fc.nat(), fc.nat()).map(([from, length]) => ({
    how: "cut short",
    to: (value: string) => value.slice(0, from % value.length) + value.slice((from % value.length) + 1 + (length % value.length)),
  })),
  fc.tuple(fc.nat(), octets).map(([at, added]) => ({ how: "extended", to: (value: string) => value.slice(0, at % (value.length + 1)) + added + value.slice(at % (value.length + 1)) })),
);

test("a cookie with any one byte changed, cut short or extended never opens", async () => {
  await fc.assert(
    fc.asyncProperty(session, key, moment, damage, async (person, cookiePassword, sealedAt, { how, to }) => {
      const value = valueOf(await sessionCookie(person, cookiePassword, ADDRESS, DEPLOYED, sealedAt));
      const damaged = to(value);
      // A browser's request cannot end a header in white space, so damage that only adds some to the end, or that
      // changes nothing, leaves the very cookie the Worker sealed. Every other draw is a different cookie.
      fc.pre(damaged.trimEnd() !== value);
      assert.deepEqual(await readSession(asking(value), cookiePassword, DEPLOYED, sealedAt), person, "the cookie opens before it is damaged");
      assert.equal(await readSession(asking(damaged), cookiePassword, DEPLOYED, sealedAt), null, `${how}: ${JSON.stringify(value)} became ${JSON.stringify(damaged)}`);
    }),
    { numRuns: 1000 },
  );
});

test("a cookie never opens after its seven days, whatever the clock says before then", async () => {
  // Before then the clock may say anything, in any order: a day before the session was sealed, or the last second.
  const before = fc.array(fc.integer({ min: -24 * 60 * 60 * SECOND, max: SEVEN_DAYS - SECOND }), { maxLength: 5 });
  await fc.assert(
    fc.asyncProperty(session, key, moment, before, afterwards, async (person, cookiePassword, sealedAt, earlier, late) => {
      const cookie = await sessionCookie(person, cookiePassword, ADDRESS, DEPLOYED, sealedAt);
      assert.equal(maxAge(cookie) * SECOND, SEVEN_DAYS, "the browser is told to keep the cookie for seven days");
      for (const age of earlier) assert.deepEqual(await readSession(asking(valueOf(cookie)), cookiePassword, DEPLOYED, sealedAt + age), person);
      // Being read earlier bought it no more time.
      assert.equal(await readSession(asking(valueOf(cookie)), cookiePassword, DEPLOYED, sealedAt + SEVEN_DAYS + late), null);
    }),
  );
});

test("a cookie sealed with any other key never opens", async () => {
  await fc.assert(
    fc.asyncProperty(session, twoKeys, moment, withinSevenDays, async (person, [cookiePassword, other], sealedAt, age) => {
      const value = valueOf(await sessionCookie(person, other, ADDRESS, DEPLOYED, sealedAt));
      assert.deepEqual(await readSession(asking(value), other, DEPLOYED, sealedAt + age), person, "the key that sealed it opens it");
      assert.equal(await readSession(asking(value), cookiePassword, DEPLOYED, sealedAt + age), null, `sealed with ${JSON.stringify(other)}, read with ${JSON.stringify(cookiePassword)}`);
    }),
  );
});

test("the version mark cannot be swapped", async () => {
  // Marks a later or an earlier version might use, and any short text in their place, the empty one included.
  const otherMark = fc.oneof(fc.constantFrom("", "v0.", "v2.", "V1.", "v1", ".", "v10.", "v1.v1."), fc.string({ unit: fc.constantFrom(..."v0129V.-_Ag"), maxLength: 6 })).filter((mark) => mark !== MARK);
  await fc.assert(
    fc.asyncProperty(session, key, moment, otherMark, async (person, cookiePassword, sealedAt, mark) => {
      const now = Date.now();
      // A cookie auth.ts sealed, with another mark where its own was.
      const made = valueOf(await sessionCookie(person, cookiePassword, ADDRESS, DEPLOYED, sealedAt));
      assert.ok(made.startsWith(MARK), `auth.ts seals under ${MARK}`);
      assert.deepEqual(await readSession(asking(made), cookiePassword, DEPLOYED, sealedAt), person);
      assert.equal(await readSession(asking(mark + made.slice(MARK.length)), cookiePassword, DEPLOYED, sealedAt), null, `the mark "${mark}" in front of a ${MARK} cookie`);

      // A session sealed with the right key under another mark, as another version of auth.ts would seal it.
      const record = { ...person, exp: Math.floor(now / 1000) + 3600 };
      const underOther = await sealUnder(mark, record, cookiePassword);
      assert.equal(await readSession(asking(MARK + underOther), cookiePassword, DEPLOYED, now), null, `sealed under "${mark}", sent as ${MARK}`);
      assert.equal(await readSession(asking(mark + underOther), cookiePassword, DEPLOYED, now), null, `sealed under "${mark}", sent as "${mark}"`);
      // The same record under this version's mark opens, so the two lines above were refused for the mark alone.
      assert.deepEqual(await readSession(asking(MARK + (await sealUnder(MARK, record, cookiePassword))), cookiePassword, DEPLOYED, now), person);
    }),
  );
});

test("in a planned key change, a session sealed with the previous key opens to the same person and comes back sealed with the current key, with the end it had", async () => {
  await fc.assert(
    fc.asyncProperty(session, threeKeys, moment, withinSevenDays, afterwards, async (person, [current, previous, neither], sealedAt, age, late) => {
      const now = sealedAt + age;
      const old = valueOf(await sessionCookie(person, previous, ADDRESS, DEPLOYED, sealedAt));

      const opened = await openSession(asking(old), current, previous, DEPLOYED, now);
      assert.deepEqual(opened?.session, person, "the previous key opens it to the same person");
      const resealed = opened?.resealed ?? "";
      assert.match(resealed, /^crea-session=v1\.[\w-]+; /, "it comes back as a new cookie");
      // Sealed with the current key: that key alone opens it, and the previous key alone does not.
      assert.deepEqual(await readSession(asking(valueOf(resealed)), current, DEPLOYED, now), person);
      assert.equal(await readSession(asking(valueOf(resealed)), previous, DEPLOYED, now), null, "the new cookie is still sealed with the previous key");
      assert.deepEqual(await openSession(asking(valueOf(resealed)), current, previous, DEPLOYED, now), { session: person, resealed: null }, "the new cookie is sealed again");
      // The end it had: seven days from when it was first sealed, for the Worker and for the browser.
      assert.equal(await readSession(asking(valueOf(resealed)), current, DEPLOYED, sealedAt + SEVEN_DAYS + late, previous), null, "the new cookie outlasts the seven days of the old one");
      assert.ok(maxAge(resealed) >= 1 && maxAge(resealed) * SECOND <= SEVEN_DAYS - age + SECOND, `the browser is told to keep the new cookie ${maxAge(resealed)} s, with ${(SEVEN_DAYS - age) / SECOND} s left`);
      assert.equal(await openSession(asking(old), current, previous, DEPLOYED, sealedAt + SEVEN_DAYS + late), null, "the old cookie opens after its seven days");

      // A key that is neither opens nothing, and with no previous key set the old cookie does not open.
      const stranger = valueOf(await sessionCookie(person, neither, ADDRESS, DEPLOYED, sealedAt));
      assert.equal(await openSession(asking(stranger), current, previous, DEPLOYED, now), null, "a cookie sealed with a third key opens");
      assert.equal(await openSession(asking(old), current, undefined, DEPLOYED, now), null, "with no previous key set, the old cookie opens");
    }),
  );
});
