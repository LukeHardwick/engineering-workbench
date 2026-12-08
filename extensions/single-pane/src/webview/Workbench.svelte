<script lang="ts">
  import BoardView from "./BoardView.svelte";
  import BuildsTable from "./BuildsTable.svelte";
  import ContextStrip from "./ContextStrip.svelte";
  import DetailPane from "./DetailPane.svelte";
  import InboxTable from "./InboxTable.svelte";
  import IssuesTable from "./IssuesTable.svelte";
  import PrsTable from "./PrsTable.svelte";
  import { postToExtension } from "./vscodeApi.js";
  import { detailKey, type WorkbenchState, type WorkbenchTab } from "./workbenchState.js";

  interface Props {
    state: WorkbenchState;
    onSelectTab: (tab: WorkbenchTab) => void;
    onCloseDetail: () => void;
  }

  let { state, onSelectTab, onCloseDetail }: Props = $props();

  const tabs: Array<{ id: WorkbenchTab; label: string }> = [
    { id: "inbox", label: "Inbox" },
    { id: "issues", label: "Issues" },
    { id: "prs", label: "Pull Requests" },
    { id: "builds", label: "Builds" },
    { id: "board", label: "Board" },
  ];

  const selectedKey = $derived(detailKey(state.detail));
  const unread = $derived(state.inbox?.unreadActionable ?? 0);

  // Lazily load a list section the first time its tab is shown.
  $effect(() => {
    const tab = state.tab;
    if (tab === "issues" && !state.sections.issues) postToExtension({ type: "workbenchLoad", section: "issues" });
    if (tab === "prs" && !state.sections.prs) postToExtension({ type: "workbenchLoad", section: "prs" });
    if (tab === "builds" && !state.sections.builds) postToExtension({ type: "workbenchLoad", section: "builds" });
  });
</script>

<div class="workbench">
  <header class="head">
    <div class="title-row">
      <h1>Engineering Workbench</h1>
      <button
        class="mode mode-{state.mode}"
        title="Configure connection"
        onclick={() => postToExtension({ type: "configureConnection" })}
      >
        {state.mode === "demo" ? "Demo data" : "Live"}
      </button>
    </div>
    <div class="actions">
      <button class="btn" onclick={() => postToExtension({ type: "openCreateIssue" })}>+ Issue</button>
      <button class="btn" onclick={() => postToExtension({ type: "createPrFromBranch" })}>+ Pull Request</button>
      <button class="btn ghost" title="Run connection and setup diagnostics" onclick={() => postToExtension({ type: "runDoctor" })}>
        Doctor
      </button>
    </div>
  </header>

  <ContextStrip context={state.context} />

  <div class="tabs" role="tablist" aria-label="Workbench sections">
    {#each tabs as tab (tab.id)}
      <button
        class="tab"
        class:on={state.tab === tab.id}
        role="tab"
        aria-selected={state.tab === tab.id}
        onclick={() => onSelectTab(tab.id)}
      >
        {tab.label}
        {#if tab.id === "inbox" && unread > 0}
          <span class="badge">{unread}</span>
        {/if}
      </button>
    {/each}
  </div>

  <div class="body" class:split={state.detail !== undefined}>
    <section class="main" aria-label="List">
      {#if state.tab === "inbox"}
        {#if state.inbox}
          <InboxTable inbox={state.inbox} />
        {:else}
          <p class="muted">Loading inbox…</p>
        {/if}
      {:else if state.tab === "issues"}
        <IssuesTable section={state.sections.issues} {selectedKey} />
      {:else if state.tab === "prs"}
        <PrsTable section={state.sections.prs} {selectedKey} />
      {:else if state.tab === "builds"}
        <BuildsTable section={state.sections.builds} {selectedKey} />
      {:else if state.tab === "board"}
        {#if state.board}
          {#key state.board.boardData.board.id}
            <BoardView
              mode={state.board.mode}
              boards={state.board.boards}
              boardData={state.board.boardData}
              currentUsername={state.board.currentUsername}
            />
          {/key}
        {:else}
          <p class="muted">Loading board…</p>
        {/if}
      {/if}
    </section>

    {#if state.detail}
      <aside class="detail" aria-label="Details">
        <button class="close" aria-label="Close details" title="Close details" onclick={onCloseDetail}>×</button>
        <DetailPane detail={state.detail} />
      </aside>
    {/if}
  </div>
</div>

<style>
  .workbench {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .title-row,
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  h1 {
    font-size: 1.35em;
    font-weight: 600;
    margin: 0;
  }

  .mode {
    font: inherit;
    font-size: 0.75em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 2px 8px;
    border: none;
    border-radius: 999px;
    cursor: pointer;
  }

  .mode-demo {
    background: rgba(229, 192, 123, 0.2);
    color: var(--vscode-charts-yellow, #e5c07b);
  }

  .mode-live {
    background: rgba(56, 161, 105, 0.2);
    color: var(--vscode-testing-iconPassed, #73c991);
  }

  .btn {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: none;
    border-radius: 3px;
    padding: 4px 10px;
    font: inherit;
    cursor: pointer;
  }

  .btn:hover {
    background: var(--vscode-button-secondaryHoverBackground);
  }

  .btn.ghost {
    background: transparent;
    color: var(--vscode-foreground);
    opacity: 0.8;
  }

  .tabs {
    display: flex;
    gap: 2px;
    border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
    overflow-x: auto;
  }

  .tab {
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    color: var(--vscode-foreground);
    padding: 6px 12px;
    font: inherit;
    cursor: pointer;
    opacity: 0.75;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }

  .tab:hover {
    opacity: 1;
  }

  .tab.on {
    opacity: 1;
    border-bottom-color: var(--vscode-panelTitle-activeBorder, var(--vscode-focusBorder));
    font-weight: 600;
  }

  .badge {
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    border-radius: 999px;
    font-size: 0.78em;
    padding: 0 6px;
    min-width: 8px;
    text-align: center;
  }

  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    align-items: start;
  }

  .body.split {
    grid-template-columns: minmax(0, 1fr) minmax(420px, 46%);
  }

  /* Narrow editor groups: stack the detail under the list. */
  @media (max-width: 1000px) {
    .body.split {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .main {
    min-width: 0;
  }

  .detail {
    position: sticky;
    top: 8px;
    max-height: calc(100vh - 16px);
    overflow: auto;
    border-left: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
    padding: 0 4px 16px 16px;
    min-width: 0;
  }

  @media (max-width: 1000px) {
    .detail {
      position: static;
      max-height: none;
      border-left: none;
      border-top: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      padding: 12px 0 0;
    }
  }

  .close {
    float: right;
    background: transparent;
    border: none;
    color: inherit;
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
    padding: 2px 6px;
    opacity: 0.7;
  }

  .close:hover {
    opacity: 1;
  }

  .muted {
    opacity: 0.7;
  }

  /* Shared list styling for the Issues / Pull Requests / Builds tables. */
  :global(.wb-toolbar) {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }

  :global(.wb-toolbar select),
  :global(.wb-toolbar input) {
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
    border: 1px solid var(--vscode-dropdown-border, transparent);
    border-radius: 2px;
    padding: 3px 6px;
    font: inherit;
  }

  :global(.wb-btn) {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: none;
    border-radius: 3px;
    padding: 3px 10px;
    font: inherit;
    cursor: pointer;
  }

  :global(.wb-btn:hover) {
    background: var(--vscode-button-secondaryHoverBackground);
  }

  :global(.wb-spacer) {
    flex: 1;
  }

  :global(.wb-group) {
    margin: 14px 0 4px;
    font-size: 0.8em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    opacity: 0.75;
  }

  :global(.wb-rows) {
    display: flex;
    flex-direction: column;
  }

  :global(.wb-row) {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 10px;
    align-items: center;
    text-align: left;
    width: 100%;
    background: transparent;
    color: inherit;
    border: none;
    border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.15));
    padding: 6px 8px;
    font: inherit;
    cursor: pointer;
  }

  :global(.wb-row:hover) {
    background: var(--vscode-list-hoverBackground);
  }

  :global(.wb-row.selected) {
    background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground);
  }

  :global(.wb-row.child) {
    padding-left: 32px;
  }

  :global(.wb-title) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.wb-key) {
    font-family: var(--vscode-editor-font-family);
    opacity: 0.8;
    margin-right: 6px;
  }

  :global(.wb-meta) {
    font-size: 0.85em;
    opacity: 0.75;
    white-space: nowrap;
  }

  :global(.wb-pill) {
    font-size: 0.75em;
    padding: 1px 8px;
    border-radius: 999px;
    white-space: nowrap;
    background: rgba(128, 128, 128, 0.18);
  }

  :global(.wb-pill.ok) {
    background: rgba(56, 161, 105, 0.2);
    color: var(--vscode-testing-iconPassed, #73c991);
  }

  :global(.wb-pill.bad) {
    background: rgba(244, 71, 71, 0.18);
    color: var(--vscode-testing-iconFailed, #f14c4c);
  }

  :global(.wb-pill.busy) {
    background: rgba(55, 148, 255, 0.18);
    color: var(--vscode-charts-blue, #3794ff);
  }

  :global(.wb-empty),
  :global(.wb-error),
  :global(.wb-offline) {
    padding: 10px 12px;
    border-radius: 4px;
    margin: 6px 0;
  }

  :global(.wb-empty) {
    opacity: 0.75;
  }

  :global(.wb-error) {
    background: var(--vscode-inputValidation-errorBackground, rgba(244, 71, 71, 0.16));
  }

  :global(.wb-offline) {
    background: rgba(229, 192, 123, 0.15);
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }
</style>
