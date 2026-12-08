<script lang="ts">
  import type { InboxGroup } from "@team-ext/atlassian-core";
  import { onMount } from "svelte";
  import type { InboxPayload, InboxRow } from "../shared/protocol.js";
  import { ACTIONABLE_GROUPS, GROUP_LABELS, GROUP_ORDER, relativeTime } from "./inboxGroups.js";
  import { postToExtension } from "./vscodeApi.js";

  interface Props {
    inbox: InboxPayload;
  }

  let { inbox }: Props = $props();

  type Scope = "all" | "actionable" | InboxGroup;
  let scope = $state<Scope>("all");
  let query = $state("");
  let unreadOnly = $state(false);
  let selectedId = $state<string | undefined>(undefined);
  let now = $state(Date.now());
  let filterInput: HTMLInputElement | undefined = $state();
  let tableEl: HTMLDivElement | undefined = $state();

  const KIND_LABEL: Record<InboxRow["kind"], string> = { pr: "PR", build: "Build", issue: "Issue" };

  const counts = $derived.by(() => {
    const c = new Map<InboxGroup, number>();
    for (const r of inbox.rows) c.set(r.group, (c.get(r.group) ?? 0) + 1);
    return c;
  });

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return inbox.rows.filter((r) => {
      if (scope === "actionable" && !ACTIONABLE_GROUPS.has(r.group)) return false;
      if (scope !== "all" && scope !== "actionable" && r.group !== scope) return false;
      if (unreadOnly && !r.unread) return false;
      if (!q) return true;
      return `${r.title} ${r.reason} ${r.context}`.toLowerCase().includes(q);
    });
  });

  const sections = $derived(
    GROUP_ORDER.map((group) => ({ group, rows: filtered.filter((r) => r.group === group) })).filter(
      (s) => s.rows.length > 0,
    ),
  );

  const flatRows = $derived(sections.flatMap((s) => s.rows));

  // Last known position of the selection, so removing a row (Mark Done / Snooze)
  // selects its neighbour instead of jumping back to the top.
  let lastIndex = 0;

  $effect(() => {
    // Keep selection valid as rows come and go.
    const idx = selectedId ? flatRows.findIndex((r) => r.id === selectedId) : -1;
    if (idx >= 0) {
      lastIndex = idx;
    } else if (selectedId) {
      selectedId = flatRows[Math.min(lastIndex, flatRows.length - 1)]?.id;
    }
  });

  function open(row: InboxRow) {
    selectedId = row.id;
    postToExtension({ type: "inboxOpen", id: row.id });
  }

  function done(row: InboxRow) {
    postToExtension({ type: "inboxMarkDone", id: row.id });
  }

  function snooze(row: InboxRow) {
    postToExtension({ type: "inboxSnooze", id: row.id });
  }

  function openInBrowser(row: InboxRow) {
    if (row.browseUrl) postToExtension({ type: "openExternal", url: row.browseUrl });
  }

  function move(delta: number) {
    if (flatRows.length === 0) return;
    const idx = flatRows.findIndex((r) => r.id === selectedId);
    const next = flatRows[Math.min(flatRows.length - 1, Math.max(0, idx + delta))] ?? flatRows[0];
    selectedId = next?.id;
    queueMicrotask(() =>
      tableEl?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(selectedId ?? "")}"]`)?.focus(),
    );
  }

  function onKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    const inField = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT";
    // Enter/Space on a focused button or link must activate that control, not open the selected row.
    // Rows are div[role=row], so row shortcuts still work when a row has focus.
    if (
      !inField &&
      (e.key === "Enter" || e.key === " ") &&
      target?.closest("button, a, [contenteditable], [role=button]")
    ) {
      return;
    }
    if (e.key === "/" && !inField) {
      e.preventDefault();
      filterInput?.focus();
      return;
    }
    if (inField) {
      if (e.key === "Escape") {
        query = "";
        filterInput?.blur();
        tableEl?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        move(selectedId ? 1 : 0);
      }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const selected = flatRows.find((r) => r.id === selectedId);
    switch (e.key) {
      case "j":
      case "ArrowDown":
        e.preventDefault();
        move(selectedId ? 1 : 0);
        break;
      case "k":
      case "ArrowUp":
        e.preventDefault();
        move(-1);
        break;
      case "Enter":
      case "o":
        if (selected) {
          e.preventDefault();
          open(selected);
        }
        break;
      case "e":
        if (selected) done(selected);
        break;
      case "s":
        if (selected) snooze(selected);
        break;
      case "b":
        if (selected) openInBrowser(selected);
        break;
      case "r":
        postToExtension({ type: "inboxRefresh" });
        break;
    }
  }

  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000);
    window.addEventListener("keydown", onKeydown);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", onKeydown);
    };
  });

  const scopes = $derived<Array<{ value: Scope; label: string; count: number }>>([
    { value: "all", label: "All", count: inbox.rows.length },
    {
      value: "actionable",
      label: "Needs action",
      count: inbox.rows.filter((r) => ACTIONABLE_GROUPS.has(r.group)).length,
    },
    ...GROUP_ORDER.filter((g) => (counts.get(g) ?? 0) > 0).map((g) => ({
      value: g as Scope,
      label: GROUP_LABELS[g],
      count: counts.get(g) ?? 0,
    })),
  ]);
</script>

<section class="inbox">
  <div class="toolbar">
    <div class="chips" role="tablist" aria-label="Filter inbox">
      {#each scopes as s (s.value)}
        <button
          class="chip"
          class:on={scope === s.value}
          role="tab"
          aria-selected={scope === s.value}
          onclick={() => (scope = s.value)}
        >
          {s.label} <span class="count">{s.count}</span>
        </button>
      {/each}
    </div>
    <div class="tools">
      <input
        bind:this={filterInput}
        bind:value={query}
        class="filter"
        type="search"
        placeholder="Filter  ( / )"
        aria-label="Filter items"
      />
      <label class="toggle"><input type="checkbox" bind:checked={unreadOnly} /> Unread only</label>
      <button class="btn" onclick={() => postToExtension({ type: "inboxMarkAllRead" })}>Mark all read</button>
      <button class="btn" onclick={() => postToExtension({ type: "inboxRefresh" })} disabled={inbox.loading}>
        {inbox.loading ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  </div>

  <div class="status" aria-live="polite">
    {#if inbox.lastLoadedAt}
      Updated {relativeTime(inbox.lastLoadedAt, now)}
    {/if}
    {#if inbox.unreadActionable > 0}
      · <strong>{inbox.unreadActionable} new</strong> needing action
    {/if}
    {#if inbox.hiddenCount > 0}
      · <button class="link" onclick={() => postToExtension({ type: "inboxRestoreHidden" })}>
        {inbox.hiddenCount} snoozed or done — restore
      </button>
    {/if}
  </div>

  {#each inbox.errors as err (err.service)}
    <div class="warn" role="status">
      <strong>{err.service} unavailable</strong> — showing last known data. <span class="muted">{err.message}</span>
    </div>
  {/each}

  {#if !inbox.loaded}
    <p class="empty">Loading…</p>
  {:else if inbox.rows.length === 0}
    <p class="empty all-clear">✓ Nothing needs your attention.</p>
  {:else if sections.length === 0}
    <p class="empty">No items match the current filter.</p>
  {:else}
    <div class="table" role="grid" aria-label="Needs Attention" tabindex="-1" bind:this={tableEl}>
      {#each sections as section (section.group)}
        <div class="section-head group-{section.group}" role="row">
          <span role="columnheader">{GROUP_LABELS[section.group]} <span class="count">{section.rows.length}</span></span>
        </div>
        {#each section.rows as row (row.id)}
          <div
            class="row"
            class:unread={row.unread}
            class:selected={row.id === selectedId}
            role="row"
            tabindex="0"
            data-row-id={row.id}
            aria-selected={row.id === selectedId}
            onclick={() => open(row)}
            onfocus={() => (selectedId = row.id)}
            onkeydown={() => {}}
          >
            <span class="dot" role="gridcell" aria-label={row.unread ? "Unread" : "Read"}></span>
            <span class="kind kind-{row.kind}" role="gridcell">{KIND_LABEL[row.kind]}</span>
            <span class="title" role="gridcell" title={row.title}>{row.title}</span>
            <span class="context" role="gridcell" title={row.context}>{row.context}</span>
            <span class="reason" role="gridcell" title={row.reason}>{row.reason}</span>
            <span class="age" role="gridcell">{relativeTime(row.updatedAt, now)}</span>
            <span class="actions" role="gridcell">
              {#if row.browseUrl}
                <button
                  class="icon-btn"
                  title="Open in browser (b)"
                  onclick={(e) => {
                    e.stopPropagation();
                    openInBrowser(row);
                  }}>↗</button
                >
              {/if}
              <button
                class="icon-btn"
                title="Snooze (s)"
                onclick={(e) => {
                  e.stopPropagation();
                  snooze(row);
                }}>⏱</button
              >
              <button
                class="icon-btn"
                title="Mark done (e)"
                onclick={(e) => {
                  e.stopPropagation();
                  done(row);
                }}>✓</button
              >
            </span>
          </div>
        {/each}
      {/each}
    </div>
  {/if}

  <p class="hint">
    <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>Enter</kbd> open · <kbd>e</kbd> done · <kbd>s</kbd> snooze ·
    <kbd>b</kbd> browser · <kbd>/</kbd> filter · <kbd>r</kbd> refresh
  </p>
</section>

<style>
  .inbox {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 10px;
    align-items: center;
  }

  .chips,
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }

  .chip {
    border: 1px solid var(--vscode-widget-border, rgba(128, 128, 128, 0.35));
    background: transparent;
    color: var(--vscode-foreground);
    border-radius: 999px;
    padding: 3px 10px;
    font: inherit;
    font-size: 0.9em;
    cursor: pointer;
  }

  .chip:hover {
    background: var(--vscode-list-hoverBackground);
  }

  .chip.on {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border-color: transparent;
  }

  .count {
    opacity: 0.75;
    font-variant-numeric: tabular-nums;
    margin-left: 2px;
  }

  .filter {
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 3px;
    padding: 4px 8px;
    font: inherit;
    width: 200px;
  }

  .filter:focus {
    outline: 1px solid var(--vscode-focusBorder);
  }

  .toggle {
    display: inline-flex;
    gap: 4px;
    align-items: center;
    font-size: 0.9em;
    opacity: 0.9;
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

  .btn:hover:not(:disabled) {
    background: var(--vscode-button-secondaryHoverBackground);
  }

  .btn:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .status {
    font-size: 0.88em;
    opacity: 0.8;
  }

  .link {
    background: none;
    border: none;
    padding: 0;
    color: var(--vscode-textLink-foreground);
    font: inherit;
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
  }

  .warn {
    padding: 6px 10px;
    border-radius: 4px;
    border: 1px solid var(--vscode-inputValidation-warningBorder, #cca700);
    background: var(--vscode-inputValidation-warningBackground, rgba(204, 167, 0, 0.12));
  }

  .muted {
    opacity: 0.75;
  }

  .empty {
    padding: 28px 0;
    opacity: 0.8;
  }

  .all-clear {
    color: var(--vscode-testing-iconPassed, #73c991);
    opacity: 1;
  }

  .table {
    display: grid;
    grid-template-columns: 14px 52px minmax(220px, 2.2fr) minmax(110px, 0.9fr) minmax(180px, 1.8fr) 72px 84px;
    border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
    border-radius: 4px;
    overflow: hidden;
  }

  .table:focus {
    outline: none;
  }

  .section-head,
  .row {
    display: contents;
  }

  .section-head > span {
    grid-column: 1 / -1;
    padding: 6px 10px;
    font-size: 0.8em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    background: var(--vscode-sideBarSectionHeader-background, rgba(128, 128, 128, 0.1));
    border-top: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
    border-left: 3px solid var(--group-color, transparent);
  }

  .group-review {
    --group-color: var(--vscode-charts-blue, #75beff);
  }
  .group-returned {
    --group-color: var(--vscode-charts-orange, #d18616);
  }
  .group-blocked {
    --group-color: var(--vscode-charts-red, #f14c4c);
  }
  .group-ready {
    --group-color: var(--vscode-charts-green, #89d185);
  }
  .group-active {
    --group-color: var(--vscode-charts-purple, #b180d7);
  }
  .group-waiting {
    --group-color: var(--vscode-descriptionForeground, #8b8b8b);
  }

  .row > span {
    padding: 6px 8px;
    border-top: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.12));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
    align-self: stretch;
    display: flex;
    align-items: center;
    min-width: 0;
  }

  .row:hover > span {
    background: var(--vscode-list-hoverBackground);
  }

  .row.selected > span {
    background: var(--vscode-list-inactiveSelectionBackground);
  }

  .row:focus-visible {
    outline: none;
  }

  .row:focus-visible > span {
    background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground);
  }

  .row > .title {
    display: block;
    line-height: 1.6;
  }

  .row.unread > .title {
    font-weight: 600;
  }

  .row.unread > .dot::before {
    content: "";
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--vscode-notificationsInfoIcon-foreground, #3794ff);
  }

  .row > .dot {
    padding: 0 0 0 8px;
    justify-content: center;
  }

  .kind {
    font-size: 0.75em;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    opacity: 0.85;
  }

  .kind-pr {
    color: var(--vscode-charts-blue, #75beff);
  }
  .kind-build {
    color: var(--vscode-charts-red, #f14c4c);
  }
  .kind-issue {
    color: var(--vscode-charts-purple, #b180d7);
  }

  .row > .context,
  .row > .age {
    opacity: 0.75;
    font-size: 0.92em;
  }

  .row > .reason {
    display: block;
    line-height: 1.6;
  }

  .row > .age {
    justify-content: flex-end;
    font-variant-numeric: tabular-nums;
  }

  .row > .actions {
    justify-content: flex-end;
    gap: 2px;
  }

  .icon-btn {
    background: transparent;
    border: none;
    color: var(--vscode-icon-foreground, var(--vscode-foreground));
    width: 24px;
    height: 22px;
    border-radius: 3px;
    cursor: pointer;
    opacity: 0;
    font: inherit;
  }

  .row:hover .icon-btn,
  .row.selected .icon-btn,
  .row:focus-visible .icon-btn {
    opacity: 0.85;
  }

  .icon-btn:hover {
    opacity: 1;
    background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.2));
  }

  .hint {
    font-size: 0.82em;
    opacity: 0.65;
    margin: 4px 0 0;
  }

  kbd {
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 0.95em;
    padding: 0 4px;
    border-radius: 3px;
    border: 1px solid var(--vscode-widget-border, rgba(128, 128, 128, 0.35));
  }

  @media (max-width: 760px) {
    .table {
      grid-template-columns: 14px 48px minmax(160px, 1fr) minmax(140px, 1fr) 64px 80px;
    }
    .row > .context {
      display: none;
    }
    .icon-btn {
      opacity: 0.85;
    }
  }
</style>
