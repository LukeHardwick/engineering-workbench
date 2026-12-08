<script lang="ts">
  import type { JiraIssue, JiraTransition } from "@team-ext/atlassian-core";
  import { SearchableSelect } from "@team-ext/ui";
  import { postToExtension } from "./vscodeApi.js";

  interface Props {
    mode: "demo" | "live";
    issue: JiraIssue;
    transitions: JiraTransition[];
    canReturnToBoard: boolean;
  }

  let { mode, issue, transitions, canReturnToBoard }: Props = $props();
  let commentText = $state("");
  let selectedTransitionId = $state("");
  let fieldValues = $state<Record<string, string>>({});

  const availableTransitions = $derived(
    transitions.filter((t) => t.toStatus.toLowerCase() !== issue.status.toLowerCase()),
  );

  const activeTransition = $derived(
    availableTransitions.find((t) => t.id === selectedTransitionId),
  );

  const canApplyTransition = $derived.by(() => {
    if (!activeTransition) return false;
    return activeTransition.requiredFields.every((f) => Boolean(fieldValues[f.key]?.trim()));
  });

  function applyTransition() {
    if (!activeTransition || !canApplyTransition) return;
    const fields: Record<string, unknown> = {};
    for (const req of activeTransition.requiredFields) {
      const val = fieldValues[req.key]?.trim() ?? "";
      if (req.schemaType === "array") {
        fields[req.key] =
          req.schemaItems === "option"
            ? [{ value: val }]
            : req.schemaItems === "string"
              ? [val]
              : [{ name: val }];
      } else if (req.schemaType === "option") {
        fields[req.key] = { value: val };
      } else if (
        req.key === "resolution" ||
        req.schemaType === "resolution" ||
        req.schemaType === "priority" ||
        req.schemaType === "version" ||
        req.schemaType === "component"
      ) {
        fields[req.key] = { name: val };
      } else {
        fields[req.key] = val;
      }
    }
    postToExtension({
      type: "transitionIssue",
      issueKey: issue.key,
      transitionId: activeTransition.id,
      fields: Object.keys(fields).length > 0 ? fields : undefined,
    });
    selectedTransitionId = "";
    fieldValues = {};
  }

  function submitComment() {
    const trimmed = commentText.trim();
    if (!trimmed) return;
    postToExtension({ type: "addJiraComment", issueKey: issue.key, body: trimmed });
    commentText = "";
  }
</script>

<article class="card">
  {#if canReturnToBoard}
    <div class="nav-row">
      <button class="secondary" onclick={() => postToExtension({ type: "openBoard" })}>
        ← Back to Team Board
      </button>
    </div>
  {/if}

  <header class="header">
    <div class="eyebrow">
      <span class="key">{issue.key}</span>
      <span class="badge">{issue.issueType}</span>
      <span class="badge status-{issue.statusCategory}">{issue.status}</span>
      <span class="badge">Priority: {issue.priority}</span>
      {#if issue.epicName}
        <span class="badge">Epic: {issue.epicName}</span>
      {/if}
      {#if mode === "demo"}
        <span class="badge demo">Demo Mode</span>
      {/if}
    </div>
    <h1>{issue.summary}</h1>
    <div class="meta">
      <span>Assignee: <strong>{issue.assignee?.displayName ?? "Unassigned"}</strong></span>
      {#if issue.reporter}
        <span>Reporter: <strong>{issue.reporter.displayName}</strong></span>
      {/if}
    </div>
  </header>

  <div class="actions">
    <button
      class="primary"
      onclick={() =>
        postToExtension({
          type: "createBranch",
          issueKey: issue.key,
          summary: issue.summary,
          issueType: issue.issueType,
        })}
    >
      Create Git Branch
    </button>
    <button
      class="secondary"
      onclick={() => postToExtension({ type: "openExternal", url: issue.browseUrl })}
    >
      Open in Browser
    </button>
  </div>

  {#if availableTransitions.length > 0}
    <section class="section">
      <h3>Transition Status</h3>
      <div class="transition-controls">
        <div class="transition-picker">
          <SearchableSelect
            options={availableTransitions.map((t) => ({
              value: t.id,
              label: t.name,
              description: t.requiredFields.length > 0 ? "requires fields" : undefined,
            }))}
            value={selectedTransitionId}
            placeholder="Select target status…"
            ariaLabel="Select target status"
            onChange={(v) => {
              selectedTransitionId = v;
              fieldValues = {};
            }}
          />
        </div>

        <button class="primary" disabled={!canApplyTransition} onclick={applyTransition}>
          Apply Transition
        </button>
      </div>

      {#if activeTransition && activeTransition.requiredFields.length > 0}
        <div class="required-fields">
          {#each activeTransition.requiredFields as req (req.key)}
            <div class="field-row">
              <span>{req.name} *</span>
              {#if req.allowedValues && req.allowedValues.length > 0}
                <div class="field-control">
                  <SearchableSelect
                    options={req.allowedValues.map((val) => ({ value: val, label: val }))}
                    value={fieldValues[req.key] ?? ""}
                    placeholder={`Select ${req.name}…`}
                    ariaLabel={req.name}
                    onChange={(v) => {
                      fieldValues = { ...fieldValues, [req.key]: v };
                    }}
                  />
                </div>
              {:else}
                <input
                  type="text"
                  value={fieldValues[req.key] ?? ""}
                  oninput={(e) => {
                    fieldValues = {
                      ...fieldValues,
                      [req.key]: (e.currentTarget as HTMLInputElement).value,
                    };
                  }}
                  placeholder={`Enter ${req.name}`}
                />
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}

  <section class="section">
    <h3>Description</h3>
    <pre class="body">{issue.description || "No description provided."}</pre>
  </section>

  {#if issue.labels.length > 0}
    <section class="section">
      <h3>Labels</h3>
      <div class="labels">
        {#each issue.labels as label (label)}
          <span class="badge">{label}</span>
        {/each}
      </div>
    </section>
  {/if}

  <section class="section">
    <h3>Comments ({issue.comments?.length ?? 0})</h3>
    {#if issue.comments && issue.comments.length > 0}
      <ul class="comments">
        {#each issue.comments as c (c.id)}
          <li class="comment">
            <div class="comment-head">
              <strong>{c.author}</strong>
              <span class="muted">{new Date(c.created).toLocaleString()}</span>
            </div>
            <pre class="comment-body">{c.body}</pre>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="muted">No comments yet.</p>
    {/if}

    <div class="comment-form">
      <textarea
        rows="3"
        bind:value={commentText}
        placeholder="Add a Jira comment..."
      ></textarea>
      <button class="primary" disabled={!commentText.trim()} onclick={submitComment}>
        Post Comment
      </button>
    </div>
  </section>
</article>

<style>
  .nav-row {
    margin-bottom: 12px;
  }

  .header h1 {
    margin: 8px 0;
    font-size: 1.35rem;
    font-weight: 600;
  }

  .eyebrow,
  .meta,
  .actions,
  .transition-controls,
  .labels {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .key {
    font-family: var(--vscode-editor-font-family);
    font-weight: 700;
  }

  .badge {
    font-size: 0.8em;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }

  .badge.demo {
    opacity: 0.85;
  }

  .meta {
    font-size: 0.9em;
    opacity: 0.85;
    margin-bottom: 14px;
  }

  .actions {
    margin-bottom: 18px;
  }

  .transition-picker {
    min-width: 220px;
  }

  .field-control {
    min-width: 200px;
    flex: 1;
  }

  input[type="text"] {
    padding: 6px 8px;
    border-radius: 3px;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border));
    font-family: inherit;
    font-size: inherit;
  }

  .required-fields {
    margin-top: 10px;
    padding: 10px 12px;
    border-radius: 4px;
    background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-widget-border);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .field-row {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 0.9em;
  }

  .field-row span {
    min-width: 110px;
    font-weight: 600;
  }

  button {
    border: none;
    border-radius: 3px;
    padding: 6px 12px;
    cursor: pointer;
    font-family: inherit;
    font-size: inherit;
  }

  button:disabled {
    opacity: 0.45;
    cursor: default;
  }

  button.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }

  button.primary:hover:not(:disabled) {
    background: var(--vscode-button-hoverBackground);
  }

  button.secondary {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
  }

  button.secondary:hover:not(:disabled) {
    background: var(--vscode-button-secondaryHoverBackground);
  }

  .section {
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--vscode-widget-border);
  }

  .section h3 {
    margin: 0 0 8px;
    font-size: 0.95rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.8;
  }

  .body,
  .comment-body {
    white-space: pre-wrap;
    font-family: inherit;
    margin: 0;
  }

  .comments {
    list-style: none;
    padding: 0;
    margin: 0 0 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .comment {
    padding: 10px 12px;
    border-radius: 4px;
    background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-widget-border);
  }

  .comment-head {
    display: flex;
    justify-content: space-between;
    margin-bottom: 6px;
    font-size: 0.85em;
  }

  .muted {
    opacity: 0.7;
  }

  .comment-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
  }

  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 8px;
    border-radius: 3px;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border));
    font-family: inherit;
    font-size: inherit;
    resize: vertical;
  }
</style>
