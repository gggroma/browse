---
name: integrate-original-repo-dev-changes
description: "Merge official Browse upstream/dev into the currently checked-out branch, prioritize custom fork features on conflicts, verify, build, reload, and report."
disable-model-invocation: true
---

# Integrate Original Repo Dev Changes

Merge official Browse (`upstream/dev`) into the currently checked-out branch of this fork while preserving and prioritizing all custom fork capabilities.

## 1. Verify upstream & branch state

1. Confirm the `upstream` remote points to `https://github.com/anomalyco/browse.git` and confirm via `git ls-remote --symref upstream HEAD` that `refs/heads/dev` (`upstream/dev`) is the primary development/release branch.
2. Fetch `upstream` (`git fetch upstream --prune`) and record:
   - current checked-out branch and `HEAD` SHA,
   - fetched `upstream/dev` SHA and incoming commit count (`git rev-list --count HEAD..upstream/dev`).
3. Keep the merge target as the **currently checked-out branch** (never switch base to `dev`, `main`, or `upstream`). If `HEAD` is `stage`, create a new task branch from `origin/stage` first. Never push unless explicitly asked.
4. If `upstream/dev` is already an ancestor of `HEAD`, report that no merge is needed and run verification only if requested.

## 2. Merge with custom fork priority

1. Start the merge without committing:
   `git merge --no-commit --no-ff <upstream-dev-sha>`
2. Resolve every conflict semantically with **strict priority for custom fork functionality**, while integrating upstream bug fixes and non-conflicting new features:
   - **TypeScript MCP/relay & group controls:** `session_group`, `session_new_grouped`, `forceSession`, Opera grouping diagnostics, `Browse-Agents` unpacked extension identity, manifest key, and `dist/` build flow (`scripts/build-local.ts`).
   - **Autonomous auth & secret redaction:** `cli/src/auth/automation.ts`, `auth` sandbox global, always-on `sessionRedactor` (`registerSecret`) in `cli/src/execute.ts` and `cli/src/network-capture.ts`, and autonomous login guidance in `cli/src/agent-guide.ts`, `cli/src/mcp.ts`, `cli/src/mcp/execute.ts`.
   - **Payment prohibition (`payment_blocked`):** `cli/src/payment/*` and guards in `cli/src/cdp/guardrails.ts`, `cli/src/relay/cdp-dispatch.ts`, `cli/src/execute/webmcp.ts`, `cli/src/auth/authenticated-origin.ts`, `cli/src/execute.ts`.
3. Inspect auto-merged files touched on both sides (`README.md`, `cli/src/cdp/guardrails.ts`, `cli/src/relay.ts`, `cli/src/mcp/execute.ts`, `src/background/agent-relay/commands.ts`, `src/background/agent-relay/handshake.ts`) to confirm no fork behavior was silently dropped.
4. When runtime code changes, bump the local version and build ID in `scripts/build-local.ts` and `public/manifest.json`.

## 3. Verify, build, reload, and commit

1. Run static and focused checks:
   - `bun run typecheck` and `cd cli && bun run typecheck`
   - `bun test ./test/isolated.test.ts`
   - Focused CLI tests covering auth, payment guard, CDP guardrails, network redaction, handoff, WebMCP, domain policy, build identities, MCP output schema, and execute guards.
   - `bun scripts/build-local.ts`
2. When the local relay is idle (`activeTargets: 0`), restart the relay if relay/CLI code changed and reload connected Chrome/Opera via `./scripts/reload-local.ps1 <browser-id>`, verifying the running build ID matches `dist/build.json`.
3. Run `review-and-fix` (scope `thread`), ensure `git ls-files -u` is empty and `git diff --cached --check` is clean, and create one local merge commit (no AI attribution).
4. Report: `upstream/dev` SHA, incoming commit count and highlights, resolved conflicts and preserved custom features, check/build/reload results, and final merge commit hash.
