# Engineering Workbench — Personas, Workflows & Usability Audit

Design notes on how different kinds of engineers use **Engineering Workbench**, the edge cases that come up with real self-hosted Jira, Bitbucket and Bamboo setups, and what to build next.

---

## 1. Personas

### Persona A — Senior / Tech Lead
- **Daily flow:** Reviews 3–6 Bitbucket PRs across C++, C#, and Java repos; unblocks juniors; triages bugs; creates Epics/Stories/Tasks; switches branches frequently.
- **Needs:** Fast PR triage, multi-repo awareness, instant ticket context on hover, zero-friction branch/PR creation, and confidence that actions won't accidentally corrupt Jira/Bitbucket state.

### Persona B — Junior / Mid Engineer
- **Daily flow:** Transitioning from Visual Studio 2026 / IntelliJ to VS Code; works on assigned Tasks/Bugs/Sub-tasks; asks for PR reviews; less familiar with Git/Jira edge cases.
- **Needs:** Guardrails against accidental clicks (e.g. closing the wrong ticket or approving a PR by mistake), clear error messages, guided branch creation, and visible hierarchy (which Epic/Story this Sub-task belongs to).

### Persona C — Lead / Sprint & Release Owner
- **Daily flow:** Tracks sprint progress across Epics/Stories/Sub-tasks, checks PR review bottlenecks, prepares release notes across repos.
- **Needs:** Flexible Jira views (not just "Assigned to Me"), Epic/Sub-task hierarchy, and clean visibility into what's blocked or in review.

---

## 2. Workflow Edge Cases & Usability Gaps (Status Tracker)

### A. Jira Workflow Transitions (Custom Workflows & Accidental Clicks) — *Implemented*
- **Dynamic workflows:** Fetches transitions via `GET /rest/api/2/issue/{key}/transitions?expand=transitions.fields`, adapting to any project workflow.
- **Accidental clicks:** Replaced single-click chips with a **Status dropdown + Apply button** and confirmation on terminal states.
- **Transition screens & required fields:** Renders required fields dynamically in `IssueDetail.svelte` with schema-aware formatting (`option`, `array`, `string`).
- **Status categories:** Styles/groups statuses via Jira's `statusCategory.key` (`new` / `indeterminate` / `done`) rather than hardcoded status names.

---

### B. Creating Jira Issues & Dynamic Project Hierarchies (Epic / Story / Task / Bug / Sub-task)
- **Dynamic issue creation — *Implemented*:** `+ Issue` button in the Workbench header and Command Palette using `createmeta` discovery, Sub-task `parent` support, and automatic `gh-epic-link` custom field resolution for Epic Links.
- **Jira issue grouping — *Implemented*:** Toggleable **Flat List / Group by Status / Group by Epic** in the Workbench Issues tab (also `Workbench: Group Issues`), with Sub-tasks nested under their parent Story/Task. (Before 0.2.0 this lived in the Jira sidebar tree.)

---

### C. Jira Filtering & Search (Beyond One Static JQL) — *Implemented*
- Quick-switch filter presets in the Workbench Issues tab header (*Assigned to Me*, *Active Sprint*, *Reported by Me*, *Recently Updated*, *Custom JQL*).

---

### D. Bitbucket PR Reviews & Safety
- **Review state toggle & safety — *Implemented*:** Highlights active review state, clicking again toggles back to `UNAPPROVED`, and supports optional confirmation (`engineeringWorkbench.bitbucket.confirmApprove`).
- **In-editor diff viewing across 30+ repos — *Implemented*:** API-backed virtual `engineering-workbench-bb:` `TextDocumentContentProvider` opens native `vscode.diff` tabs with zero local checkout, plus one-click **Open Local Workspace File** (`engineeringWorkbench.openLocalFileFromDiff` in diff editor title bar and `Open Local` button in PR Detail) when the repo is already open locally.
- **PR creation ergonomics — *Implemented*:** Auto-fills PR descriptions from repo PR templates (`.bitbucket/` / `.github/` / `docs/` / root) and recent branch commit messages, and remembers default reviewers per repository (with `engineeringWorkbench.bitbucket.defaultReviewers` fallback).

---

### E. Multi-Repo Simulation Workspaces (30+ Repos across C++ / C# / Java) — *Implemented*
- Resolves the Workbench current-branch strip (formerly the `Current Branch Context` view) from the **currently active editor's workspace folder** (with detached HEAD handling), while Bitbucket PRs aggregate all repos via `/dashboard/pull-requests`.
- Checks `git status --porcelain` before creating a branch from a Jira issue so uncommitted changes can be carried, stashed, or cancelled cleanly.

---

### F. Corporate SSO, Expired Tokens & Offline Resilience
- **Auth expiry (`401` / `403`) — *Implemented*:** Centralized auth-error detection displays a single **"Session expired — Re-authenticate"** prompt instead of spamming errors across views.
- **VPN disconnected / Offline — *Implemented*:** Persists last-known Jira, Bitbucket, and Bamboo snapshots (`OfflineSnapshotStore`) and serves them under a labeled **Offline (Cached)** banner with one-click retry instead of blanking out the Workbench lists. Snapshots are keyed per server URL.

---

### G. Visual Team Jira Board inside VS Code (Svelte 5) — *Implemented*
- Native Scrum / Kanban board powered by Jira's Agile REST API (`/rest/agile/1.0/board`, configuration, sprints, issues).
- Supports **Per Person / Per Epic / Flat** swimlanes, quick filters, and drag-and-drop column transitions validated against Jira transitions & required fields.

---

### H. "Needs Attention" Inbox (What Do I Do Next?) — *Implemented (v1)*
- The only sidebar view (and the Workbench Inbox tab) merges Bitbucket, Jira and Bamboo signals into one list grouped by **action**, not source: *Needs Your Review* · *Returned to You* (needs work) · *Blocked* (failed build on the PR branch / no reviewers / failed build on an in-progress issue branch) · *Ready to Merge* · *My Active Issues* · *Waiting on Others*.
- One shared poll timer (`engineeringWorkbench.inbox.pollIntervalSeconds`, default 120s), paused while the window is unfocused, exponential backoff on errors, last-known data kept per source when a server is unreachable.
- Unread tracking, **Mark Done** and **Snooze** (both resurface on new activity), persisted in `globalState`; activity-bar badge counts new actionable items; `Workbench: What's Next?` keyboard quick pick.
- *Backlog:* Bitbucket merge-conflict / open-task signals, batched PR build status, Jira @mentions, standup digest.

---

## 3. Priority Roadmap & Status

**Extension packaging strategy:** Keep modular code in `packages/*` workspaces, and split `.vsix` extensions **only by heavy runtime or distinct domain** (not per-language) to keep installs simple. `engineering-workbench` serves as the lightweight universal base and owns the shared Activity Bar container (`engineering-workbench`), which from 0.2.0 holds only the Needs Attention inbox; everything else is in the Workbench editor tab.

**Future direction:** ship a set of downloadable extensions that all depend on one shared **core** extension (the common Atlassian client, settings, auth and UI code), installed once. The 0.2.0 release ships only `engineering-workbench`; the core split happens when a second extension is ready to ship.

| Milestone | Status | Focus | Key Items |
| :--- | :--- | :--- | :--- |
| **v1.1 (Usability & Safety)** | **Done** | Make Jira + Bitbucket bulletproof across 30+ repos | Transition dropdown + Apply + required-fields check (`expand=transitions.fields`), active-editor multi-root Git context, dirty-tree check on branch create, PR review state toggle + confirm approve, Jira filter presets, auth-expiry prompt |
| **v1.2 (Board, Creation, Diffs & UI Kit)** | **Done** | Full visual workflow & unified Svelte 5 UI | **Visual Team Jira Board** (Per Person / Per Epic / Flat swimlanes + drag-and-drop), dynamic `createmeta`-driven Create Issue, **API-backed virtual `vscode.diff`** across 30+ repos without local checkout, shared `@team-ext/ui` (`bits-ui`), V8 CPU/Heap/Bandwidth benchmarks & profiler |
| **v2.0a (Bamboo CI)** | **Done** | Self-hosted Bamboo 8.x/9.x+ CI in VS Code | Multi-plan + plan-branch matching, Bamboo Builds view (now the Workbench Builds tab) & Status Bar pill, Build Detail view (stages, jobs, failed unit test stack traces, filterable job log viewer), confirmed Trigger / Re-run & Stop Build |
| **v2.0.1 (Hardening)** | **Done** | Live-server reliability & security fixes | All 18 items in `docs/bug-scan-2026-12-06.md` + hover sanitization, Basic auth username persistence, live provider fallback, cache invalidation & `AbortSignal` isolation, Bitbucket fork PRs, Bamboo `max-results=` & sorting, Jira `gh-epic-link`, detached HEAD handling |
| **v2.0b (Confluence)** | **Dropped** | — | Dropped — insufficient ROI vs. XHTML/macro rendering maintenance; browser remains better for Confluence pages |
| **v2.0.2 (Single-Pane Polish)** | **Done** | Quality-of-life follow-ups after live dogfooding | Offline (Cached) stale fallback for VPN drops, Jira grouping (Flat / Status / Epic + expandable Sub-tasks; moved to the Workbench in 0.2.0), one-click jump to local file from PR diff, PR description templates/commit auto-fill & remembered default reviewers |
| **v0.2.0 release (Unified Workbench)** | **Done** | Ship `engineering-workbench` alone, with the Workbench as the whole UI | Inbox / Issues / Pull Requests / Builds / Board tabs with details beside the list, current-branch strip, sidebar slimmed to the Needs Attention inbox, offline snapshots keyed per server, release bundle ships only `engineering-workbench` |
| **Extension #2 (`team-csharp-ef`)** | **Planned** | C# EF Core / Roslyn analyzer | Separate `.vsix` (due to .NET/Roslyn weight & C#-only audience), contributing into the shared `engineering-workbench` Activity Bar container (or depending on the future core extension) (`when: workspaceContains:**/*.csproj`) with `@team-ext/ui` Svelte 5 views |
| **Extension #3 (`team-sim-domain` & `team-starter-pack`)** | **Done** | Simulation force multipliers & team onboarding | Separate `.vsix` for DDS IDL 4.2 / RTI & Fast DDS QoS XML validator + RxO checker & HLA IEEE 1516-2010 RPR-FOM XML explorer (cross-language C++/C#/Java), plus `team-starter-pack` Extension Pack & cross-platform `.vsix` sideload scripts |
