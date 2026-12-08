# Engineering Workbench

VS Code extensions for engineers who work with **self-hosted Jira, Bitbucket and Bamboo** (Server / Data Center). The main extension, **Engineering Workbench**, puts your issues, pull requests, builds, board and a "what's next?" inbox in one VS Code tab.

Install it from the VS Code Marketplace, or see [extensions/single-pane/README.md](extensions/single-pane/README.md) for what it does.

## Repository layout

This is an npm-workspaces monorepo.

- **`packages/atlassian-core`** (`@team-ext/atlassian-core`): VS Code-agnostic client library for self-hosted Atlassian Server / Data Center:
  - **Jira** REST API v2 + Agile REST API 1.0 (issues, transitions with required fields, Scrum/Kanban boards, dynamic `createmeta` issue creation)
  - **Bitbucket** REST API 1.0 (PRs to review & authored PRs, review status toggle, comments, file changes, raw file diff content)
  - **Bamboo** 8.x/9.x+ REST API (`/rest/api/latest/` — plans, plan branches, branch build matching, stages/jobs, failed unit test stack traces, build logs, trigger/stop builds)
  - Shared `CorporateHttpClient` (PAT/Basic/Cookie/Header auth, custom CA `.pem` TLS support, `AbortSignal`), `TtlCache` with in-flight request deduplication, and offline **Demo Mode** mocks.
- **`packages/ui`** (`@team-ext/ui`): Shared Svelte 5 component library wrapping headless **`bits-ui`** primitives (`SearchableSelect`, `Collapsible`, `SegmentedControl`), styled directly with VS Code `--vscode-*` theme tokens (no Tailwind).
- **`extensions/single-pane`** (`engineering-workbench`): the **Engineering Workbench** extension. The **Workbench** editor tab is the whole UI (Inbox, Issues, Pull Requests, Builds and Board tabs, with details beside the list); the sidebar holds only the Needs Attention inbox. Also a Jira HoverProvider, the virtual `engineering-workbench-bb:` zero-clone PR diff provider with inline PR comments, and Status Bar items. Svelte 5 webview bundled via `esbuild`. **This is the only extension published in 0.2.0.**
- **`extensions/sim-domain`** (`team-sim-domain`, not yet published): **DDS & HLA** tooling for simulation engineers — OMG IDL 4.2 syntax/diagnostics/outline/hover, RTI & Fast DDS QoS XML validator + RxO compatibility checker, and an HLA IEEE 1516-2010 / RPR-FOM explorer. Its views sit in the Workbench's Activity Bar container (`engineering-workbench`).
- **`extensions/starter-pack`** (`team-starter-pack`, not yet published): an Extension Pack of common C++ / C# / Java / XML / Git extensions.

The longer-term plan is a shared core extension that the other extensions depend on, so it's installed once.

## Development

```bash
npm install
npm run check        # build + oxlint + tsc + svelte-check + node:test unit tests
npm run test:e2e     # headless Playwright E2E + screenshots for the Svelte webviews
npm run test:vscode  # real VS Code Extension Host integration tests
npm run bench        # wall time, CPU time, heap, RSS, loopback bandwidth & bundle budgets
npm run profile      # writes V8 profiles/bench.cpuprofile & bench.heapprofile
npm run package      # builds the .vsix file(s)
```

### Run it in VS Code (Demo Mode works out of the box)
1. Open this folder in VS Code.
2. Press **`F5`** to launch the Extension Development Host.
3. Click the **Engineering Workbench** icon in the Activity Bar, then **Open Workbench** (or run `Workbench: Open Engineering Workbench`).
4. Run **`Workbench: Configure Connection`** to switch from **Demo Mode** to your own Jira, Bitbucket and Bamboo servers.

### Publishing
```bash
cd extensions/single-pane
npx vsce publish
```
Publishing needs a Marketplace personal access token for the `lukehardwick` publisher (`npx vsce login lukehardwick`).

For machines without Marketplace access, `npm run release:bundle` writes `release/engineering-workbench-v<version>.zip` with the `.vsix`, install scripts (`scripts/install-team-extensions.sh` / `.ps1`) and an `INSTALL.md`.

### Performance profiling
- **CLI benchmarks & V8 profiles:** `npm run bench` for metrics, `npm run profile` for `profiles/bench.cpuprofile` and `profiles/bench.heapprofile` (open either in VS Code for flame graphs and allocation hot spots).
- **Activation time:** in the Extension Development Host, run `Developer: Show Running Extensions` and check `Engineering Workbench` (target: `< 20 ms`).
- **Webview performance / memory:** run `Developer: Open Webview Developer Tools`.

## License

[MIT](LICENSE)
