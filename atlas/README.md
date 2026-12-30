# studio-harness: how it works

Mapped at 2026-12-30 from commit e306865 by Atlas 1.28.0.

## What this is

Integration harness for Attestia, Cognate, RepoMesh and interlock, tested together at pinned commits. (written by a person)

5 parts, mostly JavaScript (7 files). Work enters through 2 doors; the busiest is CI, which reaches 3 parts.

## What changed since 2026-12-08 (011d1ad)

- CI now also runs scripts/fetch-pins.mjs, tests/cross/ and tests/unit/pins.test.mjs.
- .pins is now written by scripts/fetch-pins.mjs.
- pins.json is now also read by scripts/fetch-pins.mjs and tests/unit/pins.test.mjs.
- 3 files added and 5 changed content, across 4 parts.

## What comes in

1. **CI.** On a pull request to main; on a push to main touching 11 paths; or by hand. Runs scripts/fetch-pins.mjs, scripts/scan.mjs, tests/cross/ and 3 more; checks eslint.config.mjs, scripts/ and tests/.
2. **OpenSSF Scorecard.** On a `branch_protection_rule` event; on a schedule (`41 9 * * 6`), Saturday at 09:41 UTC; or by hand. Runs no file this map can see.

## What happens through CI

1. The workflow runs scripts/fetch-pins.mjs and scripts/scan.mjs in scripts and 4 files in tests; it checks eslint.config.mjs in the repository root, scripts/ in scripts and tests/ in tests.
2. It writes to .pins/, which is not tracked.
3. It runs git.

## Who reads the results

CI writes only to .pins/, which is not tracked.

## The other doors

**OpenSSF Scorecard** runs no file this map can see and uploads a SARIF report to code scanning.

## What breaks what

- **scripts** is imported only from tests, by 1 part (tests), and sits on the path of 1 door.

## What tends to change together

No two source files changed together often enough to name.

Window: 180 days; a pair counts from 3 shared commits, since the window holds fewer than 30 qualifying commits.

## What no test touches

Every code part is imported by at least one test.

## Written but never read

No place this map can see is written, so none goes unread.

## Helpers that look duplicated

No two parts export a helper that looks alike.

## Generated, never hand-edited

Nothing in this repository writes to a tracked place this map can see.

## Hand-authored

People write .github/, docs/ and the repository root. Nothing in this repository writes to them.

## Where to start

.github/workflows/ci.yml → scripts/fetch-pins.mjs

Read those in order to follow one pull request end to end.

## What this map cannot see

- 1 import could not be resolved: `tests/cross/run.test.mjs` imports a path built at run time.
- 4 reads use paths built at run time and are not named here.
- 1 write goes to places this repository does not track, so it is not listed as generated.
- 2 commands are built at run time and not followed.
- Statistics confidence is low: fewer than 30 qualifying commits in the window, and fewer than 25 source files reach 10 revisions.

Regenerate with `npx --yes @dogfood-lab/atlas map`.
