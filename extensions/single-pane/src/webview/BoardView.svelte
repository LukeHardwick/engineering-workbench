<script lang="ts">
  import type {
    JiraBoardColumn,
    JiraBoardData,
    JiraBoardSummary,
    JiraIssue,
  } from "@team-ext/atlassian-core";
  import { Collapsible, SearchableSelect, SegmentedControl } from "@team-ext/ui";
  import { postToExtension } from "./vscodeApi.js";

  interface Props {
    mode: "demo" | "live";
    boards: JiraBoardSummary[];
    boardData: JiraBoardData;
    currentUsername: string;
  }

  type GroupByMode = "none" | "assignee" | "epic";

  interface Swimlane {
    id: string;
    title: string;
    subtitle?: string;
    issues: JiraIssue[];
  }

  let { mode, boards, boardData, currentUsername }: Props = $props();

  let groupBy = $state<GroupByMode>("assignee");
  let onlyMine = $state(false);
  let selectedAssignee = $state("ALL");
  let selectedEpic = $state("ALL");
  let searchQuery = $state("");
  let draggingKey = $state<string | undefined>(undefined);
  let dropTargetCell = $state<string | undefined>(undefined);

  const assignees = $derived.by(() => {
    const names = new Set<string>();
    for (const issue of boardData.issues) {
      if (issue.assignee?.displayName) {
        names.add(issue.assignee.displayName);
      }
    }
    return Array.from(names).toSorted();
  });

  const epics = $derived.by(() => {
    const names = new Set<string>();
    for (const issue of boardData.issues) {
      if (issue.epicName) {
        names.add(issue.epicName);
      }
    }
    return Array.from(names).toSorted();
  });

  const filteredIssues = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return boardData.issues.filter((issue) => {
      if (onlyMine && currentUsername) {
        const u = issue.assignee?.username.toLowerCase() ?? "";
        if (u !== currentUsername.toLowerCase()) return false;
      }
      if (selectedAssignee !== "ALL") {
        if (issue.assignee?.displayName !== selectedAssignee) return false;
      }
      if (selectedEpic !== "ALL") {
        if (issue.epicName !== selectedEpic) return false;
      }
      if (q) {
        const hay = `${issue.key} ${issue.summary} ${issue.labels.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  const swimlanes = $derived.by((): Swimlane[] => {
    if (groupBy === "none") {
      return [{ id: "all", title: "All Issues", issues: filteredIssues }];
    }

    const grouped = new Map<string, Swimlane>();
    for (const issue of filteredIssues) {
      if (groupBy === "assignee") {
        const title = issue.assignee?.displayName ?? "Unassigned";
        const id = `assignee:${title}`;
        const existing = grouped.get(id);
        if (existing) {
          existing.issues.push(issue);
        } else {
          grouped.set(id, { id, title, issues: [issue] });
        }
      } else {
        const title = issue.epicName ?? "No Epic";
        const id = `epic:${title}`;
        const existing = grouped.get(id);
        if (existing) {
          existing.issues.push(issue);
        } else {
          grouped.set(id, {
            id,
            title,
            subtitle: issue.epicKey,
            issues: [issue],
          });
        }
      }
    }

    return Array.from(grouped.values()).toSorted((a, b) => {
      if (a.title === "Unassigned" || a.title === "No Epic") return 1;
      if (b.title === "Unassigned" || b.title === "No Epic") return -1;
      return a.title.localeCompare(b.title);
    });
  });

  function issuesForColumn(issues: JiraIssue[], col: JiraBoardColumn): JiraIssue[] {
    const allowed = new Set(col.statuses.map((s) => s.toLowerCase()));
    return issues.filter((i) => allowed.has(i.status.toLowerCase()));
  }

  function handleBoardChange(val: string) {
    const id = Number(val);
    if (!Number.isNaN(id)) {
      postToExtension({ type: "openBoard", boardId: id });
    }
  }

  function onDragStart(event: DragEvent, issue: JiraIssue) {
    draggingKey = issue.key;
    event.dataTransfer?.setData("text/plain", issue.key);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
    }
  }

  function onDragEnd() {
    draggingKey = undefined;
    dropTargetCell = undefined;
  }

  function onDragOver(event: DragEvent, cellId: string) {
    event.preventDefault();
    dropTargetCell = cellId;
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
  }

  function onDrop(event: DragEvent, col: JiraBoardColumn) {
    event.preventDefault();
    const key = event.dataTransfer?.getData("text/plain") || draggingKey;
    draggingKey = undefined;
    dropTargetCell = undefined;
    if (!key) return;

    const current = boardData.issues.find((i) => i.key === key);
    if (current && col.statuses.some((s) => s.toLowerCase() === current.status.toLowerCase())) {
      return;
    }

    postToExtension({
      type: "moveBoardIssue",
      boardId: boardData.board.id,
      issueKey: key,
      targetStatuses: col.statuses,
    });
  }
</script>

<section class="board-page">
  <header class="board-header">
    <div class="title-row">
      <div class="title-left">
        <div class="board-picker">
          <SearchableSelect
            options={boards.map((b) => ({
              value: String(b.id),
              label: b.name,
              description: b.type,
            }))}
            value={String(boardData.board.id)}
            placeholder="Select board…"
            ariaLabel="Select Jira Board"
            onChange={handleBoardChange}
          />
        </div>

        {#if boardData.sprintName}
          <span class="sprint-pill">{boardData.sprintName}</span>
        {/if}

        {#if mode === "demo"}
          <span class="demo-pill">Demo Mode</span>
        {/if}
      </div>

      <div class="title-right">
        <SegmentedControl
          options={[
            { value: "assignee", label: "Per Person" },
            { value: "epic", label: "Per Epic" },
            { value: "none", label: "Flat" },
          ]}
          value={groupBy}
          ariaLabel="Swimlane grouping"
          onChange={(v) => (groupBy = v as GroupByMode)}
        />

        <button
          class="primary"
          onclick={() => postToExtension({ type: "openCreateIssue" })}
        >
          + New Issue
        </button>

        <button
          class="secondary"
          onclick={() => postToExtension({ type: "refreshBoard", boardId: boardData.board.id })}
        >
          Refresh
        </button>
      </div>
    </div>

    <div class="filters">
      <input
        type="search"
        class="search"
        bind:value={searchQuery}
        placeholder="Filter by key, summary, or label..."
      />

      <button
        class="toggle {onlyMine ? 'active' : ''}"
        onclick={() => (onlyMine = !onlyMine)}
      >
        Only My Issues
      </button>

      <div class="filter-picker">
        <SearchableSelect
          options={[
            { value: "ALL", label: "All Assignees" },
            ...assignees.map((name) => ({ value: name, label: name })),
          ]}
          value={selectedAssignee}
          ariaLabel="Filter by Assignee"
          onChange={(v) => (selectedAssignee = v)}
        />
      </div>

      {#if epics.length > 0}
        <div class="filter-picker">
          <SearchableSelect
            options={[
              { value: "ALL", label: "All Epics" },
              ...epics.map((epic) => ({ value: epic, label: epic })),
            ]}
            value={selectedEpic}
            ariaLabel="Filter by Epic"
            onChange={(v) => (selectedEpic = v)}
          />
        </div>
      {/if}

      <span class="count">{filteredIssues.length} / {boardData.issues.length} issues</span>
    </div>
  </header>

  <div class="board-scroll">
    <!-- Sticky Column Header Bar -->
    <div class="col-headers" style:--col-count={Math.max(boardData.columns.length, 1)}>
      {#each boardData.columns as col (col.name)}
        {@const totalInCol = issuesForColumn(filteredIssues, col).length}
        <div class="col-header cat-{col.category}">
          <span class="col-title">{col.name}</span>
          <span class="col-count">{totalInCol}</span>
        </div>
      {/each}
    </div>

    <!-- Swimlanes (Per Person, Per Epic, or Single Flat Lane) -->
    <div class="lanes">
      {#each swimlanes as lane (lane.id)}
        {@const doneCount = lane.issues.filter((i) => i.statusCategory === "done").length}
        {#snippet laneGrid()}
          <div class="lane-grid" style:--col-count={Math.max(boardData.columns.length, 1)}>
            {#each boardData.columns as col (col.name)}
              {@const cellId = `${lane.id}::${col.name}`}
              {@const cellIssues = issuesForColumn(lane.issues, col)}
              <div
                class="cell {dropTargetCell === cellId ? 'drop-active' : ''}"
                role="region"
                aria-label={`${lane.title} - ${col.name}`}
                ondragover={(e) => onDragOver(e, cellId)}
                ondragleave={() => {
                  if (dropTargetCell === cellId) dropTargetCell = undefined;
                }}
                ondrop={(e) => onDrop(e, col)}
              >
                {#each cellIssues as issue (issue.key)}
                  <article
                    class="card {draggingKey === issue.key ? 'dragging' : ''}"
                    draggable="true"
                    ondragstart={(e) => onDragStart(e, issue)}
                    ondragend={onDragEnd}
                  >
                    <button
                      class="card-btn"
                      onclick={() => postToExtension({ type: "openLinkedIssue", issueKey: issue.key })}
                    >
                      <div class="card-top">
                        <span class="issue-key">{issue.key}</span>
                        <span class="type-pill">{issue.issueType}</span>
                        <span class="prio prio-{issue.priority.toLowerCase()}">{issue.priority}</span>
                      </div>

                      <p class="card-summary">{issue.summary}</p>

                      <div class="card-foot">
                        {#if groupBy !== "epic" && issue.epicName}
                          <span class="epic-pill">{issue.epicName}</span>
                        {:else}
                          <span></span>
                        {/if}
                        {#if groupBy !== "assignee"}
                          <span class="assignee">{issue.assignee?.displayName ?? "Unassigned"}</span>
                        {/if}
                      </div>
                    </button>
                  </article>
                {/each}

                {#if cellIssues.length === 0 && groupBy === "none"}
                  <div class="empty-col">Drop card here</div>
                {/if}
              </div>
            {/each}
          </div>
        {/snippet}

        <div class="lane">
          {#if groupBy !== "none"}
            <Collapsible
              open={true}
              title={lane.title}
              badge={lane.subtitle}
              meta={`${lane.issues.length} ${lane.issues.length === 1 ? "item" : "items"} · ${doneCount} done`}
            >
              {@render laneGrid()}
            </Collapsible>
          {:else}
            {@render laneGrid()}
          {/if}
        </div>
      {/each}

      {#if swimlanes.length === 0}
        <div class="empty-board">No issues match the current filters.</div>
      {/if}
    </div>
  </div>
</section>

<style>
  .board-page {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .board-header {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--vscode-widget-border);
  }

  .title-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .title-left,
  .title-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .board-picker {
    min-width: 240px;
  }

  .filter-picker {
    min-width: 170px;
  }

  .sprint-pill,
  .demo-pill {
    font-size: 0.8em;
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .search {
    min-width: 220px;
    flex: 1 1 220px;
    padding: 5px 9px;
    border-radius: 3px;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border));
    font-family: inherit;
    font-size: inherit;
  }

  button {
    border: none;
    border-radius: 3px;
    padding: 5px 10px;
    cursor: pointer;
    font-family: inherit;
    font-size: inherit;
  }

  button.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }

  button.secondary,
  button.toggle {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
  }

  button.toggle.active {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }

  .count {
    font-size: 0.85em;
    opacity: 0.75;
    margin-left: auto;
  }

  .board-scroll {
    overflow-x: auto;
    padding-bottom: 12px;
  }

  .col-headers,
  .lane-grid {
    display: grid;
    grid-template-columns: repeat(var(--col-count), minmax(220px, 1fr));
    gap: 10px;
  }

  .col-headers {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--vscode-editor-background);
    padding-bottom: 8px;
  }

  .col-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 10px;
    border-radius: 5px;
    background: var(--vscode-sideBar-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-widget-border);
    border-top: 3px solid var(--vscode-widget-border);
    font-weight: 600;
    text-transform: uppercase;
    font-size: 0.8em;
    letter-spacing: 0.04em;
  }

  .col-header.cat-todo {
    border-top-color: var(--vscode-descriptionForeground, #8a8a8a);
  }

  .col-header.cat-inprogress {
    border-top-color: var(--vscode-progressBar-background, #0e70c0);
  }

  .col-header.cat-done {
    border-top-color: var(--vscode-testing-iconPassed, #73c991);
  }

  .col-count {
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }

  .lanes {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .lane {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .cell {
    background: var(--vscode-sideBar-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-widget-border);
    border-radius: 5px;
    padding: 8px;
    min-height: 92px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition: border-color 120ms ease, background-color 120ms ease;
  }

  .cell.drop-active {
    border-color: var(--vscode-focusBorder, #007fd4);
    background: var(--vscode-list-hoverBackground);
  }

  .card {
    background: var(--vscode-editor-background);
    border: 1px solid var(--vscode-widget-border);
    border-radius: 5px;
    cursor: grab;
  }

  .card:hover {
    border-color: var(--vscode-focusBorder, #007fd4);
  }

  .card.dragging {
    opacity: 0.45;
  }

  .card-btn {
    width: 100%;
    text-align: left;
    background: transparent;
    color: inherit;
    padding: 8px 9px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .card-top {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8em;
  }

  .issue-key {
    font-family: var(--vscode-editor-font-family);
    font-weight: 700;
  }

  .type-pill {
    padding: 1px 6px;
    border-radius: 3px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }

  .prio {
    margin-left: auto;
    opacity: 0.8;
  }

  .prio-high {
    color: var(--vscode-editorError-foreground, #f48771);
    font-weight: 600;
  }

  .card-summary {
    margin: 0;
    font-size: 0.9em;
    line-height: 1.35;
  }

  .card-foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    font-size: 0.78em;
    opacity: 0.8;
  }

  .epic-pill {
    padding: 1px 6px;
    border-radius: 3px;
    border: 1px solid var(--vscode-widget-border);
    max-width: 130px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .assignee {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .empty-col,
  .empty-board {
    text-align: center;
    font-size: 0.82em;
    opacity: 0.55;
    padding: 18px 8px;
    border: 1px dashed var(--vscode-widget-border);
    border-radius: 4px;
  }
</style>
