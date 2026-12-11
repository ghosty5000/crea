# Plan fixes

Mistakes in `PLAN-m1.md` that did not stop a PR, one line each. The fold-in PR rewrites the sentences they name and removes them ("How this plan changes from now on").

- m1-07, "Change", `approveEvent`: "It refuses a revision that is not `proposed`" contradicts m1-06's "A second approve returns the same result", which m1-07 must keep. Built as: approving the revision the event already shows (accepted, and the event's `published_revision`) returns the same answer and writes nothing; every other revision that is not `proposed` is refused. Rewrite the sentence to say so.
- m1-07, "Change": the plan never says where `who_may_propose` ("leads" means members may not file) is enforced. `fileEvent` does not check it yet. `m1-11-propose` should, in `rules.file` and the store, with a test.
- m1-07: `.cursor/skills/verify-publish-rule/SKILL.md` says the publish-rule check moves to the new code when the store first calls `rules.ts`, which is this PR, but the skill folder and `test/publish-rule.test.ts` are protected and not in m1-07's row. Built as: a new `test/publish-rule-store.test.ts` keeps the skill's three checks on the store. The skill's text and coverage record still describe only the old server; a follow-up PR with the founder's label updates them.
