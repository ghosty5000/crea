// The one design check every page's live script calls (PLAN-m1.md, "Checks that every PR runs"). It opens the page in
// Chromium at 375 and 1280 px wide and returns each way the page breaks Crea Blue. An empty list is a pass.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Page } from "@playwright/test";

const WIDTHS = [375, 1280];

// Every colour written in the token stylesheet is a token, so the stylesheet is the list.
const TOKENS = [
  ...readFileSync(new URL("../../../app/app.css", import.meta.url), "utf8").matchAll(/#[0-9a-f]{6}\b|rgb\([^)]*\)/gi),
].map((match) => match[0]);

// DESIGN.md: the primary is the one control filled with the brand blue.
const PRIMARY = "#1665fe";

const FOCUSABLE =
  "a[href], button:not(:disabled), input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex='-1'])";

export async function designChecks(address: string): Promise<string[]> {
  const browser = await chromium.launch();
  try {
    const failures: string[] = [];
    for (const width of WIDTHS) {
      // AxeBuilder needs a page from a context made by newContext.
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await context.newPage();
      await page.goto(address, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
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
  // rather than moved off it, and not empty.
  const seen = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const left = box.left + scrollX;
    const top = box.top + scrollY;
    const onPage = left + box.width > 0 && top + box.height > 0 && left < root.scrollWidth && top < root.scrollHeight;
    return rendered(el) && box.width > 1 && box.height > 1 && onPage && el.innerText.trim() !== "";
  };
  for (const field of fields) {
    if (!rendered(field)) continue;
    const named = (field.getAttribute("aria-labelledby") ?? "").split(/\s+/).flatMap((id) => document.getElementById(id) ?? []);
    if (![...(field.labels ?? []), ...named].some(seen)) failures.add(`${describe(field)} has no visible label`);
  }

  for (const el of [root, ...document.querySelectorAll("body, body *")]) {
    if (el !== root && !rendered(el)) continue;
    const style = getComputedStyle(el);
    const used = [style.color, style.backgroundColor, style.caretColor, ...(style.boxShadow.match(/rgba?\([^)]*\)/g) ?? [])];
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

  // A page with a form has an action, so it has exactly one primary; a page without one may have none.
  const primaries = controls.filter((el) => getComputedStyle(el).backgroundColor === action);
  if (primaries.length > 1) failures.add(`${primaries.length} primary buttons (${primaries.map(describe).join(", ")}), not one`);
  if (primaries.length === 0 && document.forms.length > 0) failures.add("the page has a form but no primary button");
  return [...failures];
}

// Tabs through the page from the top. A control's focus is visible when the pixels around it change as it takes focus.
async function focusChecks(page: Page): Promise<string[]> {
  const failures: string[] = [];
  const count = await page.evaluate(
    (focusable) =>
      [...document.querySelectorAll(focusable)].filter(
        (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden",
      ).length,
    FOCUSABLE,
  );
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  const seen = await page.evaluateHandle(() => new Set<Element>());
  let reached = 0;
  for (; reached < count; reached++) {
    await page.keyboard.press("Tab");
    const target = await page.evaluateHandle((seen) => {
      const el = document.activeElement;
      if (!el || el === document.body || seen.has(el)) return null;
      seen.add(el);
      return el as HTMLElement;
    }, seen);
    const el = target.asElement();
    if (!el) break;
    const box = await el.evaluate((node) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, name: `<${node.localName}> "${node.textContent?.trim() ?? ""}"` };
    });
    // The ring sits 2 px out and is 2 px wide, so look 4 px past the box.
    const x = Math.max(0, box.x - 4);
    const y = Math.max(0, box.y - 4);
    const clip = { x, y, width: Math.min(viewport.width, box.right + 4) - x, height: Math.min(viewport.height, box.bottom + 4) - y };
    if (clip.width <= 0 || clip.height <= 0) {
      failures.push(`focus is not visible on ${box.name}: it stays off-screen when focused`);
      continue;
    }
    const focused = await page.screenshot({ clip, animations: "disabled" });
    await el.evaluate((node) => (node as HTMLElement).blur());
    const blurred = await page.screenshot({ clip, animations: "disabled" });
    await el.evaluate((node) => (node as HTMLElement).focus());
    if (focused.equals(blurred)) failures.push(`focus is not visible on ${box.name}`);
  }
  if (reached < count) failures.push(`${count - reached} of ${count} controls cannot be reached with Tab`);
  return failures;
}

async function axeChecks(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.map(
    (violation) => `accessibility: ${violation.id}, ${violation.help} (${violation.nodes.map((node) => node.target.join(" ")).join("; ")})`,
  );
}
