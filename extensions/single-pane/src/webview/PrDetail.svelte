<script lang="ts">
  import type {
    BitbucketCommentSeverity,
    BitbucketPrFileChange,
    BitbucketPullRequest,
    BitbucketReviewStatus,
  } from "@team-ext/atlassian-core";
  import { postToExtension } from "./vscodeApi.js";

  interface Props {
    mode: "demo" | "live";
    pr: BitbucketPullRequest;
    currentUsername: string;
    hasLocalRepo?: boolean;
  }

  let { mode, pr, currentUsername, hasLocalRepo = false }: Props = $props();
  let commentText = $state("");

  const approvedCount = $derived(pr.reviewers.filter((r) => r.status === "APPROVED").length);
  const myReviewStatus = $derived<BitbucketReviewStatus>(
    pr.reviewers.find((r) => r.username.toLowerCase() === currentUsername.toLowerCase())?.status ??
      "UNAPPROVED",
  );

  function toggleReviewStatus(target: "APPROVED" | "NEEDS_WORK") {
    const nextStatus: BitbucketReviewStatus = myReviewStatus === target ? "UNAPPROVED" : target;
    postToExtension({
      type: "setPrReviewStatus",
      projectKey: pr.projectKey,
      repoSlug: pr.repoSlug,
      prId: pr.id,
      status: nextStatus,
    });
  }

  function openDiff(file: BitbucketPrFileChange) {
    postToExtension({
      type: "openPrFileDiff",
      projectKey: pr.projectKey,
      repoSlug: pr.repoSlug,
      prId: pr.id,
      filePath: file.path,
      srcPath: file.srcPath,
      changeType: file.changeType,
      baseRef: pr.toCommit ?? pr.targetBranch,
      headRef: pr.fromCommit ?? pr.sourceBranch,
    });
  }

  function openLocalFile(file: BitbucketPrFileChange) {
    postToExtension({
      type: "openPrLocalFile",
      projectKey: pr.projectKey,
      repoSlug: pr.repoSlug,
      filePath: file.path,
    });
  }

  function submitComment(severity: BitbucketCommentSeverity = "NORMAL") {
    const trimmed = commentText.trim();
    if (!trimmed) return;
    postToExtension({
      type: "addPrComment",
      projectKey: pr.projectKey,
      repoSlug: pr.repoSlug,
      prId: pr.id,
      text: trimmed,
      severity,
    });
    commentText = "";
  }
</script>

<article class="card">
  <header class="header">
    <div class="eyebrow">
      <span class="repo">{pr.projectKey}/{pr.repoSlug} #{pr.id}</span>
      <span class="badge">{pr.state}</span>
      <span class="badge">{approvedCount}/{pr.reviewers.length} Approved</span>
      {#if mode === "demo"}
        <span class="badge">Demo Mode</span>
      {/if}
    </div>
    <h1>{pr.title}</h1>
    <div class="meta">
      <span>Author: <strong>{pr.authorDisplayName}</strong></span>
      <span class="branches"><code>{pr.sourceBranch}</code> → <code>{pr.targetBranch}</code></span>
    </div>
  </header>

  <div class="actions">
    <button
      class={myReviewStatus === "APPROVED" ? "active-approved" : "primary"}
      onclick={() => toggleReviewStatus("APPROVED")}
    >
      {myReviewStatus === "APPROVED" ? "Approved ✓ (Click to Unapprove)" : "Approve"}
    </button>
    <button
      class={myReviewStatus === "NEEDS_WORK" ? "active-needswork" : "secondary"}
      onclick={() => toggleReviewStatus("NEEDS_WORK")}
    >
      {myReviewStatus === "NEEDS_WORK" ? "Needs Work (Click to Clear)" : "Needs Work"}
    </button>
    <button
      class="secondary"
      onclick={() => postToExtension({ type: "openExternal", url: pr.browseUrl })}
    >
      Open in Bitbucket
    </button>
  </div>

  {#if pr.linkedJiraKeys.length > 0}
    <section class="section">
      <h3>Linked Jira Issues</h3>
      <div class="chips">
        {#each pr.linkedJiraKeys as key (key)}
          <button
            class="secondary"
            onclick={() => postToExtension({ type: "openLinkedIssue", issueKey: key })}
          >
            {key}
          </button>
        {/each}
      </div>
    </section>
  {/if}

  {#if pr.changedFiles && pr.changedFiles.length > 0}
    <section class="section">
      <h3>Changed Files ({pr.changedFiles.length}) — Zero-Clone Diff</h3>
      <ul class="files">
        {#each pr.changedFiles as file (file.path)}
          <li class="file-item">
            <button class="file-row" onclick={() => openDiff(file)}>
              <span class="change-badge change-{file.changeType.toLowerCase()}">
                {file.changeType}
              </span>
              <code class="file-path">{file.path}</code>
              <span class="diff-hint">Open Diff →</span>
            </button>
            {#if hasLocalRepo && file.changeType !== "DELETE"}
              <button
                class="secondary local-btn"
                title="Open local workspace file"
                onclick={() => openLocalFile(file)}
              >
                Open Local
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section class="section">
    <h3>Reviewers</h3>
    <ul class="reviewers">
      {#each pr.reviewers as r (r.username)}
        <li>
          <span>{r.displayName}</span>
          <span class="status status-{r.status.toLowerCase()}">{r.status}</span>
        </li>
      {/each}
    </ul>
  </section>

  <section class="section">
    <h3>Description</h3>
    <pre class="body">{pr.description || "No description provided."}</pre>
  </section>

  <section class="section">
    <h3>Comments ({pr.comments?.length ?? pr.commentCount})</h3>
    {#if pr.comments && pr.comments.length > 0}
      <ul class="comments">
        {#each pr.comments as c (c.id)}
          <li class="comment {c.severity === 'BLOCKER' ? 'comment-task' : ''}">
            <div class="comment-head">
              <div class="comment-author-row">
                <strong>{c.author}</strong>
                {#if c.severity === "BLOCKER"}
                  <span class="kind-badge kind-task">
                    Task{c.state ? ` (${c.state})` : ""}
                  </span>
                {:else}
                  <span class="kind-badge kind-comment">Comment</span>
                {/if}
              </div>
              <span class="muted">{new Date(c.createdDate).toLocaleString()}</span>
            </div>
            {#if c.filePath}
              <div class="anchor">
                <code>{c.filePath}{c.line ? `:${c.line}` : ""}</code>
              </div>
            {/if}
            <pre class="comment-body">{c.text}</pre>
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
        placeholder="Add a pull request comment or blocker task..."
      ></textarea>
      <div class="comment-actions">
        <button
          class="primary"
          disabled={!commentText.trim()}
          onclick={() => submitComment("NORMAL")}
        >
          Post Comment
        </button>
        <button
          class="secondary"
          disabled={!commentText.trim()}
          onclick={() => submitComment("BLOCKER")}
        >
          Post as Task
        </button>
      </div>
    </div>
  </section>
</article>

<style>
  .header h1 {
    margin: 8px 0;
    font-size: 1.35rem;
    font-weight: 600;
  }

  .eyebrow,
  .meta,
  .actions,
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .repo {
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

  .meta {
    font-size: 0.9em;
    opacity: 0.85;
    margin-bottom: 14px;
  }

  .actions {
    margin-bottom: 18px;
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

  button.active-approved {
    background: var(--vscode-testing-iconPassed, #2e7d32);
    color: #ffffff;
    font-weight: 600;
  }

  button.active-needswork {
    background: var(--vscode-editorWarning-foreground, #cca700);
    color: #1e1e1e;
    font-weight: 600;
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

  .files {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .file-item {
    display: flex;
    align-items: stretch;
    gap: 6px;
  }

  .file-row {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 10px;
    border-radius: 4px;
    background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-widget-border);
    color: var(--vscode-foreground);
    text-align: left;
  }

  .local-btn {
    white-space: nowrap;
    font-size: 0.84em;
    padding: 6px 10px;
  }

  .file-row:hover {
    border-color: var(--vscode-focusBorder, #007fd4);
    background: var(--vscode-list-hoverBackground);
  }

  .change-badge {
    font-size: 0.72em;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 3px;
    min-width: 48px;
    text-align: center;
  }

  .change-add {
    background: rgba(115, 201, 145, 0.2);
    color: var(--vscode-testing-iconPassed, #73c991);
  }

  .change-modify {
    background: rgba(55, 148, 255, 0.2);
    color: var(--vscode-textLink-foreground, #3794ff);
  }

  .change-delete {
    background: rgba(244, 135, 113, 0.2);
    color: var(--vscode-editorError-foreground, #f48771);
  }

  .change-move {
    background: rgba(204, 167, 0, 0.2);
    color: var(--vscode-editorWarning-foreground, #cca700);
  }

  .file-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .diff-hint {
    margin-left: auto;
    font-size: 0.82em;
    opacity: 0.75;
    white-space: nowrap;
  }

  .reviewers {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .reviewers li {
    display: flex;
    justify-content: space-between;
    padding: 6px 10px;
    border-radius: 4px;
    background: var(--vscode-editorWidget-background);
  }

  .status {
    font-size: 0.82em;
    font-weight: 600;
  }

  .status-approved {
    color: var(--vscode-testing-iconPassed, #73c991);
  }

  .status-needs_work {
    color: var(--vscode-editorWarning-foreground, #cca700);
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

  .comment-task {
    border-left: 3px solid var(--vscode-editorWarning-foreground, #cca700);
  }

  .comment-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 6px;
    font-size: 0.85em;
  }

  .comment-author-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .kind-badge {
    font-size: 0.78em;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
  }

  .kind-task {
    background: rgba(204, 167, 0, 0.22);
    color: var(--vscode-editorWarning-foreground, #cca700);
  }

  .kind-comment {
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    opacity: 0.75;
  }

  .comment-actions {
    display: flex;
    gap: 8px;
  }

  .anchor {
    font-size: 0.85em;
    margin-bottom: 6px;
    opacity: 0.85;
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
