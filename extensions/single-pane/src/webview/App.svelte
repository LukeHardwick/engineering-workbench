<script lang="ts">
  import { onMount } from "svelte";
  import type { ExtensionToWebviewMessage } from "../shared/protocol.js";
  import { emptyWorkbenchState, type DetailState, type WorkbenchState, type WorkbenchTab } from "./workbenchState.js";
  import Workbench from "./Workbench.svelte";
  import { getVsCodeApi, postToExtension } from "./vscodeApi.js";

  const vscode = getVsCodeApi();

  function restore(): WorkbenchState {
    const saved = vscode.getState<WorkbenchState>();
    // Older saved state (from the separate detail panel) has a different shape: start fresh.
    return saved && "tab" in saved && "sections" in saved ? saved : emptyWorkbenchState();
  }

  // $state.raw: payloads are replaced wholesale, so skip deep proxying.
  let wb = $state.raw<WorkbenchState>(restore());
  let banner = $state.raw<{ level: "info" | "error"; text: string } | undefined>(undefined);

  function update(next: Partial<WorkbenchState>) {
    wb = { ...wb, ...next };
    vscode.setState(wb);
  }

  function showDetail(detail: DetailState) {
    banner = undefined;
    // Details open beside lists; from the Board tab they open beside the board too.
    update({ detail });
  }

  function onMessage(event: MessageEvent<ExtensionToWebviewMessage>) {
    const msg = event.data;
    switch (msg.type) {
      case "showWorkbench":
      case "inboxUpdated":
        update({ mode: msg.mode, inbox: msg.inbox });
        break;
      case "workbenchIssues":
        update({ sections: { ...wb.sections, issues: msg.state } });
        break;
      case "workbenchPrs":
        update({ sections: { ...wb.sections, prs: msg.state } });
        break;
      case "workbenchBuilds":
        update({ sections: { ...wb.sections, builds: msg.state } });
        break;
      case "workbenchContext":
        update({ context: msg.context });
        break;
      case "showIssue":
        showDetail({
          kind: "issue",
          mode: msg.mode,
          issue: msg.issue,
          transitions: msg.transitions,
          canReturnToBoard: msg.canReturnToBoard,
        });
        break;
      case "showPr":
        showDetail({
          kind: "pr",
          mode: msg.mode,
          pr: msg.pr,
          currentUsername: msg.currentUsername,
          hasLocalRepo: msg.hasLocalRepo,
        });
        break;
      case "showBuild": {
        const same = wb.detail?.kind === "build" && wb.detail.build.resultKey === msg.build.resultKey;
        showDetail({
          kind: "build",
          mode: msg.mode,
          build: msg.build,
          jobLogs: same && wb.detail?.kind === "build" ? wb.detail.jobLogs : {},
          jobLogErrors: same && wb.detail?.kind === "build" ? wb.detail.jobLogErrors : {},
        });
        break;
      }
      case "buildJobLogLoaded":
        if (wb.detail?.kind === "build") {
          const jobLogErrors = { ...wb.detail.jobLogErrors };
          delete jobLogErrors[msg.jobResultKey];
          update({ detail: { ...wb.detail, jobLogs: { ...wb.detail.jobLogs, [msg.jobResultKey]: msg.log }, jobLogErrors } });
        }
        break;
      case "buildJobLogFailed":
        if (wb.detail?.kind === "build") {
          update({
            detail: { ...wb.detail, jobLogErrors: { ...wb.detail.jobLogErrors, [msg.jobResultKey]: msg.error } },
          });
        }
        break;
      case "showBoard":
        banner = undefined;
        update({
          tab: "board",
          board: {
            mode: msg.mode,
            boards: msg.boards,
            boardData: msg.boardData,
            currentUsername: msg.currentUsername,
          },
        });
        break;
      case "showCreateIssue":
        showDetail({
          kind: "createIssue",
          sessionId: msg.sessionId,
          mode: msg.mode,
          projects: msg.projects,
          selectedProjectKey: msg.selectedProjectKey,
          issueTypes: msg.issueTypes,
          selectedIssueTypeId: msg.selectedIssueTypeId,
          createFields: msg.createFields,
          pinnedCreateFields: msg.pinnedCreateFields,
          jiraBaseUrl: msg.jiraBaseUrl,
          existingIssues: msg.existingIssues,
          epics: msg.epics,
          canReturnToBoard: msg.canReturnToBoard,
        });
        break;
      case "issueTypesLoaded":
        if (wb.detail?.kind === "createIssue") {
          update({
            detail: {
              ...wb.detail,
              selectedProjectKey: msg.projectKey,
              issueTypes: msg.issueTypes,
              selectedIssueTypeId: msg.selectedIssueTypeId,
              createFields: msg.createFields,
            },
          });
        }
        break;
      case "issueTypeFieldsLoaded":
        if (wb.detail?.kind === "createIssue") {
          update({ detail: { ...wb.detail, selectedIssueTypeId: msg.issueTypeId, createFields: msg.createFields } });
        }
        break;
      case "statusBanner":
        banner = { level: msg.level, text: msg.text };
        break;
    }
  }

  function selectTab(tab: WorkbenchTab) {
    update({ tab });
    if (tab === "board" && !wb.board) postToExtension({ type: "openBoard" });
  }

  onMount(() => {
    window.addEventListener("message", onMessage);
    postToExtension({ type: "ready" });
    return () => window.removeEventListener("message", onMessage);
  });
</script>

<main class="shell">
  {#if banner}
    <div class="banner {banner.level}" role="status">
      <span>{banner.text}</span>
      <button class="dismiss" onclick={() => (banner = undefined)} aria-label="Dismiss">×</button>
    </div>
  {/if}

  <Workbench state={wb} onSelectTab={selectTab} onCloseDetail={() => update({ detail: undefined })} />
</main>

<style>
  :global(body) {
    margin: 0;
    padding: 0;
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    line-height: 1.5;
  }

  .shell {
    max-width: 1800px;
    margin: 0 auto;
    padding: 12px 16px 24px;
  }

  .banner {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 12px;
    margin-bottom: 12px;
    border-radius: 4px;
    border: 1px solid var(--vscode-widget-border);
  }

  .banner.info {
    background: var(--vscode-editorInfo-background, rgba(55, 148, 255, 0.14));
  }

  .banner.error {
    background: var(--vscode-inputValidation-errorBackground, rgba(244, 71, 71, 0.16));
    border-color: var(--vscode-inputValidation-errorBorder, #f44747);
  }

  .dismiss {
    background: transparent;
    border: none;
    color: inherit;
    font-size: 16px;
    cursor: pointer;
    padding: 0 4px;
  }
</style>
