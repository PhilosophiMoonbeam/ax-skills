---
title: Disambiguate Bun’s checker from package quality gates
author: PhilosophiMoonbeam
date: 2027-01-02
branch: main
id: l-bf4c4c4a
scope: repo
status: active
src: agent
touches:
  - scripts/package.json
  - skills/ax-skills/examples/package.json
  - ".omp/lsp.json"
---

## Decided
Use Bun’s checker for standalone typecheck and guard browser output with build --check. Keep native tsc in the quality gate because OMP uses the installed compiler for LSP, not Bun’s checker.
## Tried and ruled out
Bun lint --type-aware reports different findings on intentional async fixtures, Bun fmt changes TS and HTML, and neither consumes the shared Biome policy for HTML lint and safe assists. Switching tools without a policy review changes what passes.
## Watch out
The check script shadows bun check. Use bun --no-env-file check --no-script; Bun 1.5.0 rejects --no-env-file after the check subcommand. The default OMP JavaScript debugger targets V8, not Bun’s WebKit inspector.
