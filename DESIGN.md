# Crea Blue

Crea's design system. Read this before you build or change a page. It was copied on 4 December 2026 from the capstone's `Iterations/crea-blue/app/globals.css` (light theme) and its `DESIGN.md`. Where those two disagreed, the code's value is the one here. The tokens live in `app/app.css`; a page uses the names below and never writes a colour, size or weight of its own. Tailwind makes a class only when a file in `app/` uses it.

## The idea

A flat white page, blue marks on it, thin lines, sharp corners. Rows and hairlines, not boxes. One primary button per page, then plain words. Never bold. Nothing glows and nothing moves at rest.

## Palette

The owner's palette (9 November 2026): Off-white, Digital Blue and Offline, and nothing else. `#1665FE` is the one brand blue; the other blues are its states. `test/shell.test.ts` reads the three lines below.

- Off-white: `#FFFFFF` `#F4F4F4` `#DCDCDC` `#BDBDBD` `#989898`
- Digital Blue: `#8AC6FF` `#51A8FF` `#2984FF` `#1665FE` `#0B4BEA` `#103EBD` `#11245A`
- Offline: `#0C0C0C` `#161616` `#1E1E1E` `#3D3D3D`

## Colour roles

Tailwind knows only these colours, as `bg-<name>`, `text-<name>` and so on. Its own palette is switched off.

| Name | Value | Use |
| --- | --- | --- |
| `base` | `#FFFFFF` | the page, always flat (R16) |
| `quiet` | `#F4F4F4` | quiet surfaces (R16) |
| `label` | `#0C0C0C` | titles, values, body text |
| `label-2` | ink at 72 % | meta, labels, placeholders |
| `label-3` | ink at 50 % | disabled only; never information on its own |
| `accent` | `#1665FE` | every blue word: links, selected labels |
| `action` | `#1665FE` | the primary's fill, the focus ring, text selection, the caret |
| `action-press` | `#0B4BEA` | the primary while pressed |
| `on-action` | `#FFFFFF` | words on the primary, 4.85 : 1 |
| `line` | ink at 10 % | hairlines between rows |
| `line-strong` | ink at 20 % | secondary buttons, unselected chips |
| `line-field` | ink at 50 % | a text field's underline, 3 : 1 |
| `line-state` | `#1665FE` | a selected underline, a focused field |
| `red`, `green`, `orange` | `#B0000F`, `#1F7A36`, `#C93400` | errors, published, warnings; each passes 4.5 : 1 for words |

Blue means "this is yours or this is now": links, the selected item, the primary, the focus ring. It is never on section labels, secondary buttons, body text or backgrounds. `#989898` and lighter greys fail as text; they are for hairlines and disabled controls only.

## Type

Host Grotesk for headings and event names, Inter for everything else. Crea serves both from `public/fonts/` (R17): the capstone's variable latin and latin-ext files, held to weights 400 and 500 by their `@font-face` rules, with each family's OFL licence beside them. A browser fetches a latin-ext file only when the page holds a letter such as Ł, ř, Ş, ğ or Đ. Most Vietnamese letters (ặ, ế, ử) and every other script fall back to the device's fonts. Tailwind has only `font-normal` (400) and `font-medium` (500), and no text sizes of its own; every size is one of these utilities.

| Utility | Size / line, px | Weight | Use |
| --- | --- | --- | --- |
| `t-large` | 34 / 41 | 400 | the largest page titles |
| `t-title1` | 28 / 34 | 400 | page titles; every `h1` |
| `t-title2` | 22 / 28 | 500 | sheet titles |
| `t-title3` | 20 / 25 | 500 | empty states |
| `t-headline` | 17 / 22 | 500 | row titles |
| `t-body` | 17 / 22 | 400 | body |
| `t-callout` | 16 / 21 | 400 | programme titles, with `font-medium` |
| `t-sub` | 15 / 20 | 400 | meta, values, controls |
| `t-foot` | 13 / 18 | 400 | footnotes |
| `t-cap` | 12 / 16 | 500 | captions |
| `t-cap2` | 11 / 13 | 500 | index labels, with `caps` |

The title sizes and `name` are Host Grotesk; the rest are Inter. `name` sets an event's name in Host Grotesk at 500 at any size. `tnum` lines numbers up in Inter, even on a title. `caps` and `index-label` make small tracked capitals from sentence-case source text, for labels only.

Changed from the capstone: its `DESIGN.md` gives `t-large` and `t-title1` 500, its code 400, so 400. Its `t-cap2`, `index-label` and primary button label are 600; Crea's limit is 500, so they are 500.

## Corners, lines and spacing

- Corners: `rounded-small` 2 px, `rounded-inner` 4, `rounded-ctl` 6 for buttons, `rounded-group` 8, `rounded-sheet` 12. `rounded-full` only for people and state dots.
- Lines: one weight, a hairline, 0.5 px on dense screens and 1 px on others. `rule-t`, `rule-b` and `rule-y` draw it above, below or both; they use `box-shadow`, so do not stack two. `label-rule` runs from a section label to its count.
- Spacing: a 4 px grid. `gutter` is 20 px, the page's side margin; `index` is the 64 px left column of lists; `label` is 76 px for a form's label column.

## Controls

- Every button, link-button and input is at least 44 px tall (`h-11`). A link in running text is not a control and keeps the text's height.
- One primary per page: `btn-primary`, which fills it with `action` and presses to `action-press`. A page with a form has exactly one; a page without one may have none.
- Secondary actions are plain words in `label` at `t-sub font-medium`.
- Focus is a 2 px `action` ring, 2 px out, on every control. A text field may show focus with a 2 px `line-state` underline instead.
- Text selection and the caret are `action`.
- Every input has a visible label above it, `t-foot` in `label-2`.

## The shell

`app/components/Shell.tsx` is the top bar every host page shares, then the page in `<main>`. The bar holds, in order: the organization's name, Events, New event (the primary), the member's name, and Sign out. On a laptop it is one row; at 375 px it wraps to two rows, and nothing hides behind a menu. A long name wraps inside its own line. A page with its own main action, such as Propose or Approve, passes `pageHasMainAction` to `Shell`: that page keeps the one primary, and New event becomes a plain word like Events.

## Writing

Short and plain, second person, sentence case in the source. Numerals. No "please", no "we", no emoji, no long dashes. Every empty state names the next step with a button.

## The design check

`designChecks(address, cookies)` in `test/live/lib/design-checks.ts` opens a page in a real browser at 375 and 1280 px and returns what breaks the rules above. Every PR that adds or changes a page calls it from that page's live script. A signed-in page's script passes the session cookie it built as `cookies`, in the shape Playwright's `addCookies` takes: `[{ name, value, url }]`.

If the browser ends up at another address than the one given, such as the sign-in page, the check fails and checks nothing else, because the page it was given was never seen. Otherwise it fails a page when, at either width:

- the page is wider than the window, so it scrolls sideways;
- a control is under 44 px tall, disabled ones included. Controls are buttons, inputs, selects, text areas, `summary`, anything with `role="button"` or a `tabindex` other than -1, and link-buttons. A link is a link-button unless it is laid out inline and paints only its words; a fill, a border or a shadow makes it one;
- an input, select or text area has no visible label: a `<label>` for it, or the element its `aria-labelledby` names, that is laid out, larger than 1 px each way, on the page, not fully transparent itself or through a parent, and holding text: a label that shows only an image does not count. Screen-reader-only, off-screen and `opacity: 0` labels do not count;
- a control shows no change in the pixels up to 4 px around it when it takes keyboard focus, stays off-screen when focused, or cannot be reached with Tab. Tab is walked from the top of the page, so an autofocused field hides nothing, and disabled controls are left out of it. Each control is focused once. A date or time field is reached when Tab reaches its first part, and a radio when Tab reaches its group;
- a colour in use is not written in `app/app.css`. Colours are read at rest only, never in hover, focus or press: text, background, background gradients, caret, border, outline, underline, box shadow, and an SVG's fill and stroke. A gradient's stops are read only when the browser reports them as `rgb()` or `rgba()`, which it does for every token; a stop written in another form, such as `oklch()`, is not read. Opacity and colours drawn by `::before` and `::after` are not read;
- any element is heavier than 500;
- more than one control is filled with `action`, disabled ones included, or a form in the page's `<main>` has no such control in `<main>`. The top bar is outside `<main>`: its New event does not count for the page's form, and its Sign out form needs no primary;
- the accessibility scan (axe) reports any violation.

Rows and hairlines, sentence case and the order of a page's content are for the operator's review.

## Left out of the capstone's stylesheet

- Dark mode and its themes: the plan copies the light theme only, and the page is always `#FFFFFF` (R16).
- `prefers-contrast: more`: it swaps in stronger greys (ink at 92, 80, 60 and 40 %) that are not tokens here. Add them to the palette first.
- The underline focus for text fields: the capstone removes the ring from fields and shows a `line-state` underline instead. The ring stays on every field until the first form draws that underline, so no field is ever left without focus.
- `prefers-reduced-motion`: the capstone's rule tames page, sheet and icon animations that Crea does not have. Crea's only motion is the primary's press, which under reduced motion darkens without shrinking. A new animation adds its own reduced-motion rule.
- `t-stat` and `t-stat-lg`: 40 and 52 px numbers for statistics, which no M1 page shows.
- The `hit`, `hit-text` and `hit-y` utilities: they grow a small control's tap area with an invisible box. Crea makes every control 44 px tall instead, which the design check can measure.
- The `--float` shadow: it lifts floating sheets and menus. M1 has none, its shadow colours are not tokens, and Crea Blue is flat at rest.
