# Needs Attention Inbox & Workbench — Review Findings & Fix Checklist

> **Status (2026-12-08):** Findings 1–6 and 8–10 are fixed, with tests. Finding 7 (threading
> `AbortSignal` into HTTP requests) is deferred as low priority now that 6 is fixed. Note for
> the team: finding 5 changes the "Awaiting My Review" list too (now the Workbench PRs tab); PRs you have
> already approved or marked needs-work no longer appear there.

**Date:** 2026-12-08
**Branch:** `claude/single-pane-glass-features-e8b04d`
**Scope:** Workspace-trust fix (`ff0c746`), Needs Attention inbox (`3d24081`), Workbench editor tab (committed alongside this doc)
**Reviewer:** Opus review subagent (medium effort). Findings 1, 4 and 6 were re-verified against the code; the rest are confirmed by reading but not yet reproduced.

Work through this checklist in a fresh session. After fixing, run:

```bash
npm run check        # build + oxlint (0 warnings) + tsc + svelte-check + node:test
npm run test:e2e     # Playwright webview tests (writes test/e2e/screenshots/*.png)
npm run test:vscode  # real VS Code Extension Host integration suite
```

Add a unit test for every fix in `packages/atlassian-core/test/inbox.test.ts` where the logic is pure, or a Playwright assertion in `test/e2e/single-pane.e2e.test.ts` for webview behaviour.

**Recommended order:** 4 → 1 → 6 → 2 → 3 → 8 → 9 → 5 → 10 → 7. Findings 1–4, 6, 8 and 9 are small and self-contained. Finding 5 changes the "Awaiting My Review" list too (now the Workbench PRs tab), so mention it to the team.

---

## Bugs

- [x] **1. One failing service blocks baselining and pruning, and slows polling for all sources**
  - **Location:** `extensions/single-pane/src/inbox/inboxStore.ts:219-230` (`fetchAll`)
  - **Root cause:** First-run baselining (`state.baselined`) and `pruneTriageState` only run when `errors.length === 0`, and any error bumps `consecutiveFailures`.
  - **Scenario:** Bamboo is misconfigured or down for days while Jira and Bitbucket work. On a first install every item stays unread, so the badge counts everything. Seen, done and snoozed entries are never pruned, so `globalState` grows. Healthy Jira and Bitbucket data refreshes only every 10 minutes because backoff doubles on each partial failure.
  - **Fix:**
    - Track success per source.
    - Baseline the items derived from sources that succeeded.
    - Prune only ids whose source succeeded this poll. Ids carry a `pr:`, `issue:` or `build:` prefix, so you can map each id to its source.
    - Increment `consecutiveFailures` only when *all* sources fail. Reset it when any source succeeds.
  - **Test:** Unit-test a pure helper for "prune only for these sources", or the store with stub providers where Bamboo rejects.

- [x] **2. PR-to-build matching produces false "Blocked" results and false "new" items**
  - **Location:** `packages/atlassian-core/src/inbox/deriveInbox.ts:68-110` (`latestBuildPerBranch`, `findBuildForPr`, `prVersion`)
  - **Root cause:**
    - Builds are keyed by branch name only, across all plans and repos.
    - The Jira-key fallback widens this further.
    - The build is part of the PR's `version` string.
  - **Scenarios:**
    - Cross-repo work on one Jira key, e.g. `feature/SIM-142-qos` in both the C++ and C# repos: the C# PR picks up the C++ plan's failed build and lands in "Blocked".
    - With no pinned plans, builds come from the newest 50 server-wide. On a busy server a PR's build drops out of that window, so its `version` changes. The PR is then marked unread, and done or snoozed items come back. `pruneTriageState` can also drop their state.
  - **Fix:**
    - Only use the Jira-key fallback when exactly one candidate branch/plan matches. If several do, treat the build as unknown.
    - When an exact branch name matches builds from more than one `masterPlanKey`, take Failed only if all of them failed. Otherwise treat it as unknown. A plan→repo mapping is a later improvement.
    - Leave the build out of `prVersion`, and add a separate `build:${resultKey}:${state}` only while the PR is in "blocked" because of that build. A build disappearing from the window must not change the version.
  - **Test:** Cases for an ambiguous key match, the same branch name in two plans, and a build present in one poll and absent in the next with an unchanged version.

- [x] **3. Enter on a focused Workbench button opens the selected row instead**
  - **Location:** `extensions/single-pane/src/webview/InboxTable.svelte:84-136` (`onKeydown` on `window`)
  - **Root cause:** Only INPUT, TEXTAREA and SELECT count as fields. Enter on a focused button runs `preventDefault()`, which cancels the button's click, then calls `open(selected)`.
  - **Scenario:** Tab to "Mark all read", "Refresh", a filter chip, or a row's ✓/⏱/↗ button and press Enter. The selected item opens and the button does nothing.
  - **Fix:** In `onKeydown`, return early when `target.closest("button, a, [contenteditable], input, textarea, select")` matches. Row elements are `div[role=row]`, so row shortcuts still work.
  - **Test:** Playwright: focus the Refresh button, press Enter, and expect `inboxRefresh` but no `inboxOpen`.

- [x] **4. `InboxStore.dispose()` can restart the poll timer**
  - **Location:** `extensions/single-pane/src/inbox/inboxStore.ts:167-183` (`load` → `finally`), `233-259` (`schedule`, `dispose`)
  - **Root cause:** `dispose()` aborts the in-flight load but doesn't bump `generation`. The load's `finally` still sees `gen === this.generation` and calls `schedule()`, which creates a new `setTimeout` after disposal.
  - **Scenario:** The extension deactivates or reloads mid-poll. A stray timer keeps polling the disposed provider bundle and firing a disposed `EventEmitter`.
  - **Fix:** Add `private disposed = false`. In `dispose()`, set it and do `this.generation++`. Return early from `load()`, `schedule()` and the `onDidChangeWindowState` / config listeners when `disposed`.

## Performance

- [x] **6. `refreshAll` fetches everything twice after every action** *(verified)*
  - **Location:** `extensions/single-pane/src/extension.ts:99-106`; `packages/atlassian-core/src/cache/ttlCache.ts:121-125` (`clear()` also clears `inflight` and bumps `generation`)
  - **Root cause:** `inboxStore.refresh()` invalidates all three caches and starts fetches. Then `jiraTree.refresh()`, `bitbucketTree.refresh()` and `bambooTree.refresh()` each call `invalidateCache()` again. That deletes the inbox's in-flight entries, so the trees re-issue the same requests and the inbox's results are never cached.
  - **Scenario:** Every approve, comment, trigger, stop, create or branch action calls `refreshAll`, so every request goes out twice.
  - **Fix:** In `refreshAll`, invalidate each provider once. Then reload the trees and the inbox *without* invalidating again: add an `InboxStore.reload()` that restarts without invalidating, and have the tree `refresh()` methods accept `{ invalidate?: boolean }`, or fire their change events directly.

- [ ] **7. Restarting a load doesn't cancel its HTTP requests**
  - **Location:** `extensions/single-pane/src/inbox/inboxStore.ts:167-171`; provider loaders in `packages/atlassian-core/src/providers/*.ts`
  - **Root cause:** The `AbortSignal` only rejects `TtlCache`'s wrapper promise. The underlying `http.requestJson` calls don't receive it, so they keep running after a restart.
  - **Fix:** Lower priority. It existed before this branch and matters much less once 6 is fixed. Thread the signal into `requestJson` only for uncached or forced loads, or leave it as is and note it.

## Minor

- [x] **5. Approved PRs stay in "Needs Your Review" when `teamHub.bitbucket.username` is unset**
  - **Location:** `extensions/single-pane/src/inbox/inboxStore.ts:162-165` (`me()`); `deriveInbox.ts:137-139`; `packages/atlassian-core/src/providers/bitbucketServer.ts:164`
  - **Root cause:** PAT auth doesn't require a username, so `me` is undefined and your own review status can't be found.
  - **Fix:** Add `&participantStatus=UNAPPROVED` to the reviewer dashboard query (Bitbucket DC supports it). This also changes the "Awaiting My Review" list (Workbench PRs tab), which is arguably correct. Update `MockBitbucketProvider.listPullRequestsToReview` to match.
  - **Alternative:** Resolve the current user once from the server.

- [x] **8. Selection jumps to the top after marking a row done**
  - **Location:** `extensions/single-pane/src/webview/InboxTable.svelte:50-55` (the `$effect` that keeps the selection valid)
  - **Fix:** Remember the last selected index. When the selected row disappears, select `flatRows[Math.min(lastIndex, flatRows.length - 1)]`.

- [x] **9. A malformed `browseUrl` throws inside the Workbench message handler**
  - **Location:** `extensions/single-pane/src/views/workbenchPanel.ts:113`
  - **Fix:** Wrap `vscode.Uri.parse(msg.url, true)` in try/catch. The same pattern exists in `detailPanel.ts` `openExternal`; fix both.

- [x] **10. An expired snooze doesn't reappear until the next poll**
  - **Location:** `extensions/single-pane/src/inbox/inboxStore.ts:233-246`
  - **Scenario:** With polling off (`pollIntervalSeconds = 0`) or the window unfocused, snoozed items never come back on their own.
  - **Fix:** After each change, set a one-shot timer for the earliest `snoozed[*].until` that only fires `onDidChange`, since `applyTriage` re-evaluates expiry on the next snapshot.

---

## Design follow-ups (not bugs; backlog)

- **Your own actions mark items unread.** Transitioning or commenting changes `issue.updated` and the PR's `updatedDate`/`commentCount`. After a successful action from the Workbench detail pane, mark that item seen at its new version, or compare changelog and comment authors against the current user.
- **Version stability:** `bitbucketServer.ts:112` falls back to `updatedDate ?? Date.now()`. If a server ever omits the field, the version changes every poll. Consider `?? 0`.

## Checked and fine (no action)

- **Restarting a load while one is running:** the generation guard handles it, and `loading` can't get stuck.
- **Mock data versions:** stable across polls.
- **Item ids:** unique.
- **Saved triage state:** the shallow merge handles older shapes.
- **Snapshot cost:** negligible.
- **Workspace-trust gating:** complete; all `execFile` calls are gated and the connection and TLS settings are machine-scoped.
- **Webview CSP/XSS:** nonce-only scripts, Svelte escaping, `openExternal` limited to http(s).
- **Workbench panel:** serializer, single instance, `ready` handshake, hidden-tab catch-up.
- **Keyboard and effects:** no effect loops; typing in the filter doesn't trigger shortcuts.
