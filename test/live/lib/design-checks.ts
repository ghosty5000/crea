// The one design check every page's live script calls (PLAN-m1.md, "Checks that every PR runs"). It opens the page in
// Chromium at 375 and 1280 px wide and returns each way the page breaks Crea Blue. An empty list is a pass.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, chromium, type ElementHandle, type Page } from "@playwright/test";

const WIDTHS = [375, 1280];

// Every colour written in the token stylesheet is a token, so the stylesheet is the list.
const TOKENS = [
  ...readFileSync(new URL("../../../app/app.css", import.meta.url), "utf8").matchAll(/#[0-9a-f]{6}\b|rgb\([^)]*\)/gi),
].map((match) => match[0]);

// DESIGN.md: the primary is the one control filled with the brand blue.
const PRIMARY = "#1665fe";

const FOCUSABLE =
  "a[href], button:not(:disabled), input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex='-1']):not(:disabled)";

// A signed-in page's live script passes the session cookie it built, as [{ name, value, url: CREA_URL }]. A page that
// sends the browser to another address, such as sign-in, fails, because the page asked for was never checked.
//
// Some states of a page have no address of their own: a form that came back with its messages is the answer to a
// submit. For those the script passes `act`, which is run at each width once the page has loaded and brings the page
// into the state to check, such as pressing the form's button. `act` throws when the state did not come about, and
// the page must still be at the address given afterwards, so a submit that left for another page fails here too.
export async function designChecks(address: string, cookies: Parameters<BrowserContext["addCookies"]>[0] = [], act?: (page: Page) => Promise<void>): Promise<string[]> {
  const browser = await chromium.launch();
  try {
    const failures: string[] = [];
    for (const width of WIDTHS) {
      // AxeBuilder needs a page from a context made by newContext.
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      await context.addCookies(cookies);
      const page = await context.newPage();
      await page.goto(address, { waitUntil: "networkidle" });
      if (page.url() !== new URL(address).href) return [`${address} went to ${page.url()}, so it was not checked`];
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      if (act) {
        await act(page);
        if (page.url() !== new URL(address).href) return [`${address} went to ${page.url()} when the script acted on it, so it was not checked`];
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
      }
      const found = [
        ...(await page.evaluate(pageChecks, { tokens: TOKENS, primary: PRIMARY, focusable: FOCUSABLE })),
        ...(await focusChecks(page)),
        ...(await axeChecks(page)),
      ];
      failures.push(...found.map((failure) => `${width} px: ${failure}`));
      await context.close();
    }
    return failures;
  } finally {
    await browser.close();
  }
}

// Runs inside the page, so it can use only its arguments and the DOM.
function pageChecks({ tokens, primary, focusable }: { tokens: string[]; primary: string; focusable: string }): string[] {
  const failures = new Set<string>();
  const probe = document.createElement("i");
  document.body.appendChild(probe);
  const computed = (colour: string) => {
    probe.style.color = colour;
    return getComputedStyle(probe).color;
  };
  const allowed = new Set(tokens.map(computed));
  const action = computed(primary);
  probe.remove();

  const rendered = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const describe = (el: Element) => {
    const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    const name = el.getAttribute("name");
    return `<${el.localName}>${text ? ` "${text}"` : name ? ` name=${name}` : ""}`;
  };

  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) {
    failures.add(`the page scrolls sideways: it is ${root.scrollWidth} px wide in a ${root.clientWidth} px window`);
  }

  // A disabled control cannot take focus, but it is still a control a person sees and will try to press.
  const controls = [
    ...document.querySelectorAll(`${focusable}, [role=button], button:disabled, input:disabled, select:disabled, textarea:disabled`),
  ].filter(rendered);
  for (const el of controls) {
    // A link in running text is laid out inline and paints only its words. A link laid out as a box, or painted with a
    // fill, a border or a shadow, looks like a button: it is a link-button and needs the full height.
    const style = getComputedStyle(el);
    const paintsBox =
      style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
      style.backgroundImage !== "none" ||
      style.boxShadow !== "none" ||
      ["top", "right", "bottom", "left"].some((side) => parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0);
    if (el.localName === "a" && style.display === "inline" && !paintsBox) continue;
    const height = el.getBoundingClientRect().height;
    if (height < 44) failures.add(`${describe(el)} is ${Math.round(height)} px tall, under 44`);
  }

  // Typed as inputs because the Workers types in this project's tsconfig clash with HTMLSelectElement; selects and
  // text areas have the same labels property.
  const fields = document.querySelectorAll<HTMLInputElement>(
    "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea",
  );
  // A label a person can see: laid out, larger than the 1 px box that screen-reader-only CSS leaves, inside the page
  // rather than moved off it, not fully transparent itself or through a parent, and not empty.
  const seen = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const left = box.left + scrollX;
    const top = box.top + scrollY;
    const onPage = left + box.width > 0 && top + box.height > 0 && left < root.scrollWidth && top < root.scrollHeight;
    let clear = false;
    for (let up: Element | null = el; up; up = up.parentElement) if (getComputedStyle(up).opacity === "0") clear = true;
    return rendered(el) && box.width > 1 && box.height > 1 && onPage && !clear && el.innerText.trim() !== "";
  };
  for (const field of fields) {
    if (!rendered(field)) continue;
    const named = (field.getAttribute("aria-labelledby") ?? "").split(/\s+/).flatMap((id) => document.getElementById(id) ?? []);
    if (![...(field.labels ?? []), ...named].some(seen)) failures.add(`${describe(field)} has no visible label`);
  }

  for (const el of [root, ...document.querySelectorAll("body, body *")]) {
    if (el !== root && !rendered(el)) continue;
    const style = getComputedStyle(el);
    const used = [
      style.color,
      style.backgroundColor,
      style.caretColor,
      ...(style.boxShadow.match(/rgba?\([^)]*\)/g) ?? []),
      ...(style.backgroundImage.match(/rgba?\([^)]*\)/g) ?? []),
    ];
    for (const side of ["top", "right", "bottom", "left"]) {
      if (parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0) used.push(style.getPropertyValue(`border-${side}-color`));
    }
    if (style.outlineStyle !== "none") used.push(style.outlineColor);
    if (style.textDecorationLine !== "none") used.push(style.textDecorationColor);
    if (el instanceof SVGElement) used.push(style.fill, style.stroke);
    for (const colour of used) {
      if (colour === "none" || colour.startsWith("url(") || /^rgba\(.*, 0\)$/.test(colour) || allowed.has(colour)) continue;
      failures.add(`${colour} on ${describe(el)} is not a Crea Blue token`);
    }
    if (el !== root && Number(style.fontWeight) > 500) failures.add(`${describe(el)} is set at weight ${style.fontWeight}, above 500`);
  }

  // A page has at most one primary. A form is an action, so the page's own content needs its primary when it holds a
  // form. That content is <main>: the shell's top bar is the <header> above it, and the accessibility scan fails a page
  // without a <main>. So the top bar's New event is no primary for the page's form, and its Sign out form needs none.
  const primaries = controls.filter((el) => getComputedStyle(el).backgroundColor === action);
  if (primaries.length > 1) failures.add(`${primaries.length} primary buttons (${primaries.map(describe).join(", ")}), not one`);
  const main = document.querySelector("main");
  if (main?.querySelector("form") && !primaries.some((el) => main.contains(el))) {
    failures.add("the page has a form in <main> but no primary button there");
  }
  return [...failures];
}

// Tab alone cannot visit every control: it stops on each part of a date or time field while that one input keeps focus,
// and it enters a radio group at one radio, where the arrow keys move. So Tab is walked from the top only to find the
// controls it never reaches, and a radio counts as reached when Tab reaches its group. Then each control is focused
// directly, once, and its focus is visible when the pixels around it change. Script focus after the walk shows the
// same :focus-visible ring as Tab does.
async function focusChecks(page: Page): Promise<string[]> {
  const failures: string[] = [];
  const controls: { el: ElementHandle<Element>; name: string }[] = [];
  for (const el of await page.$$(`${FOCUSABLE}, [role=button]:not(:disabled)`)) {
    const name = await el.evaluate((node) => {
      const rendered = node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";
      return rendered ? `<${node.localName}> "${node.textContent?.trim() ?? ""}"` : "";
    });
    if (name) controls.push({ el, name });
  }

  // In Chromium a date-and-time field takes one press per part and one for its picker, 9 at most (with milliseconds). A
  // page that keeps focus for 10 presses per control has trapped it, and the controls after the trap are not reached.
  // Tab moves on from wherever focus is, so an autofocused field would hide the controls before it. Start the walk from
  // a mark at the top of the page that Tab itself never stops on.
  await page.evaluate(() => {
    const start = document.createElement("span");
    start.id = "design-check-tab-start";
    start.tabIndex = -1;
    document.body.insertBefore(start, document.body.firstChild);
    start.focus();
  });
  const reached = await page.evaluateHandle(() => new Set<Element>());
  for (let press = 0; press < controls.length * 10; press++) {
    await page.keyboard.press("Tab");
    const left = await page.evaluate((reached) => {
      const el = document.activeElement;
      if (!el || el === document.body) return true;
      reached.add(el);
      return false;
    }, reached);
    if (left) break;
  }
  await page.evaluate(() => document.getElementById("design-check-tab-start")?.remove());
  const unreached = [];
  for (const { el, name } of controls) {
    const missed = await el.evaluate((node, reached) => {
      const radio = (input: Element): input is HTMLInputElement =>
        input instanceof HTMLInputElement && input.type === "radio" && input.name !== "";
      const sameGroup = (other: Element) => radio(node) && radio(other) && other.name === node.name && other.form === node.form;
      return ![...reached].some((other) => other === node || sameGroup(other));
    }, reached);
    if (missed) unreached.push(name);
  }
  if (unreached.length > 0) {
    failures.push(`${unreached.length} of ${controls.length} controls cannot be reached with Tab (${unreached.join(", ")})`);
  }

  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  for (const { el, name } of controls) {
    await el.focus();
    const box = await el.evaluate((node) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
    });
    // The ring sits 2 px out and is 2 px wide, so look 4 px past the box.
    const x = Math.max(0, box.x - 4);
    const y = Math.max(0, box.y - 4);
    const clip = { x, y, width: Math.min(viewport.width, box.right + 4) - x, height: Math.min(viewport.height, box.bottom + 4) - y };
    if (clip.width <= 0 || clip.height <= 0) {
      failures.push(`focus is not visible on ${name}: it stays off-screen when focused`);
      continue;
    }
    const focused = await page.screenshot({ clip, animations: "disabled" });
    await el.evaluate((node) => (node as HTMLElement).blur());
    const blurred = await page.screenshot({ clip, animations: "disabled" });
    if (focused.equals(blurred)) failures.push(`focus is not visible on ${name}`);
  }
  return failures;
}

async function axeChecks(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.map(
    (violation) => `accessibility: ${violation.id}, ${violation.help} (${violation.nodes.map((node) => node.target.join(" ")).join("; ")})`,
  );
}
