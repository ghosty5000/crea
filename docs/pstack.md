# How to use pstack in Crea

pstack is a set of skills for careful engineering work with agents. It is installed in Claude Code. Every pstack command starts with `pstack:`, such as `/pstack:poteto-mode`.

This page says how the founder and every agent use it in this repository. It is a summary of the pstack author's own guide, cut to what applies to Crea and Claude Code.

## The one rule

Start every real task with `/pstack:poteto-mode`, then state two things:

- The goal: what is wrong, or what you want.
- The check for done: something that can pass or fail.

Do not list skills or steps. `poteto-mode` picks a playbook for the task, and each playbook already holds the steps and calls the other skills when they are needed.

In Claude Code the mode does not stay on by itself. It fades as a chat goes on. Start each new task with `/pstack:poteto-mode` again, or say "new task" when the subject changes.

## Verification comes first

Verification means an agent can prove its own work by driving the real app. Without it, the founder has to check every change by hand.

Crea has two verification skills:

- `verify-crea` drives the app. Its file is `.cursor/skills/verify-crea/SKILL.md`. In the main folder, `/verify-crea` also loads it, but a fresh checkout does not have that shortcut, so name the skill instead. `verify.ts` drives the new app, and `verify.mjs` drives the old server until `m1-16` deletes it. Each feature has one file in `features/`, which says what a person sees and how to prove it.
- `verify-publish-rule` proves the publish rule in `STACK.md` (hard limit 6) by checking every reachable state of the old server in `src/server.js`. It does not cover the new app yet. Its file, `.cursor/skills/verify-publish-rule/SKILL.md`, says when the check must move to the new code. Read it before any change to filing, approving, publishing or public pages.

Both skills drift as the code changes, so keep them current:

- A PR that changes what a person sees or does updates `verify-crea`'s helper and feature file in the same PR. The commit hook in `.githooks/pre-commit` checks this once `git config core.hooksPath .githooks` has turned it on.
- Run `/pstack:maintain-verification-skill` after each wave of PRs merges.
- Run `/pstack:maintain-formal-verification-skill` after any merge that touches code `verify-publish-rule` covers. Its "Coverage record" lists that code.

## Understand before you change

Agents often fail for two reasons: they misread the goal, or they lack context about the code. These skills fix both.

- For a noisy report, ask the agent to restate the problem in its own words and in plain English before it does anything. A misreading shows up before any code exists.
- `/pstack:how` explains how code works now.
- `/pstack:why` explains why code is shaped this way, from git history and past PRs.
- `/pstack:teach` runs one or both and explains the result plainly. Use it when you want the agent to make its case.
- `/pstack:recall` pulls back context from earlier chats on the same topic.

Do not give the agent your theory of the cause up front. A stated guess narrows its search.

## Plan with code, not with long documents

- Never take the first design. Ask for two or three prototypes and pick from the evidence, with screenshots for anything visual.
- Let prototypes answer open questions. Reviewing an abstract plan makes agents invent risks that never happen.
- Before code that other code will call, use `/pstack:architect`. It drafts competing designs, judges them, and throws a design away if building it proves it wrong.
- Ask for a plan only after the design is settled. The multi-phase plan playbook breaks work into small PRs that each end in a check.
- A plan is temporary. When it is done, move it to `docs/plans/finished/`.

## Prompts to copy

Replace the part in angle brackets.

Build a feature:

```
/pstack:poteto-mode build <what a person should be able to do>. Use the verify-crea skill to prove it works and show me the real output.
```

Fix a bug:

```
/pstack:poteto-mode reproduce <the bug> with the verify-crea skill first. If it reproduces on main, fix it and show me the before and after.
```

Investigate something unclear:

```
/pstack:poteto-mode investigate <the symptom>. Give me what we know, what data you used, and your best hypotheses. Do not change any code yet.
```

Restate a report before acting:

```
/pstack:poteto-mode read <the report>. Restate in your own words and in plain English what you think the underlying issue is.
```

Compare options:

```
/pstack:poteto-mode prototype a few options for <the feature>. Show me each one so I can choose.
```

Design something other code depends on:

```
/pstack:poteto-mode we need <the capability>. /pstack:architect it first and answer open questions with prototypes. Let me review before you build.
```

Turn a settled design into PRs:

```
/pstack:poteto-mode turn this design into a plan of small PRs. Each PR ends in a check that can pass or fail.
```

Understand a choice:

```
/pstack:teach me why you built it this way and not <other way>. What were the tradeoffs?
```

Look after an open PR:

```
/pstack:poteto-mode babysit PR <number>.
```

Continue once the chat already holds the task: `do it`, `continue`, or `keep going until done`.

## Workflow for each PR

Give each PR its own session and its own worktree. A fresh session holds only that PR, so earlier work cannot confuse it, and parallel PRs cannot overwrite each other. The plan already says what each PR does, so a session needs no history from other chats.

There are two ways to run this. A coordinator session can run a wave and start one worker for each PR, which is how M1 is being built. Or the founder can open one session for each PR. Either way, every PR goes through the same steps.

1. **Start.** Open a new session in a fresh worktree off the latest `main`, at `../crea-worktrees/<branch>`, with the branch named as `PLAN-m1.md` names the PR. Send this prompt:

   ```
   /pstack:poteto-mode build <PR name> from PLAN-m1.md. First restate in plain English what this PR changes for a person. Then build it and prove it with the checks its section names, driving the real app with the verify-crea skill for anything a person sees or does.
   ```

2. **Understand.** The agent reads the PR's section in `PLAN-m1.md`, its row in "Dependency graph", `STACK.md` and `AGENTS.md`. It runs `/pstack:how` and `/pstack:why` on code it has not read. It restates the PR before writing code. The founder reads the restatement and corrects it if it is wrong.
3. **Design.** When the PR adds code that other code will call, such as the store or sign-in, the agent runs `/pstack:architect` first.
4. **Build.** The agent edits only inside the folders and files in the PR's row, plus what the plan opens to every PR: `PLAN-m1.md` (its own boxes and row, and for a sitting's follow-up PR the "Operator review" boxes of that sitting's page PRs), `AGENTS.md` (its own row of the folder map) and the `verify-crea` skill folder.
5. **Verify.** The PR is verified when every box in its section of `PLAN-m1.md` is checked. One box is left for later on the page PRs 10, 11, 12, 13, 14 and 19: "Operator review", which the follow-up PR of that page's sitting ticks ("Review-gated PRs" in the plan). "Checks that every PR runs" in the plan says what each box means. For a change a person can see, the agent also drives the feature with `verify-crea` and updates the feature file. For a change to filing, approving, publishing or public pages, it also runs `verify-publish-rule`.
6. **Open the PR.** The agent opens it ready for review, with the title `type(scope): subject` and the real proof in the body.
7. **Review.** Codex reviews it against "Code Review Rules" in `AGENTS.md`, and CodeRabbit does too. Its trial ends on 17 December 2026, and it stays required until the founder-approved change to `AGENTS.md` and `STACK.md` lands and the founder swaps the required check on `main`. The agent fixes or answers every comment, with Auto-fix on. The GitHub checks and the Cloudflare preview must be green. If CodeRabbit skips the review, for example with "no reviewable changes", the agent asks it for one with a PR comment, `@coderabbitai review`, and waits for it.
8. **Founder review.** The plan's "Review-gated PRs" lists the PRs that change a page. PRs 10, 11, 12, 13, 14 and 19 merge on the founder's yes from the screenshots and recording on the PR, and he tries them by hand later, in the sitting for their step. For the extras 15, 20 and 21, the founder opens the preview address and says whether the page is right before the merge. The others merge once every box is checked and the founder says yes.
9. **Merge and clean up.** The PR is squash-merged. Then its branch, its worktree and its Cloudflare preview are deleted.

The fold-in PR is the one PR with no row and no section in the plan ("How this plan changes from now on" in `PLAN-m1.md`). It edits only `PLAN-m1.md`, rewriting the sentences its `docs/plan-fixes.md` lines name, and `docs/plan-fixes.md`, removing the lines it folded in. It starts in a fresh worktree off the latest `main` on a branch named `plan-fixes-<date>`, with the prompt "/pstack:poteto-mode fold the lines of docs/plan-fixes.md into PLAN-m1.md" in place of the one in step 1. It skips steps 2 to 5. It is verified when each folded line matches its change in the plan and `npm test` passes, and it is reviewed and merged like any other PR, except that its reviewer reads the `docs/plan-fixes.md` lines it removes in place of a plan section and a "Dependency graph" row, and judges each rewritten sentence against the line that named it.
10. **After each wave.** Run `/pstack:maintain-verification-skill`. Run `/pstack:maintain-formal-verification-skill` when the wave touched code that `verify-publish-rule` covers.

The founder's part is short: send the start prompt, read the restatement, review the page for review-gated PRs, and say when to merge.

## Which skill for which job

| You want to | Use |
|---|---|
| Do any real task with care | `/pstack:poteto-mode` |
| Check the agent understood the goal | `/pstack:in-your-own-words` |
| Know how code works now | `/pstack:how` |
| Know why code is shaped this way | `/pstack:why` |
| Have a change explained plainly | `/pstack:teach` |
| Pick up earlier work | `/pstack:recall` |
| Catch up on this chat | `/pstack:ketchup` |
| Settle types and module shape first | `/pstack:architect` |
| Get several attempts and merge the best | `/pstack:arena` |
| Have several models try to break a diff | `/pstack:interrogate` |
| Know what a small diff could break elsewhere | `/pstack:blast-radius` |
| Fix a bug test-first | `/pstack:tdd` |
| Write docs, PR text or commit messages well | `/pstack:technical-writing` |
| Remove AI tells from writing | `/pstack:unslop` |
| Keep the verification skills current | `/pstack:maintain-verification-skill`, `/pstack:maintain-formal-verification-skill` |
| Stop agents repeating a mistake here | `/pstack:correct` |
| Get help with pstack itself | `/pstack:poteto-help` |

Inside `poteto-mode`, these phrases pick a playbook directly: "babysit this pr", "land the stack", "take over this branch", "pause safely".

## What does not apply to Crea

The pstack author works in Cursor. These parts of the author's guide do not apply here:

- Cloud agents. Crea runs parallel work in git worktrees instead, one folder per branch in `../crea-worktrees/`, beside this repository and never inside it.
- Cursor Automations, Grok Bot routines, Dr Eggbot and Custom Modes. Claude Code has none of them.
- Bugbot. Codex reviews every Crea PR instead, with CodeRabbit beside it. Its trial ends on 17 December 2026, and it stays required until the founder-approved change to `AGENTS.md` and `STACK.md` lands and the founder swaps the required check on `main`. Judge each of its comments on its merits.

## Rules for agents

- When the founder says "use pstack", work under `/pstack:poteto-mode` and follow the playbook that fits the task.
- If the Skill tool refuses a pstack skill, read its `SKILL.md` from the installed plugin folder, `~/.claude/plugins/cache/cursor-plugins/pstack/<version>/skills/<name>/`, and follow it.
- Read `~/.claude/plugins/cache/cursor-plugins/pstack/<version>/docs/harness/claude-code.md` once per session. It maps pstack's Cursor names to Claude Code.
- The founder's model choices for each role are in the founder's pstack model rule, which Claude Code loads in every session. Do not pick models outside it.
- Prove a change that alters what a person sees or does on the real app with `verify-crea`. A passing build is not proof. Other changes need the checks that apply to them, such as unit tests for pure code.
- Explain choices to the founder in plain language. The founder decides product, cost and risk. Agents decide implementation details.
- `STACK.md` still rules. pstack does not add any tool or package to Crea.
