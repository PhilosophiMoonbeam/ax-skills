---
name: beads
description: Use in repositories that use bd or Beads for durable project tracking, shared memory, dependency planning, or multi-agent coordination. Trigger when finding ready work, resuming or claiming issues, planning concurrent work, inspecting blockers, recording follow-ups, closing tasks, recovering project context, or choosing between local and persistent planning.
---

# Beads

Use Beads as the authoritative source of shared project work, dependencies, handoffs, and durable facts.

Use agent-local planning tools only for the current turn's execution checklist. Record work that must survive compaction, session reset, or handoff in Beads. Do not use Markdown TODOs, scratch files, or `MEMORY.md` as competing project state.

## Bootstrap

Prefer the `bd` CLI when shell access is available. Prefer `--json` for programmatic parsing. Use `bd update` flags, not interactive `bd edit`.

- Start with `bd prime` unless a hook has already supplied current context. Repeat when context is missing or stale.
- If `bd prime` prints nothing, check `bd where`.
- Confirm the intended workspace before writing. Stop if it is uncertain.
- Make only authorized changes that reflect actual project state.

## Resume or Select Work

- **Resume:** Use the requested issue ID. Otherwise, locate it with `bd list --status=in_progress` and `bd list --status=open`. Do not substitute a sibling issue when the requested work is unclear.
- **Select:** Use `bd ready` within the authorized scope. For an epic, use `bd ready --parent "$epic"`. Skip container epics when selecting implementation work.
- **Inspect:** Before editing, read `bd show "$id"` for scope, ownership, prerequisites, acceptance criteria, and handoff notes.
- **Claim:** Run `bd update "$id" --claim` before implementation. If the claim fails or another actor owns the issue, do not edit or override ownership.
- **Diagnose:** An empty ready list does not establish completion. Check `bd blocked`, `bd list --status=in_progress`, and outstanding scope.

Readiness is not ownership or permission to dispatch.

## Plan New Work

Use one issue for an isolated change. Check for existing work before creating duplicates.

```bash
bd create "Validate export rows" --description="Reject invalid rows; verify with the export tests." --type=task --priority=2
```

### Mandala: Multi-Workstream Changes

Plan a root epic, independent leaf tasks, shared prerequisites, and a final integration task. Add sub-epics only for independently managed workstreams.

1. Define the root deliverable and acceptance criteria.
2. Identify shared contracts, interfaces, fixtures, and common write targets.
3. Create related issues with `--parent="$epic"`. Split work where tasks can proceed and be verified independently.
4. Give each leaf an objective, owned paths, required inputs, expected outputs, acceptance criteria, and verification command.
5. Encode actual prerequisites. Gate consumers on shared contracts and integration on required outputs.
6. Check `bd dep cycles` and inspect scoped readiness before dispatch. Resolve cycles, missing prerequisites, and conflicting write scopes.

Parent links organize work. Blocking edges control execution order.

```bash
bd dep add "$blocked" "$blocker"
```

The first issue waits for the second. Link individual leaves unless an entire workstream must wait. Do not serialize independent work for convenience.

### Fan-Out / Fan-In Recipe

For two independent consumers of a shared contract:

```bash
bd dep add "$api" "$contract"
bd dep add "$client" "$contract"
bd dep add "$integration" "$api"
bd dep add "$integration" "$client"
bd dep cycles
bd ready --parent "$epic"
```

Complete the contract, release independent consumers, then integrate their verified outputs. Add other prerequisites only where required.

## Execute Concurrent Work

- **Coordinator:** Complete the dependency plan before dispatch. Allocate authorized ready leaves by ID, within available capacity. Retain integration ownership. Delegate verification and closure explicitly.
- **Workers:** Use distinct, stable actor identities. Inspect and atomically claim each assigned issue before implementation.

```bash
bd --actor "$worker" update "$id" --claim
```

A repeated claim by the same actor can succeed. Do not share actor identities between concurrent workers.

- **Coordination:** Use shared, current coordination state. Do not rely on atomic claims across unsynchronized replicas. Use coordinator-controlled allocation when necessary.
- **Isolation:** Run leaves concurrently only when their write scopes are disjoint. Assign shared files to one owner, isolate changes, or serialize conflicting work.
- **Dynamic waves:** Refresh scoped readiness after relevant completions. Release newly ready leaves without waiting for unrelated workers. Prefer work that unlocks dependent tasks.
- **Blockers:** Record real prerequisites. Pause affected work, continue independent branches, and revise the DAG when assumptions change.
- **Recovery:** Inspect ownership and progress before reassigning interrupted work. Do not override another worker's claim without authorization.
- **Integration:** Confirm required outputs are available together. Resolve conflicts and run combined acceptance checks before closing integration.

## Record Progress and Discoveries

Keep issue state current. Leave unfinished work unclosed and record enough context for another agent to resume.

```bash
bd update "$id" --append-notes "Progress; remaining work; blockers; last check and result; next action."
```

File discovered work separately. Add a blocking edge only for a real prerequisite. For optional follow-up provenance:

```bash
bd dep add "$followup" "$source" --type=discovered-from
```

Use `bd remember "Durable project fact"` for reusable facts, not task progress. Recover facts with `bd prime`, or inspect `bd memories` and read a specific entry with `bd recall "$key"`.

## Verify and Close

- Close only completed, authorized work after required checks pass. Record the outcome and verification evidence.
- If verification fails or cannot run, record the limitation and leave the issue unclosed.
- If you lack closure authority, report evidence to the coordinator.
- Close containers only after required children and integration checks are complete.

```bash
bd close "$id" --reason="Implemented row validation; export tests passed."
```

Before handoff, ensure Beads reflects completed work, active ownership, unresolved blockers, discovered follow-ups, and the next actionable step.