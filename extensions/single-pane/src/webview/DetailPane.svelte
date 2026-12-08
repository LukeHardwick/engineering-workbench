<script lang="ts">
  import BuildDetail from "./BuildDetail.svelte";
  import CreateIssue from "./CreateIssue.svelte";
  import IssueDetail from "./IssueDetail.svelte";
  import PrDetail from "./PrDetail.svelte";
  import type { DetailState } from "./workbenchState.js";

  let { detail }: { detail: DetailState } = $props();
</script>

{#if detail.kind === "issue"}
  {#key detail.issue.key}
    <IssueDetail
      mode={detail.mode}
      issue={detail.issue}
      transitions={detail.transitions}
      canReturnToBoard={detail.canReturnToBoard}
    />
  {/key}
{:else if detail.kind === "pr"}
  {#key `${detail.pr.projectKey}/${detail.pr.repoSlug}#${detail.pr.id}`}
    <PrDetail
      mode={detail.mode}
      pr={detail.pr}
      currentUsername={detail.currentUsername}
      hasLocalRepo={detail.hasLocalRepo ?? false}
    />
  {/key}
{:else if detail.kind === "build"}
  {#key detail.build.resultKey}
    <BuildDetail mode={detail.mode} build={detail.build} jobLogs={detail.jobLogs} jobLogErrors={detail.jobLogErrors} />
  {/key}
{:else if detail.kind === "createIssue"}
  {#key detail.sessionId}
    <CreateIssue
      mode={detail.mode}
      projects={detail.projects}
      selectedProjectKey={detail.selectedProjectKey}
      issueTypes={detail.issueTypes}
      selectedIssueTypeId={detail.selectedIssueTypeId}
      createFields={detail.createFields}
      pinnedCreateFields={detail.pinnedCreateFields}
      jiraBaseUrl={detail.jiraBaseUrl}
      existingIssues={detail.existingIssues}
      epics={detail.epics}
      canReturnToBoard={detail.canReturnToBoard}
    />
  {/key}
{/if}
