# Crea Blue

Crea's design system. Read this before you build or change a page. It was copied on 4 December 2026 from the capstone's `Iterations/crea-blue/app/globals.css` (light theme) and its `DESIGN.md`. Where those two disagreed, the code's value is the one here. The tokens live in `app/app.css`; a page uses the names below and never writes a colour, size or weight of its own.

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

Host Grotesk for headings and event names, Inter for everything else. Crea serves both from `public/fonts/` (R17): the capstone's variable latin files, held to weights 400 and 500 by their `@font-face` rules. Text in other scripts falls back to the device's fonts. Tailwind has only `font-normal` (400) and `font-medium` (500), and no text sizes of its own; every size is one of these utilities.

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

`app/components/Shell.tsx` is the top bar every host page shares, then the page in `<main>`. The bar holds, in order: the organization's name, Events, New event (the primary), the member's name, and Sign out. On a laptop it is one row; at 375 px it wraps to two rows, and nothing hides behind a menu.

## Writing

Short and plain, second person, sentence case in the source. Numerals. No "please", no "we", no emoji, no long dashes. Every empty state names the next step with a button.

## The design check

`designChecks(address)` in `test/live/lib/design-checks.ts` opens a page in a real browser at 375 and 1280 px and returns what breaks the rules above. Every PR that adds or changes a page calls it from that page's live script. It fails a page when:

- the page scrolls sideways;
- a button, link-button or input is under 44 px tall;
- an input has no visible label;
- a control shows no visible change when it takes keyboard focus, or cannot be reached with Tab;
- a colour in use is not written in `app/app.css`, or any text is heavier than 500;
- it has more than one primary, or a form and no primary;
- the accessibility scan (axe) reports anything.

Rows and hairlines, sentence case and the order of a page's content are for the operator's review.
