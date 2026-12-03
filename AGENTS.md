# Instructions for agents

Read `STACK.md` before writing or changing any code. It lists the only tools, services and packages allowed in Crea. Nothing outside it goes in without the founder's yes.

The product plan is `docs/designs/crea-team-hosting-platform.md`. The founder is not a coder: explain choices in plain language and decide implementation details yourself.

To prove a page works, use the verification skill in `.cursor/skills/verify-crea/` (start with its `SKILL.md`). A PR that changes what a person sees or does updates that skill's helper and feature file in the same PR. The commit hook in `.githooks/pre-commit` checks this; turn it on once per clone with `git config core.hooksPath .githooks`. `/pstack:maintain-verification-skill` is the periodic full check.
