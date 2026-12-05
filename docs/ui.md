# How Crea pages get their parts

This file is for every agent that builds or changes a Crea page, and for the founder. It says which skills make the design decisions, which libraries the parts come from, how a borrowed part becomes Crea's, and how to record what was taken, from where and why.

The founder's direction, 4 December 2026: the skills are "the framework for design and decisions", the parts come from the libraries, "especially react bits", and every agent documents "what you got and from where as well as why you made that decision".

Status: approved by the founder in words on 4 December 2026. The "Styling and parts" row of `STACK.md` lets Crea copy code from these libraries. No package is added for a part in M1 (see "Adding a package").

The design itself lives in `DESIGN.md` and the tokens in `app/app.css`, both added by `m1-04-crea-blue-shell`. This file does not repeat them. Where this file and `DESIGN.md` disagree, `DESIGN.md` wins. Where either disagrees with `STACK.md` or `PLAN-m1.md`, those win.

For brand imagery, the company website and the dashboard's data style, follow the rules in `/Users/alexmuir/dev/crea-design/research/crea-design-direction.md`, as "Research outside this repository" in `AGENTS.md` says. `DESIGN.md` wins where they disagree. When a page PR follows one of those rules, its log under `docs/ui-log/` names the rule by number. An agent that cannot read that folder, such as one running on GitHub or in the cloud, builds from `DESIGN.md` alone, adds no brand imagery, and says in its PR that it did not read the design direction.

## The rule in three lines

1. Skills decide. The skills below choose the layout, the states, the motion and the review, and `DESIGN.md` gives the numbers.
2. Libraries supply. Parts come from the eight sources below, copied into Crea and restyled until they look like Crea and nothing else.
3. Every borrowed part is logged. The PR adds its own log file under `docs/ui-log/`, as "Provenance log" at the end of this file says, and the PR body links to it.

## Which skill decides what

Path roots used below: `addy` is `/Users/alexmuir/.ai-tools/apps/claude/plugins/marketplaces/addy-agent-skills/skills`, `gstack` is `/Users/alexmuir/.claude/skills`, `shared` is `/Users/alexmuir/.ai-tools/shared/skills`, and `pstack` is `/Users/alexmuir/.ai-tools/apps/claude/plugins/marketplaces/cursor-plugins/pstack/skills`. The three `21st` skills have no file. Load them with the Skill tool as `21st:21st-ui-reference`, `21st:21st-ui-build` and `21st:21st-ui-review`.

| Moment | Skill | What to take from it |
| --- | --- | --- |
| The whole run | `pstack/poteto-mode/SKILL.md` and `worker.md` | Name the data shape first. Make the smallest change. Borrow the smallest part and delete what the page does not use. Prove the page works on the real page, not by reading code. Write log rows and PR text by `unslop` and `technical-writing`. Use the PR body headings from `worker.md`. |
| Before code: the page brief | `addy/frontend-ui-engineering/SKILL.md`, section "Reference-led UI quality" | The short design contract: the page's job, its one primary action, its states, its rules at 375 and 1280 px, and the patterns it rejects. |
| Choosing what kind of part a need calls for | `ux-components` MCP, tools `recommend` and `lookup` | The part's usual name and the states to build. It gives no code. |
| Finding references | `21st:21st-ui-reference` | At least three searches for a page and two for one part. Look at each preview, compare at least three results, take structure and never style, and list the links used. |
| Adapting a found part | `21st:21st-ui-build`, steps 2, 4, 6 and 7 | Reuse Crea's own parts first. Rewrite the part for React Router. Keep keyboard use, focus, reduced motion and every state. Do not run `21st init` (it adds `.21st/` files to the repository) or `21st generate` (it spends paid credits). |
| Building the page | `addy/frontend-ui-engineering/SKILL.md` | States, semantics, keyboard use, and the "Avoid the AI aesthetic" table. Two of its examples do not apply: Crea has no optimistic updates (`PLAN-m1.md`) and no pulsing skeletons (`DESIGN.md`). Check at 375 and 1280 px as well as its four widths. |
| Adding motion to a control | `gstack/design-motion/SKILL.md`, product mode in `sections/product-motion.md` | The motion table, Gate row first. A control used by keyboard shortcut or 100 or more times a day gets no motion. Crea's tokens win over its numbers. |
| Accessibility beyond the automated scan | `addy/accessibility-engineering/SKILL.md`, Phase 3 | The manual passes: keyboard only, a screen reader (VoiceOver on this Mac), 200 % zoom, forced colours and reduced motion. |
| Proving the page works | `.cursor/skills/verify-crea/SKILL.md` | Launch, drive the feature, keep the evidence. For console errors, network requests or paint timing, add `addy/browser-testing-with-devtools/SKILL.md` (it needs the `chrome-devtools` MCP). |
| Visual check before review | `gstack/design-review/SKILL.md` with `--build`, and `21st:21st-ui-review` | design-review's AI slop list (its category 9) and its hierarchy checks. 21st-ui-review's split of proven defects from matters of taste. |
| Reviewing a page plan with the founder | `gstack/plan-design-review/SKILL.md` | It asks the person questions, so it runs in the founder's own session, never inside a builder's run. |
| The founder's reference pages | `gstack/design-shotgun/SKILL.md`, `gstack/design-pipeline/SKILL.md` | Variants side by side and two picks. The founder owns these pages and decides when to make them. Not part of a page PR. |
| Not for Crea's product pages | `gstack/design-consultation`, `gstack/design-html`, `gstack/modern-web-design`, `shared/stageshow` | design-consultation proposes a new design system, and Crea Blue is decided. design-html writes standalone HTML, not React Router components. modern-web-design picks landing-page archetypes, and stageshow draws faux product screens. Both fit a future Crea marketing page, the pitch deck or docs, never a page inside the app. |

## Where parts come from

### Order of preference

Look in this order and stop at the first part that passes "Does it feel like ours?".

For structure (fields, buttons, rows, tables, empty states, inline messages):
1. Crea's own parts in `app/components/` and the recipes in `DESIGN.md`. Reuse beats a lookalike.
2. shadcn/ui. Its parts are plain, accessible markup with few defaults to undo. It is MIT and has a React Router install guide.
3. A 21st.dev result whose licence allows it, when shadcn has no such part.

For the few signature moments listed under "What makes a Crea page feel finished":
1. React Bits, as the founder asked. Take the technique and rewrite it in CSS. Its packages do not ship in M1.
2. Animate UI, then Cult UI, then Animata, for motion on a host-page control.
3. Magic UI and Aceternity UI last. Most of their parts are marketing effects, many of which loop, and Aceternity's terms conflict (see "Licences").

For references (how other products lay out the same screen), search 21st.dev first.

### The eight sources

Read on 4 December 2026 from each source's own pages, registry files and repository. The detail is in the founder's wiki, `/Users/alexmuir/vaults/agent-tooling/raw/articles/2026-12-04-<source>.md`.

The "How it installs" and "Packages a part brings" columns describe each library's own setup. Crea runs none of those commands and installs none of those packages. A builder copies the code by hand, as "How a borrowed part becomes Crea's" says.

| Source | Use it in Crea for | How it installs | Packages a part brings | Caution |
| --- | --- | --- | --- | --- |
| [shadcn/ui](https://ui.shadcn.com/docs/components) | Field, Input, Label, Textarea, Native Select, Button, Item, Table, Separator, Empty, Kbd, Skeleton, Alert | `npx shadcn@latest add <name>` (CLI 4.24.0) or the code on each docs page. In Crea, copy by hand. | `cn` 0.5.2 (in place of the pair `clsx` and `tailwind-merge`), `class-variance-authority` 0.7.1, `lucide-react` 1.87.0, and for menus, dialogs and tooltips one of `@base-ui/react` 1.9.0, `radix-ui` 1.8.1 or `react-aria-components` 1.23.0. `init` adds `tw-animate-css` 1.4.0 and `shadcn` to development packages. `sonner` 2.0.8 brings `next-themes`. | Never run `shadcn init` on Crea. It adds colour blocks and a radius scale to the stylesheet, and its `accent` means a grey hover fill, while Crea's `accent` is the blue. Its default classes (`h-9`, `text-sm`, `rounded-lg`) do not exist in Crea. |
| [React Bits](https://reactbits.dev/get-started/index) | Techniques for the signature moments | `npx shadcn@latest add @react-bits/<Name>-TS-TW`, jsrepo, or copy. Four flavours. Take TypeScript with Tailwind. | 134 of its 221 parts need nothing beyond React. The rest use `motion` (28 parts), `gsap` with plugins (18), Hugeicons (about 28), `ogl` (9), `three` (6) or `matter-js` (2). 105 of 221 draw with WebGL. | Most move at rest or on page load. AnimatedContent, FadeContent and SplitText render hidden until scripts run. 12 parts ignore reduced motion. Every file starts with `'use client'`. |
| [21st.dev](https://21st.dev) | References for any screen. A second source of parts. | `npx shadcn@latest add "https://21st.dev/r/<author>/<slug>?api_key=<key>"`, or the MCP tool `get_component`. Both need a 21st account. | Different per part. Each search result's `fit` line lists its npm packages and animation libraries. | Over 12,000 parts by many authors, so quality varies. Some depend on `next`. The licence is per part. The free plan allows 2 code fetches a day. |
| [Animate UI](https://animate-ui.com) | Motion for a structural control, such as an accordion or tabs, if a host page ever needs animated open and close | `npm install @animate-ui/react motion` and a codemod. Backgrounds and icons by registry, `@animate-ui/<name>`. | `@animate-ui/react` 2.4.6, `motion` 14.14.0 and one primitive library | Three packages before the first part. Its entrance effects start at opacity 0, so their content likely stays hidden until scripts run (not tested). It honours reduced motion by default. |
| [Cult UI](https://www.cult-ui.com) | References for host-page interactions: Expandable, Popover Form, Side Panel | `npx shadcn@latest add @cult-ui/<name>` or copy | `motion` (65 parts), `lucide-react` (38), `@base-ui/react` (15). WebGL in a few, through `@paper-design/shaders-react`, `cobe` or `three`. | 14 parts import `next/image` or `next/link`. Heavy use of Tailwind's default colours. The ten files checked have no reduced-motion handling, although its FAQ says they do. |
| [Animata](https://animata.design/components) | References for small product widgets | `npx shadcn@latest add https://animata.design/r/<category>/<name>.json` or copy | 111 of its 153 parts need nothing beyond React. Others use `lucide-react` or `motion`. 19 import packages they do not declare, so the CLI misses them. | 109 of 153 use Tailwind's default colours. 3 import Next.js. Its reduced-motion claim holds for 16 of 153. |
| [Magic UI](https://magicui.design/docs/components) | Nothing on M1 product pages. A future marketing page. | `npx shadcn@latest add @magicui/<name>` or copy | `motion`. Globe adds `cobe` (WebGL). | Marquee, Border Beam and Shimmer Button loop. 10 of 79 honour reduced motion. |
| [Aceternity UI](https://ui.aceternity.com/components) | References only, until the founder accepts its terms | `npx shadcn@latest add @aceternity/<name>` or copy | `motion`, `@tabler/icons-react`. Some add `three` or `@tsparticles/*`. | Its terms conflict (see "Licences"). 5 of 114 parts honour reduced motion and 68 use Tailwind's default colours. |

Ways a builder can search, all usable from this machine:
- The 21st MCP. `search` is free and returns previews, packages, origin and use counts. `get_component` returns code and counts against the daily limit.
- The `Shadcn_UI` MCP. `list_components` returns 46 shadcn parts, fewer than the docs site's 66, and `get_component_metadata` failed for `dialog` on 4 December. Check the docs page before trusting it.
- The `ux-components` MCP, for the name and states of a kind of part. It has no code.
- shadcn's own MCP (`npx shadcn@latest mcp`) searches any registry named in a `components.json`. Crea has no `components.json`, and this setup has not been tested.
- Each source's `llms.txt`, and a `.md` copy of each docs page at React Bits, Cult UI, Animata and 21st.dev.

## Licences

shadcn/ui, React Bits, Animate UI, Cult UI, Animata and Magic UI allow use inside a commercial product such as Crea, with the limits below, and none of the six asks for credit shown on the page. 21st.dev depends on each part, and Aceternity UI's own pages conflict. The MIT-based licences ask that the copyright and licence notice stay with every copy of the code, so every copied file keeps it (see step 9 of the next section).

- shadcn/ui: MIT License. Commercial use allowed. Keep the notice. No paid tier for the components. [LICENSE.md](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md)
- React Bits: "MIT + Commons Clause License Condition v1.0". Commercial use inside a product is allowed. Selling, sublicensing or handing out the components themselves, alone, in a bundle or ported, is not. Keep the notice. A separate paid React Bits Pro exists, one-time $129 to $349. Crea does not need it. [LICENSE.md](https://github.com/DavidHDev/react-bits/blob/main/LICENSE.md)
- 21st.dev: the licence differs per part. The site's terms keep each part the property of its author and 21st Labs, forbid scraping, resale and redistribution, and grant no commercial right of their own. To check one part, open its address with `.md` added at the end, for example `https://21st.dev/@shadcn/components/button.md`, and read the `License:` line. Copy only a part whose line names an open licence such as `mit`. A part marked `no-license`, or with no line, is a reference only. Paid plans start at $6 a month, billed yearly, for unlimited code fetches. [Terms](https://21st.dev/terms)
- Animate UI: "MIT + Commons Clause License Condition". Commercial use inside a product is allowed. Selling or handing out the components themselves in their original form is not. Keep the notice. No paid tier found. [LICENSE.md](https://github.com/imskyleen/animate-ui/blob/main/LICENSE.md)
- Cult UI: MIT License. Commercial use allowed. Keep the notice, even though its FAQ says no credit is needed. Its paid Pro tier closed on 30 September 2026. [LICENSE.md](https://github.com/nolly-studio/cult-ui/blob/main/LICENSE.md)
- Animata: MIT License. Commercial use allowed. Keep the notice. No paid tier. [LICENSE.md](https://github.com/codse/animata/blob/main/LICENSE.md)
- Magic UI: MIT License for the free parts. Commercial use allowed. Keep the notice. Magic UI Pro ($199) has its own licence that forbids passing the code on and sets $10,000 damages per breach. Crea does not need Pro. [LICENSE.md](https://github.com/magicuidesign/magicui/blob/main/LICENSE.md), [Pro licence](https://pro.magicui.design/license)
- Aceternity UI: no open-source licence for the free parts. Its pricing page says they are free for commercial projects and its licence page allows unlimited end products, but its site terms forbid copying material from the site. Its Pro tier costs $169 a year, $199 once or $1,590 for a team. Treat it as a reference only until the founder accepts the licence page's reading. [Licence](https://ui.aceternity.com/licence), [Terms](https://ui.aceternity.com/terms), [Pricing](https://ui.aceternity.com/pricing)

Packages carry their own licences. `gsap` is free for commercial use under GreenSock's own "Standard 'no charge' license", which is not open source. `lucide-react` is ISC and `class-variance-authority` is Apache-2.0. `motion`, `radix-ui`, `@base-ui/react`, `cn` and `three` are MIT. `ogl` is Unlicense.

## Adding a package

No package is added for a part in M1. If a part seems to need one, the builder stops and brings the founder an assessment in plain language. The assessment answers five questions:
- What needs the package, and why will copying the code or using the browser's own elements not do?
- How large is it compressed, and what does it do to the first load of the page that would use it? Measure it in Crea's build against that PR's fail numbers, which step 7 of "How a borrowed part becomes Crea's" lists.
- Does it work when the page is rendered on the server first, and does it honour reduced motion?
- What is its licence?
- What would it conflict with among Crea's goals, which are a fast public page, a quiet look and a small Worker?

Only the founder's yes and a new row in the "Outside packages" table of `PLAN-m1.md` let a package in.

## How a borrowed part becomes Crea's

1. Read the part on its docs page, its registry file or with the 21st MCP. Never run a library's `init`, its `add` or `npm install` inside Crea. Each changes `package.json` or `app/app.css`.
2. Copy the TypeScript and Tailwind flavour into its own file, `app/components/<Part>.tsx`, one part per file, named like `Shell.tsx`.
3. Delete what Crea cannot use. `"use client"` does nothing in React Router, so it goes. Replace `next/link` with React Router's `Link` and `next/image` with `<img>` with a width and height, and delete `next-themes`. Delete `dark:` classes, because Crea has no dark mode. Remove every import of a package that is not already in Crea's `package.json`; imports from `react` and `react-router` stay. A `cn(...)` or `cva(...)` call becomes a plain class string, with any condition written out in the part itself. A `lucide-react` icon becomes a word or goes. A part that cannot work without its package, such as one built on `motion`, is rewritten in CSS or dropped.
4. Restyle every class to Crea's tokens with the table below. Tailwind's own colours, text sizes, weights and corners are switched off in `app/app.css`, so a class such as `text-sm` or `bg-white` renders nothing and raises no error. Check the rendered page, not the build. Spacing classes still work, but half steps such as `gap-1.5` (6 px) and `py-2.5` (10 px) are off the 4 px grid, so round them.
5. Make it server-rendered first. The page's HTML from the server shows the part's content complete and readable. Nothing starts at opacity 0 or `invisible`, and forms post with scripts off. Canvas and WebGL draw nothing on the server, so a part that needs them fails.
6. Fit the motion to "Motion" under "What makes a Crea page feel finished". Under `prefers-reduced-motion: reduce`, nothing moves or scales. Opacity and colour changes may stay.
7. Stay inside the plan's size and speed fail numbers. A PR fails when:
   - The CSS and fonts on a first load exceed 250 KB compressed (`m1-04`). The two font files already take about 93 KB, measured from their file sizes.
   - The Events page gains more than 5 KB of compressed script (`m1-15`). `motion` alone is 43 KB for its full component, or just over 5 KB with `LazyMotion`, by its own documentation.
   - The public page takes over 1,000 ms to first paint on a throttled phone (`m1-19`), or a median over 60 ms to serve (`m1-12`).
   - A later PR makes the public page or the host view more than 5 ms slower (`m1-20`, `m1-21`).

   Also, the public page loads no script for keyboard keys (`m1-15`), and no page requests anything from another company's server (`m1-04`). That rules out fonts, images and scripts from a library's demo hosting.
8. Pass the design checks at 375 and 1280 px: every control at least 44 px tall, a visible label on every input, visible keyboard focus, only Crea Blue tokens, no weight above 500, at most one primary and exactly one on a page with a form, and zero failures in the accessibility scan. The check reads text, background, border and caret colours and box shadows. It cannot see SVG fills and strokes, gradients or canvas pixels, so check those by eye under "Does it feel like ours?".
9. Keep the licence notice. The copied file's first lines name the source address, the licence and its copyright line. The notice does not replace the full text: before a part is copied, the full text of its licence must be in `docs/licenses/`. The file is `docs/licenses/<source>.md` when the whole source has one licence. A source whose licence differs per part (21st.dev) gets one file per licence in use, `docs/licenses/<source>-<licence>.md`, for example `docs/licenses/21st-apache-2.0.md`. The PR that copies the first part under a licence adds that file. Follow what the licence itself asks beyond that. Apache-2.0, for example, also wants a changed file to say that it was changed, and any `NOTICE` file from the source kept; put the notice text in the same `docs/licenses/` file.
10. Log it. Add a row to the PR's own file in `docs/ui-log/`, as "Provenance log" says.

| A library writes | Crea uses |
| --- | --- |
| `bg-background`, `bg-card`, `bg-popover` | `bg-base` |
| `text-foreground`, `text-card-foreground` | `text-label` |
| `bg-primary`, `text-primary-foreground` | `btn-primary`, one per page |
| `bg-secondary`, `variant="outline"`, `variant="ghost"` | Words in `text-label t-sub font-medium`. A box only with a `line-strong` hairline. |
| `bg-muted`, `bg-accent`, `hover:bg-accent` | `bg-quiet`. Never `bg-accent`, because Crea's `accent` is the blue for words. |
| `text-muted-foreground` | `text-label-2` |
| `text-destructive`, `bg-destructive` | `text-red` words. No red fills. |
| `border`, `border-border` | `rule-t`, `rule-b` or `rule-y` hairlines |
| `border-input` | the `line-field` underline in `DESIGN.md` "Controls" |
| `ring-ring`, `focus-visible:ring-*`, `outline-ring/50` | Delete. `app/app.css` draws the focus ring on every control. |
| `rounded-md`, `rounded-lg`, `rounded-xl` | `rounded-ctl` on controls, `rounded-group` on the few boxes |
| `shadow-xs`, `shadow-sm`, any shadow | Delete |
| `text-base`, `text-sm`, `text-xs`, `text-lg` | `t-body`, `t-sub`, `t-foot` or `t-cap`, `t-headline` |
| `font-semibold`, `font-bold` | `font-medium` |
| `h-8`, `h-9`, `h-10` on a control | `h-11` (44 px) |
| `animate-in`, `data-[state=open]:fade-in-0` and other `tw-animate-css` classes | Delete, or a CSS transition from "Motion" |
| `#5227FF` and other colours passed as props to canvas or SVG | `currentColor` with a token text colour, or delete the part |

### What will not pass, and where it could live

- WebGL and canvas backgrounds: Aurora, Silk, Threads and Particles (React Bits), Globe (Magic UI, Aceternity), Sparkles (Aceternity). They move at rest, draw nothing on the server, and the design check cannot see their colours. Some bring `ogl` or `three`, 34 KB and 186 KB compressed as whole packages by bundlephobia.
- Anything that loops: marquees, shimmer, border beams, rotating or shiny text.
- Effects driven by scrolling, such as GSAP ScrollTrigger reveals and scroll timelines.
- Text that is hidden until a script runs: SplitText, FadeContent, AnimatedContent.
- Hover tricks: magnet buttons, 3D tilt cards, dock magnification, spotlight cards. A phone has no hover.
- Lists, counters and blocks that animate in when the page loads.

These can live outside the app: a future Crea marketing page, the pitch deck, or the founder's own design explorations.

## Does it feel like ours?

The founder's reading of `STACK.md`: the libraries are welcome, but Crea must feel like Crea. A part that looks poor, or that reads as someone else's product, is out. The builder applies this list before logging a part, and the verifier applies it again. A part passes only when every answer is yes.

1. After restyling, does it use only Crea Blue tokens, the two typefaces by their roles, and weights 400 and 500? Are its SVG fills and strokes `currentColor`, with no gradient?
2. Are its corners from `DESIGN.md`'s five radii, and its lines hairlines, with no shadow?
3. Does its motion stay inside "Motion": a named purpose, the listed durations, `transform` and `opacity` only, nothing at rest or on page load, and none under reduced motion?
4. Would a visitor who knows the library's showcase fail to recognise it? No gradient text, glow, beam, spotlight, sparkle, sheen, marquee, tilt, aurora, particles or frosted glass.
5. Is it quieter than the page's one primary? It is blue only where `DESIGN.md` allows blue, and it does not sit in the same row as the primary.
6. Does the page show it complete, readable and usable with scripts off?
7. Would the page be worse without it? If not, it goes. This is the removal test.

Three worked examples:

- Passes. shadcn's Field with Input and Label, for the New event form in `m1-11`. Copied as markup with plain class strings, so it brings no package. The label sits above in `t-foot text-label-2`, the input is `h-11 t-body` with the `line-field` underline, and the error line is `t-foot text-red` with `role="alert"`. Nothing of shadcn's look is left and nothing moves.
- Fails. React Bits' ShinyText on the public page's event name. It sweeps a sheen across the words forever, so it moves at rest. The sheen is the thing a visitor would recognise, and it is a gradient the design check cannot see. No change rescues it, because the sheen is the whole part.
- Passes after a named change. React Bits' BlurText for the "Published" line a lead sees after publishing (`m1-11`, `m1-13`). As shipped it imports `motion`, about 43 KB for one line, renders the words hidden until scripts run, and blurs them, which the capstone's design rules forbid. The change keeps only the idea of words arriving: a 160 ms CSS transition on opacity and a 4 px rise, run once on the page the form redirects to, with the words present in the server HTML and only opacity under reduced motion. The log row says "BlurText, technique only. `motion` and blur dropped".

## What makes a Crea page feel finished

This section is the shared picture of a finished page. The design checks prove a page is correct. A page looks finished when it is built with real content, every state is designed, and little else is added.

### Build with awkward fixtures

Build and screenshot every page with this fixed set, never with placeholder text:
- Empty: a team with no events.
- One: one published event.
- Many: 200 events in one team (the `m1-10` speed test's number) and 50 history rows on one event (`m1-14`'s).
- A long title of 90 characters: "Winter screening of the restored 1962 print, with a talk by the archivists and a reception".
- An event with every optional field left empty.
- A member named "Zoë Núñez-Ångström", a member named "佐藤 美咲", and an event titled "عرض أفلام الشتاء" for right-to-left text.

### Design every state and write its words

The PR writes the words for each state that the page has. Use `PLAN-m1.md`'s words where it gives them.
- Empty. Say what to do next and offer the button that does it: "No events yet. Propose the first one."
- Loading. Pages arrive whole from the server, so most have none. While a form posts, its button keeps its size, names the action in progress ("Proposing"), and ignores a second press. If a page ever loads rows after it arrives, it shows still rows at the real row height. No spinners.
- Validation error. One message under each field that says what is wrong and how to fix it, with the typed values kept.
- Failure. What happened, that nothing was lost, and how to try again.
- Pending approval. "Sent to a lead".
- Just published. "Published".

### Composition

Hierarchy comes from size and grey first, hairlines second, and boxes and shadows almost never.
- Type: the eleven sizes in `DESIGN.md` "Type", with their line heights, weights and tracking. No other sizes.
- Spacing: the 4 px grid, the 20 px `gutter`, the 64 px `index` column and the 76 px `label` column.
- Corners: `rounded-ctl` (6 px) on controls. The other four radii only where `DESIGN.md` names them.
- Shadow: none. `app/app.css` defines none.
- Figures: `tnum` on every date, time and count, so digits line up.
- Controls: 44 px tall, at most one primary per page.

Still to be fixed by the first page PR that needs each one. Until `DESIGN.md` records them, use these:
- Reading measure: at most 65 characters a line (`max-w-prose`).
- Page width at 1280 px: `max-w-5xl` (1024 px) for host lists, and `max-w-2xl` (672 px) for forms, the host view and the public page.
- Row height: 56 px for a one-line row and 72 px for a two-line row, from the capstone's grid.
- Icons: words first, since M1 needs no icon. Add no icon package. A copied part that imports `lucide-react` or another icon package gets a word in place of the icon. If a page still needs an icon, the builder brings it to the founder as "Adding a package" says.
- Motion durations beyond the two tokens in `app/app.css` (see "Motion").

### Write the page brief before code

One paragraph in the PR body under `## Why`, written before any code: what the viewer must see in the first two seconds, the one focal element, and what is quiet on purpose.

### Motion

Motion has a purpose or it does not happen. The purposes are:
- Press. A control changes while it is pressed, in 100 ms (`--dur-tap`).
- Reveal. A validation message or a "Copied" note appears, in 160 ms (`--dur-state`).
- Acknowledge. The page a form redirects to confirms the action ("Published"), in 160 ms.
- Expand. The history opens to show all rows, in 320 ms. The PR that first needs it adds `--dur-move: 320ms` to `app/app.css`.

Rules:
- Arrivals use `--ease-out` and exits use `--ease-in`.
- Animate `transform` and `opacity` only.
- Nothing animates on a plain page load and nothing moves at rest. The acknowledgement plays only on the redirect after the action.
- Write it in CSS. Add no animation package without the founder's yes.
- The public event page loads no animation package.
- Under reduced motion, nothing moves.
- Keyboard-driven actions get no motion (`m1-15`).

### Signature moments and the borrowing cap

Decorative or animated parts from the showcase libraries go only in these moments. No page plays two at once, and each must pass the removal test:

| Moment | Where | What suits it |
| --- | --- | --- |
| The public page's masthead: date, title, place | `m1-12` | Type alone: the date as an `index-label` with `tnum`, the title in `t-large`, the place in `t-sub`. Nothing animates. No library part ships here. Take layout ideas from 21st.dev references. |
| The publish acknowledgement | `m1-11`, `m1-13` | React Bits BlurText or SplitText, as the technique only, rewritten in CSS as in the worked example. |
| The copy-link confirmation | `m1-21` | Animate UI's animated copy icon as the reference, rewritten as a 160 ms swap of the word "Copy" to "Copied". |
| Empty states | `m1-10` | The sentence and the button. Nothing from the libraries passes here. |
| The not-found and error pages | `m1-19` | One sentence and a way back. React Bits' FuzzyText and GlitchText are the fail case. |

Everything else is plain structure from shadcn, restyled.

### Banned tells

Never ship these: gradient text, glowing or animated borders, sparkles, aurora or particle backgrounds, frosted glass, content inside rounded shadowed cards, bento grids, marquees, 3D tilt, emoji in the interface, a centred hero on an app page, and made-up numbers.

### Writing

- A button is a verb, plus the thing when the page holds more than one kind of thing: "Approve event", not "OK". Where `PLAN-m1.md` names a label ("Propose", "Publish", "Approve"), that label wins.
- Sentence case everywhere. No exclamation marks. The rest is in `DESIGN.md` "Writing".

### Visual review

Beside the automated checks, every page PR attaches screenshots at 375 and 1280 px with the awkward fixtures. Compare them against the founder's reference pages once they exist, and until then against `DESIGN.md` and the pages already merged. The founder plans these reference pages and owns them. The verifier answers five questions in the PR:
1. Where does the eye land first?
2. Is there exactly one focal point?
3. Is anything louder than it should be?
4. Does it look like the other pages?
5. Would a stranger know what to do?

The founder reviews the screenshots and the live page, not the code.

### Leave out

Dark mode, illustrations and 3D, custom cursors, effects driven by scrolling, inspiration galleries, and further automated checks.

## Per page PR

Suggestions, not picks. The builder chooses, checks "Does it feel like ours?", and logs.

| PR | Parts to look for | Look first |
| --- | --- | --- |
| `m1-10-events-home` | Section heading with a count, event row (title, when, status), status as a dot and a word, empty state | shadcn Item, Separator and Empty. 21st.dev searches for an event list grouped by status. |
| `m1-11-propose` | Four labelled fields, one primary, field errors, the host view's status line | shadcn Field, Input, Label, Textarea, Button. A native `<input type="datetime-local">` for the time, because shadcn's Date Picker needs a calendar package and a popover. React Bits BlurText technique for "Published". |
| `m1-12-public-page` | Masthead, details as rows, "This event is not available." | shadcn Typography and Item, as recipes only. 21st.dev references for event pages. No animation package and no library code ship here. |
| `m1-13-approve` | One Approve button, the "This changed since you opened it." message | shadcn Button and Alert, restyled as a line of words with `role="status"`. |
| `m1-14-history` | A list of lines with `<time>`, and "Show all" when the list is long | A plain `<ol>`. A native `<details>` for "Show all". Cult UI's Expandable and Animate UI's Collapsible as references for the 320 ms open. |
| `m1-15-keyboard` | The list of keys, the highlighted row | shadcn Kbd. No motion on the highlight. No package, because the 5 KB limit rules out `motion`. |
| `m1-19-closing-pages` | One sentence and a way back, signed in and signed out | shadcn Empty, restyled to type and one link. |
| `m1-20-share-links` | "Add to calendar" as a link-button, the fixed preview image | shadcn Button as an `<a>`. The preview image is Crea's own mark and name in Crea's blues. No library part. |
| `m1-21-qr` | The link with a copy control, "Download QR code" | shadcn Input Group with a button. Animate UI's copy icon as the reference for "Copied". |

## Provenance log

Every PR that borrows a part logs it in its own file, `docs/ui-log/<pr-name>.md`, for example `docs/ui-log/m1-11-propose.md`. A PR writes only its own file, so page PRs that run side by side never edit the same log. To see every logged part, list the files with `ls docs/ui-log/`. The first page PR that borrows a part creates the folder.

The file holds one table with the columns below and one row per borrowed part, whether the PR took code, a technique or only a reference. Fill every column. Write "none" rather than leaving a cell empty.

- Part: the part's name, and whether Crea took its code, its technique or only a reference.
- Lives in: the Crea file that holds it.
- Source and address: the library and the exact URL of the part.
- Version or date fetched: the package version, the repository commit, or the date the page was read.
- Licence: the licence name from "Licences", and for 21st.dev the `License:` line.
- Packages it brought: exact versions, or "none".
- What was changed: classes remapped, motion dropped, imports removed.
- Why this one, and what was passed over: the reason, and the other candidates with one reason each.

In the PR body, the `## What changed` section links to the PR's log file, for example `https://github.com/ghosty5000/crea/blob/<branch>/docs/ui-log/m1-11-propose.md`.

The row below shows the format. It is an example, not a real entry, and it follows the BlurText worked example under "Does it feel like ours?".

| PR | Part | Lives in | Source and address | Version or date fetched | Licence | Packages it brought | What was changed | Why this one, and what was passed over |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `m1-11-propose` | BlurText, technique only | `app/routes/org.event.tsx`, the "Published" line | React Bits, `https://reactbits.dev/r/BlurText-TS-TW.json` | Read on 4 December 2026 | MIT + Commons Clause License Condition v1.0 | none | `motion` and blur dropped. Rewritten as a 160 ms CSS transition on opacity and a 4 px rise, run once after the redirect. The words are in the server HTML. Only opacity changes under reduced motion. | Words arriving suit an acknowledgement. SplitText was passed over because it hides the text until scripts run and brings `gsap`. |
