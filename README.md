# studio-harness

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/mcp-tool-shop-org/studio-harness/badge)](https://scorecard.dev/viewer/?uri=github.com/mcp-tool-shop-org/studio-harness)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17769/badge)](https://www.bestpractices.dev/projects/17769)

The integration harness for the trio, [Attestia](https://github.com/mcp-tool-shop-org/attestia), [Cognate](https://github.com/mcp-tool-shop-org/cognate) and [RepoMesh](https://github.com/mcp-tool-shop-org/repomesh), plus [interlock](https://github.com/mcp-tool-shop-org/interlock).
It holds no tool code and no real records. Each tool keeps its own repo, releases and Trusted Publishing. This repo
pins each one to an exact commit and tests them together.

## What's here

- `pins.json`: the commit each tool is tested at. A pin never floats. It moves by pull request.
- `scripts/scan.mjs`: a class-pattern scanner run on every tracked file in CI. It flags home and machine paths,
  personal emails, unhashed account ids, tokens, XRPL seeds, JWTs, private keys and tailnet hosts, and reports
  file:line:class only.
- `tests/cross/` runs a synthetic Interlock receipt through Cognate's run bridge, RepoMesh's
  canonicalizer and event schema, and Attestia's in-memory event store. The test checks both
  event signatures and the stored chain. It makes no ledger posts and requires no GPU.

## Rules

- No keys, seeds or tokens in any file. Signing keys come from the environment. The XRPL testnet seed lives only in
  RepoMesh's own Actions secret.
- Real event stores and receipts stay outside the repo. Only synthetic fixtures are committed.
- XRPL testnet only.

## Develop

```sh
npm ci
npm run verify   # runs npm run lint, npm test, and npm run scan
npm audit
node scripts/fetch-pins.mjs
npm run cross
npx --yes @dogfood-lab/atlas@1.28.0 check
```

Use Node 22+, pnpm 10 and uv with Python 3.13. The fetch step builds only the required
workspaces and installs Interlock from its frozen lock. Each checkout is cached under
`.pins/<tool>/<sha>`. The replay runs offline. Missing pins or changed tracked sources fail CI.

To test a candidate, set `OVERRIDE` to `tool=<40-character lowercase commit SHA>` for both
commands, or provide the same value as the CI workflow's `override` input. Use a reviewed
commit from the named public repository. The checked-in baseline stays unchanged.

## License

MIT, © mcp-tool-shop.
