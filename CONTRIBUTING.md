# Contributing to studio-harness

Thank you for contributing to `studio-harness`.

## Setup

Requires **Node.js 22+** and npm:

```sh
npm ci
```

## Local Checks

Run the full verification suite before opening a pull request:

```sh
npm run verify # Run lint, unit/fuzz tests, and class-pattern scan together
npm run scan   # Class-pattern secret and path scanner across all tracked files
npm run lint   # ESLint zero-warning check (eslint . --max-warnings 0)
npm test       # Unit tests and fast-check property-based fuzz tests
npm audit      # Verify 0 known dependency vulnerabilities
```

If you add or move tracked files, also verify the repository map with Atlas:

```sh
npx --yes @dogfood-lab/atlas@1.28.0 map
npx --yes @dogfood-lab/atlas@1.28.0 check
```

## Fuzzing

Property-based fuzzing runs as part of `npm test` via `fast-check` in `tests/unit/fuzz.property.test.js`, exercising `scripts/scan.mjs` across arbitrary strings, line-ending variants, percent/base64-encoded bypasses, prototype-named keys, and pathological inputs.

## Pull Request Workflow

1. Branch from `main` (never push directly to `main`).
2. Never commit real records, receipts, keys, seeds, tokens, personal emails, or home/machine paths.
3. Ensure `npm run scan`, `npm run lint`, `npm test`, `npm audit`, and Atlas checks pass locally.
4. Open a pull request against `main` and wait for all CI and CodeQL checks to pass.
