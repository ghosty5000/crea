import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed } from "../src/records.js";
import { handle } from "../src/server.js";

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
const seededState = loadSeed(seedPath);
const springPath = "/proposals/spring-screening";
const springApprovePath = "/proposals/spring-screening/approve";
const springPublicPath = "/events/spring-screening";

const SPRING = {
  title: "Spring screening",
  startsAt: "2026-04-12T19:00",
  place: "Student center room 1",
  summary: "One public screening of a student film.",
};

function cookieFor(memberId) {
  const { password } = seededState.organization.members.find((member) => member.id === memberId);
  const body = new URLSearchParams({ member: memberId, password }).toString();
  const res = handle("POST", "/sign-in", seededState, { body });
  assert.equal(res.status, 303);
  return res.headers["set-cookie"].split(";")[0];
}

const memberCookie = cookieFor("film-club-member");
const leadCookie = cookieFor("film-club-lead");

function fileAs(cookie, state, fields = SPRING) {
  const body = new URLSearchParams(fields).toString();
  return handle("POST", "/proposals/new", state, { cookie, body });
}

function proposals(state) {
  return [state.proposal, ...(state.filed ?? [])];
}

function buttons(body) {
  return body.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
}

function control(body, name) {
  const tags = body.match(/<(input|textarea)\b[^>]*>/g) ?? [];
  return tags.find((tag) => tag.includes(`name="${name}"`));
}

function alerts(body) {
  return body.match(/<[a-z]+ role="alert">[^<]+<\/[a-z]+>/g) ?? [];
}

function assertSentToSignIn(res, state) {
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, "/sign-in");
  assert.equal(res.state, state);
}

test("no cookie sends GET and POST /proposals/new to /sign-in and files nothing", () => {
  assertSentToSignIn(handle("GET", "/proposals/new", seededState), seededState);
  const body = new URLSearchParams(SPRING).toString();
  assertSentToSignIn(handle("POST", "/proposals/new", seededState, { body }), seededState);
  const garbage = { cookie: "crea-session=not-a-token", body };
  assertSentToSignIn(handle("POST", "/proposals/new", seededState, garbage), seededState);
});

test("a member opens the form with four labelled required fields and one File button", () => {
  const res = handle("GET", "/proposals/new", seededState, { cookie: memberCookie });
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"].startsWith("text/html"), true);
  assert.equal(res.state, seededState);
  assert.equal(res.body.startsWith("<!DOCTYPE html>"), true);
  assert.equal(res.body.includes('<p class="host">Film Club</p>'), true);
  assert.equal(res.body.includes("<h1>File a proposal</h1>"), true);
  assert.equal(res.body.includes('<form method="post" action="/proposals/new">'), true);
  for (const name of ["title", "startsAt", "place", "summary"]) {
    assert.equal(res.body.includes(`<label for="${name}">`), true);
    const tag = control(res.body, name);
    assert.equal(tag.includes(`id="${name}"`), true);
    assert.equal(tag.includes(" required"), true);
  }
  assert.equal(control(res.body, "startsAt").includes('type="datetime-local"'), true);
  assert.equal(control(res.body, "summary").startsWith("<textarea"), true);
  assert.deepEqual(buttons(res.body), ['<button type="submit">File</button>']);
  assert.deepEqual(alerts(res.body), []);
  assert.equal(res.body.includes("Publish"), false);
});

test("the first member POST files Spring screening as pending and redirects to it", () => {
  const res = fileAs(memberCookie, seededState);
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, springPath);
  assert.deepEqual(
    proposals(res.state).filter((proposal) => proposal.id === "spring-screening"),
    [
      {
        id: "spring-screening",
        title: "Spring screening",
        startsAt: "2026-04-12T19:00:00-04:00",
        place: "Student center room 1",
        summary: "One public screening of a student film.",
        status: "pending_approval",
      },
    ],
  );
  assert.equal(proposals(seededState).length, 1);

  const page = handle("GET", res.headers.location, res.state, { cookie: memberCookie });
  assert.equal(page.status, 200);
  assert.equal(page.body.includes("<h1>Spring screening</h1>"), true);
  assert.deepEqual(buttons(page.body), []);
});

test("a second POST of the same title returns the same 303 and files nothing more", () => {
  const first = fileAs(memberCookie, seededState);
  const second = fileAs(memberCookie, first.state);
  assert.equal(second.status, 303);
  assert.equal(second.headers.location, springPath);
  assert.equal(second.state, first.state);
  const spring = proposals(second.state).filter((proposal) => proposal.id === "spring-screening");
  assert.equal(spring.length, 1);
  assert.equal(proposals(second.state).length, 2);
});

test("a title that matches the seeded proposal lands on it and changes nothing", () => {
  const res = fileAs(memberCookie, seededState, { ...SPRING, title: "Winter screening" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, "/proposals/winter-screening");
  assert.equal(res.state, seededState);
});

test("the lead approves the filed proposal and a guest opens its link with no cookie", () => {
  const filed = fileAs(memberCookie, seededState);
  assert.equal(handle("GET", springPublicPath, filed.state).status, 404);

  const leadPage = handle("GET", springPath, filed.state, { cookie: leadCookie });
  assert.equal(leadPage.status, 200);
  assert.equal(leadPage.body.includes(`action="${springApprovePath}"`), true);
  assert.deepEqual(buttons(leadPage.body), ['<button type="submit">Publish</button>']);

  const posted = handle("POST", springApprovePath, filed.state, { cookie: leadCookie });
  assert.equal(posted.status, 303);
  assert.equal(posted.headers.location, springPublicPath);
  const spring = proposals(posted.state).find((proposal) => proposal.id === "spring-screening");
  assert.equal(spring.status, "published");
  assert.equal(posted.state.proposal.status, "pending_approval");

  const page = handle("GET", springPublicPath, posted.state);
  assert.equal(page.status, 200);
  assert.equal(page.body.startsWith("<!DOCTYPE html>"), true);
  for (const text of [
    '<p class="host">Film Club</p>',
    "<h1>Spring screening</h1>",
    'datetime="2026-04-12T19:00:00-04:00"',
    "April 12, 2026, 7:00 PM",
    "Student center room 1",
    "One public screening of a student film.",
  ]) {
    assert.equal(page.body.includes(text), true);
  }
  assert.equal(page.body.includes("Publish"), false);
  assert.deepEqual(buttons(page.body), []);

  const withCookie = handle("GET", springPublicPath, posted.state, { cookie: leadCookie });
  assert.equal(withCookie.status, 200);
  assert.equal(withCookie.body, page.body);
  assert.equal(handle("GET", "/events/winter-screening", posted.state).status, 404);
});

test("filing Spring screening leaves the Winter screening link at 404", () => {
  const filed = fileAs(memberCookie, seededState);
  const res = handle("GET", "/events/winter-screening", filed.state);
  assert.equal(res.status, 404);
  assert.equal(res.body.includes("Winter screening"), false);
});

test("a member approve POST on the filed proposal returns 403 and it stays pending", () => {
  const filed = fileAs(memberCookie, seededState);
  const res = handle("POST", springApprovePath, filed.state, { cookie: memberCookie });
  assert.equal(res.status, 403);
  assert.equal(res.state, filed.state);
  assert.equal(handle("GET", springPublicPath, res.state).status, 404);
});

test("the lead may file too and the proposal still waits for approval", () => {
  const form = handle("GET", "/proposals/new", seededState, { cookie: leadCookie });
  assert.equal(form.status, 200);
  assert.deepEqual(buttons(form.body), ['<button type="submit">File</button>']);

  const res = fileAs(leadCookie, seededState);
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, springPath);
  const spring = proposals(res.state).find((proposal) => proposal.id === "spring-screening");
  assert.equal(spring.status, "pending_approval");
  assert.equal(handle("GET", springPublicPath, res.state).status, 404);
});

test("a December start is stored with the -05:00 offset", () => {
  const fields = { ...SPRING, title: "Holiday screening", startsAt: "2026-12-20T19:00" };
  const res = fileAs(memberCookie, seededState, fields);
  assert.equal(res.headers.location, "/proposals/holiday-screening");
  const page = handle("GET", res.headers.location, res.state, { cookie: memberCookie });
  assert.equal(page.status, 200);
  assert.equal(page.body.includes('datetime="2026-12-20T19:00:00-05:00"'), true);
  assert.equal(page.body.includes("December 20, 2026, 7:00 PM"), true);
});

test("a start near a clock change gets the offset in force at that wall time", () => {
  const cases = [
    ["2026-03-08T05:00", 'datetime="2026-03-08T05:00:00-04:00"'],
    ["2026-11-01T03:00", 'datetime="2026-11-01T03:00:00-05:00"'],
  ];
  for (const [startsAt, datetime] of cases) {
    const res = fileAs(memberCookie, seededState, { ...SPRING, startsAt });
    const page = handle("GET", springPath, res.state, { cookie: memberCookie });
    assert.equal(page.body.includes(datetime), true);
  }
});

test("the server trims the title, the place, and the summary", () => {
  const fields = {
    ...SPRING,
    title: "  Spring screening ",
    place: " Student center room 1\t",
    summary: "\nOne public screening of a student film.  ",
  };
  const res = fileAs(memberCookie, seededState, fields);
  assert.equal(res.headers.location, springPath);
  const page = handle("GET", springPath, res.state, { cookie: memberCookie });
  assert.equal(page.body.includes("<h1>Spring screening</h1>"), true);
  assert.equal(page.body.includes('<p class="meta">Student center room 1</p>'), true);
  assert.equal(
    page.body.includes('<p class="summary">One public screening of a student film.</p>'),
    true,
  );
});

const invalid = {
  "a blank title": { title: "   " },
  "a title with no letter or digit": { title: "?!" },
  "a title whose id is new": { title: " New! " },
  "a blank start": { startsAt: "" },
  "a start with seconds": { startsAt: "2026-04-12T19:00:00" },
  "a start with a space": { startsAt: "2026-04-12 19:00" },
  "a start on February 30": { startsAt: "2026-02-30T19:00" },
  "a start at hour 24": { startsAt: "2026-04-12T24:00" },
  "a start whose offset has seconds": { startsAt: "1800-01-01T19:00" },
  "a blank place": { place: "\t" },
  "a blank summary": { summary: "\n " },
};

for (const [name, change] of Object.entries(invalid)) {
  test(`${name} returns 400 with the form and files nothing`, () => {
    const res = fileAs(memberCookie, seededState, { ...SPRING, ...change });
    assert.equal(res.status, 400);
    assert.equal(res.headers["content-type"].startsWith("text/html"), true);
    assert.equal(res.state, seededState);
    assert.equal(res.body.includes("<h1>File a proposal</h1>"), true);
    assert.equal(res.body.includes('<form method="post" action="/proposals/new">'), true);
    assert.equal(alerts(res.body).length, 1);
    assert.deepEqual(buttons(res.body), ['<button type="submit">File</button>']);
  });
}

test("a POST with no body returns 400 and files nothing", () => {
  const res = handle("POST", "/proposals/new", seededState, { cookie: memberCookie });
  assert.equal(res.status, 400);
  assert.equal(res.state, seededState);
  assert.equal(alerts(res.body).length, 1);
});

test("the 400 page keeps the typed values and escapes them", () => {
  const fields = {
    title: "Spring screening",
    startsAt: "not a time",
    place: '"><script>x</script>',
    summary: "</textarea><script>y</script>",
  };
  const res = fileAs(memberCookie, seededState, fields);
  assert.equal(res.status, 400);
  assert.equal(res.body.includes("<script>"), false);
  assert.equal(control(res.body, "title").includes('value="Spring screening"'), true);
  assert.equal(control(res.body, "startsAt").includes('value="not a time"'), true);
  assert.equal(
    control(res.body, "place").includes('value="&quot;&gt;&lt;script&gt;x&lt;/script&gt;"'),
    true,
  );
  assert.equal(
    res.body.includes(">&lt;/textarea&gt;&lt;script&gt;y&lt;/script&gt;</textarea>"),
    true,
  );
});

test("a proposal path asks for sign-in before it looks up the id", () => {
  const filed = fileAs(memberCookie, seededState);
  for (const path of [springPath, "/proposals/no-such-screening", springApprovePath]) {
    const method = path.endsWith("/approve") ? "POST" : "GET";
    assertSentToSignIn(handle(method, path, filed.state), filed.state);
  }
});

test("a signed-in request for an unknown id returns 404", () => {
  for (const path of ["/proposals/no-such-screening", "/proposals/constructor"]) {
    const res = handle("GET", path, seededState, { cookie: memberCookie });
    assert.equal(res.status, 404);
  }
  const res = handle("POST", "/proposals/no-such-screening/approve", seededState, {
    cookie: leadCookie,
  });
  assert.equal(res.status, 404);
  assert.equal(res.state, seededState);
  assert.equal(handle("GET", "/events/constructor", seededState).status, 404);
});
