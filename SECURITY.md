# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities privately through GitHub Security Advisories:

- **Preferred:** [Report a vulnerability on GitHub](https://github.com/mcp-tool-shop-org/studio-harness/security/advisories/new) (`https://github.com/mcp-tool-shop-org/studio-harness/security/advisories/new`)
- **Email fallback:** `rnd@mcptoolshop.com`

Please do **not** open a public GitHub issue for suspected security vulnerabilities.

## Response Timelines

| Milestone | Target SLA |
| --- | --- |
| Initial acknowledgement | Within **48 hours** |
| Triage and severity assessment | Within **7 days** |
| Fix and coordinated disclosure | Within **30 days** |

## Supported Versions

This repository is an integration harness (`private: true`, unversioned on npm) tracked on `main`.

| Version / Branch | Supported |
| --- | --- |
| `main` (HEAD) | Yes |
| Older snapshots / unmerged branches | No |

## What This Repo Holds

- Harness code, synthetic fixtures, tool pins and tests. No real records, receipts, keys, seeds or tokens.
- CI needs no secrets. `scripts/scan.mjs` runs on every tracked file and fails the build on a home or machine path,
  a personal email, an unhashed account id, a token, an XRPL seed, a JWT, a private key or a tailnet host.

## Advisories

A dependency advisory is fixed at the root, by upgrading or replacing the dependency. Audit ignores, overrides and
lowered audit levels are not used.
