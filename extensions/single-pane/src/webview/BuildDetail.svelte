<script lang="ts">
  import type { BambooBuildDetail, BambooBuildState } from "@team-ext/atlassian-core";
  import { Collapsible } from "@team-ext/ui";
  import { postToExtension } from "./vscodeApi.js";

  interface Props {
    mode: "demo" | "live";
    build: BambooBuildDetail;
    jobLogs: Record<string, string>;
    jobLogErrors: Record<string, string>;
  }

  let { mode, build, jobLogs, jobLogErrors }: Props = $props();
  let activeLogJobKey = $state<string | undefined>(undefined);
  let loadingLogKey = $state<string | undefined>(undefined);
  let logFilter = $state("");

  const isRunning = $derived(build.state === "InProgress" || build.state === "Queued");

  const activeLogText = $derived.by(() => {
    if (!activeLogJobKey) return undefined;
    return jobLogs[activeLogJobKey];
  });

  const filteredLogLines = $derived.by(() => {
    if (!activeLogText) return [];
    const lines = activeLogText.split(/\r?\n/);
    const q = logFilter.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((line) => line.toLowerCase().includes(q));
  });

  $effect(() => {
    if (
      activeLogJobKey &&
      loadingLogKey === activeLogJobKey &&
      (jobLogs[activeLogJobKey] !== undefined || jobLogErrors[activeLogJobKey] !== undefined)
    ) {
      loadingLogKey = undefined;
    }
  });

  function formatDuration(ms: number): string {
    if (ms <= 0) return "—";
    const totalSec = Math.round(ms / 1000);
    if (totalSec < 60) return `${totalSec}s`;
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}m ${sec}s`;
  }

  function stateClass(state: BambooBuildState): string {
    switch (state) {
      case "Successful":
        return "state-pass";
      case "Failed":
        return "state-fail";
      case "InProgress":
        return "state-run";
      case "Queued":
        return "state-queue";
      default:
        return "state-unknown";
    }
  }

  function requestJobLog(jobKey: string) {
    activeLogJobKey = jobKey;
    loadingLogKey = jobKey;
    logFilter = "";
    postToExtension({ type: "loadBuildJobLog", jobResultKey: jobKey });
  }
</script>

<article class="build-view">
  <header class="header">
    <div class="top-row">
      <div class="badges">
        <span class="state-badge {stateClass(build.state)}">{build.state}</span>
        <span class="key">{build.resultKey}</span>
        {#if mode === "demo"}
          <span class="pill demo">Demo</span>
        {/if}
      </div>

      <div class="actions">
        <button
          class="btn"
          onclick={() => postToExtension({ type: "refreshBuild", resultKey: build.resultKey })}
        >
          Refresh
        </button>
        {#if isRunning}
          <button
            class="btn danger"
            onclick={() => postToExtension({ type: "stopBuild", resultKey: build.resultKey })}
          >
            Stop Build
          </button>
        {:else}
          <button
            class="btn primary"
            onclick={() => postToExtension({ type: "triggerBuild", planKey: build.planKey })}
          >
            Re-run Build
          </button>
        {/if}
        <button
          class="btn"
          onclick={() => postToExtension({ type: "openExternal", url: build.browseUrl })}
        >
          Open in Bamboo
        </button>
      </div>
    </div>

    <h1>{build.planName} #{build.buildNumber}</h1>
    <p class="reason">{build.buildReason}</p>

    <dl class="meta-grid">
      <div>
        <dt>Branch</dt>
        <dd><code>{build.branchName}</code></dd>
      </div>
      <div>
        <dt>Duration</dt>
        <dd>{formatDuration(build.durationMs)}</dd>
      </div>
      <div>
        <dt>Tests</dt>
        <dd>
          <span class="test-pass">{build.successfulTestCount} passed</span>
          {#if build.failedTestCount > 0}
            · <span class="test-fail">{build.failedTestCount} failed</span>
          {/if}
          {#if build.skippedTestCount > 0}
            · <span class="test-skip">{build.skippedTestCount} skipped</span>
          {/if}
        </dd>
      </div>
      {#if build.vcsRevisionKey}
        <div>
          <dt>Commit</dt>
          <dd><code>{build.vcsRevisionKey.slice(0, 10)}</code></dd>
        </div>
      {/if}
    </dl>

    {#if build.linkedJiraKeys.length > 0}
      <div class="linked-jira">
        <span class="linked-label">Linked Jira:</span>
        {#each build.linkedJiraKeys as jiraKey (jiraKey)}
          <button
            class="jira-chip"
            onclick={() => postToExtension({ type: "openLinkedIssue", issueKey: jiraKey })}
          >
            {jiraKey}
          </button>
        {/each}
      </div>
    {/if}
  </header>

  <section class="stages">
    <h2>Stages &amp; Jobs</h2>

    {#if build.stages.length === 0}
      <p class="muted">No stage breakdown available for this build yet.</p>
    {:else}
      <div class="stage-list">
        {#each build.stages as stage (stage.name)}
          <Collapsible
            title={stage.name}
            badge={stage.state}
            meta={`${stage.jobs.length} job${stage.jobs.length === 1 ? "" : "s"}`}
            open={stage.state === "Failed" || stage.state === "InProgress" || build.stages.length <= 3}
          >
            <div class="job-list">
              {#each stage.jobs as job (job.key)}
                <div class="job-card {activeLogJobKey === job.key ? 'selected' : ''}">
                  <div class="job-row">
                    <div class="job-info">
                      <span class="dot {stateClass(job.state)}"></span>
                      <span class="job-name">{job.name}</span>
                      <span class="job-meta">
                        {formatDuration(job.durationMs)}
                        {#if job.successfulTestCount + job.failedTestCount > 0}
                          · {job.successfulTestCount}✓
                          {#if job.failedTestCount > 0}
                            <span class="test-fail">{job.failedTestCount}✗</span>
                          {/if}
                        {/if}
                      </span>
                    </div>

                    <button class="btn small" onclick={() => requestJobLog(job.key)}>
                      {loadingLogKey === job.key ? "Loading…" : "View Log"}
                    </button>
                  </div>

                  {#if job.failedTests.length > 0}
                    <div class="failed-tests">
                      <div class="failed-heading">Failed Tests ({job.failedTests.length})</div>
                      {#each job.failedTests as test (`${test.className}.${test.methodName}`)}
                        <Collapsible
                          title={test.methodName}
                          meta={`${test.className} · ${test.durationMs}ms`}
                          open={job.failedTests.length <= 3}
                        >
                          <pre class="stacktrace">{test.errorMessage}</pre>
                        </Collapsible>
                      {/each}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          </Collapsible>
        {/each}
      </div>
    {/if}
  </section>

  {#if activeLogJobKey}
    <section class="log-viewer">
      <div class="log-header">
        <div>
          <h2>Build Log — <code>{activeLogJobKey}</code></h2>
        </div>
        <div class="log-controls">
          <input
            type="search"
            class="log-filter"
            placeholder="Filter log lines (e.g. WARN, Failed)..."
            bind:value={logFilter}
          />
          <button
            class="btn small"
            onclick={() => activeLogJobKey && requestJobLog(activeLogJobKey)}
          >
            Reload
          </button>
          <button class="btn small" onclick={() => (activeLogJobKey = undefined)}>Close</button>
        </div>
      </div>

      {#if loadingLogKey === activeLogJobKey && !activeLogText}
        <p class="muted">Fetching job log from Bamboo…</p>
      {:else if filteredLogLines.length === 0}
        <p class="muted">No log lines match the current filter.</p>
      {:else}
        <pre class="log-output">{filteredLogLines.join("\n")}</pre>
      {/if}
    </section>
  {/if}
</article>

<style>
  .build-view {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .header {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
  }

  .top-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .badges {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .state-badge {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
  }

  .state-pass {
    background: rgba(56, 161, 105, 0.22);
    color: var(--vscode-testing-iconPassed, #73c991);
  }

  .state-fail {
    background: rgba(244, 71, 71, 0.22);
    color: var(--vscode-testing-iconFailed, #f48771);
  }

  .state-run {
    background: rgba(229, 192, 123, 0.22);
    color: var(--vscode-charts-yellow, #e5c07b);
  }

  .state-queue {
    background: rgba(97, 175, 239, 0.22);
    color: var(--vscode-charts-blue, #75beff);
  }

  .state-unknown {
    background: rgba(128, 128, 128, 0.22);
  }

  .key {
    font-family: var(--vscode-editor-font-family);
    font-size: 12px;
    opacity: 0.85;
  }

  .pill.demo {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 3px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }

  .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  h1 {
    margin: 0;
    font-size: 19px;
    font-weight: 600;
  }

  h2 {
    margin: 0 0 10px;
    font-size: 14px;
    font-weight: 600;
  }

  .reason {
    margin: 0;
    opacity: 0.85;
  }

  .meta-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 10px;
    margin: 4px 0 0;
  }

  .meta-grid dt {
    font-size: 11px;
    text-transform: uppercase;
    opacity: 0.65;
  }

  .meta-grid dd {
    margin: 2px 0 0;
    font-size: 13px;
  }

  .test-pass {
    color: var(--vscode-testing-iconPassed, #73c991);
  }

  .test-fail {
    color: var(--vscode-testing-iconFailed, #f48771);
    font-weight: 600;
  }

  .test-skip {
    opacity: 0.75;
  }

  .linked-jira {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .linked-label {
    font-size: 12px;
    opacity: 0.75;
  }

  .jira-chip {
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    border: none;
    border-radius: 3px;
    padding: 2px 8px;
    font-size: 12px;
    cursor: pointer;
  }

  .jira-chip:hover {
    opacity: 0.9;
  }

  .stage-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .job-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 6px;
  }

  .job-card {
    border: 1px solid var(--vscode-widget-border, rgba(128, 128, 128, 0.25));
    border-radius: 4px;
    padding: 10px 12px;
    background: var(--vscode-sideBar-background, rgba(128, 128, 128, 0.06));
  }

  .job-card.selected {
    border-color: var(--vscode-focusBorder);
  }

  .job-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .job-info {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    display: inline-block;
  }

  .dot.state-pass {
    background: var(--vscode-testing-iconPassed, #73c991);
  }

  .dot.state-fail {
    background: var(--vscode-testing-iconFailed, #f48771);
  }

  .dot.state-run {
    background: var(--vscode-charts-yellow, #e5c07b);
  }

  .dot.state-queue {
    background: var(--vscode-charts-blue, #75beff);
  }

  .job-name {
    font-weight: 600;
  }

  .job-meta {
    font-size: 12px;
    opacity: 0.8;
  }

  .failed-tests {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .failed-heading {
    font-size: 12px;
    font-weight: 600;
    color: var(--vscode-testing-iconFailed, #f48771);
  }

  .stacktrace {
    margin: 6px 0 0;
    padding: 10px;
    border-radius: 4px;
    background: var(--vscode-textCodeBlock-background, rgba(0, 0, 0, 0.25));
    font-family: var(--vscode-editor-font-family);
    font-size: 12px;
    overflow-x: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .log-viewer {
    border-top: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
    padding-top: 14px;
  }

  .log-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }

  .log-header h2 {
    margin: 0;
  }

  .log-controls {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .log-filter {
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 3px;
    padding: 4px 8px;
    font-size: 12px;
    min-width: 220px;
  }

  .log-output {
    margin: 0;
    padding: 12px;
    max-height: 360px;
    overflow: auto;
    border-radius: 4px;
    background: var(--vscode-terminal-background, var(--vscode-textCodeBlock-background, #111));
    font-family: var(--vscode-editor-font-family);
    font-size: 12px;
    line-height: 1.45;
    white-space: pre;
  }

  .btn {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: none;
    border-radius: 3px;
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
  }

  .btn:hover {
    background: var(--vscode-button-secondaryHoverBackground);
  }

  .btn.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }

  .btn.primary:hover {
    background: var(--vscode-button-hoverBackground);
  }

  .btn.danger {
    background: var(--vscode-inputValidation-errorBackground, rgba(244, 71, 71, 0.25));
    color: var(--vscode-testing-iconFailed, #f48771);
    border: 1px solid var(--vscode-inputValidation-errorBorder, #f44747);
  }

  .btn.small {
    padding: 3px 8px;
  }

  .muted {
    opacity: 0.75;
    font-size: 13px;
  }
</style>
