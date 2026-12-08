<script lang="ts">
  import type { WorkbenchContext } from "../shared/protocol.js";
  import { postToExtension } from "./vscodeApi.js";

  /** "Where am I?" strip: active repo, branch, its Jira issue, PR and latest build. */
  let { context }: { context: WorkbenchContext | undefined } = $props();

  const buildClass = $derived(
    context?.build?.state === "Successful"
      ? "ok"
      : context?.build?.state === "Failed"
        ? "bad"
        : context?.build?.state === "InProgress" || context?.build?.state === "Queued"
          ? "busy"
          : "",
  );
</script>

{#if context}
  <nav class="strip" aria-label="Current branch">
    {#if context.restricted}
      <span class="item muted">Git context is off in Restricted Mode</span>
    {:else if !context.branchName}
      <span class="item muted">No Git repository open</span>
    {:else}
      <span class="item" title="Active repository and branch">
        <strong>{context.repo}</strong>{#if context.extraRepos > 0}<span class="muted"> +{context.extraRepos}</span>{/if}
        · {context.branchName}{#if context.detached} (detached){/if}{#if context.dirty}<span class="muted"> · uncommitted changes</span>{/if}
      </span>
      {#if context.jiraKey}
        <button class="item link" onclick={() => postToExtension({ type: "openLinkedIssue", issueKey: context.jiraKey! })}>
          {context.jiraKey}{#if context.issueStatus} · {context.issueStatus}{/if}
        </button>
      {/if}
      {#if context.pr}
        <button
          class="item link"
          onclick={() =>
            postToExtension({
              type: "openPr",
              projectKey: context.pr!.projectKey,
              repoSlug: context.pr!.repoSlug,
              prId: context.pr!.id,
            })}
        >
          PR #{context.pr.id}
        </button>
      {:else}
        <button class="item link" onclick={() => postToExtension({ type: "createPrFromBranch" })}>Create PR…</button>
      {/if}
      {#if context.build}
        <button
          class="item link"
          onclick={() => postToExtension({ type: "openBuild", resultKey: context.build!.resultKey })}
        >
          <span class="wb-pill {buildClass}">{context.build.state}</span> {context.build.resultKey}
        </button>
      {/if}
    {/if}
  </nav>
{/if}

<style>
  .strip {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    align-items: center;
    font-size: 0.92em;
    padding: 6px 10px;
    border-radius: 4px;
    background: var(--vscode-sideBar-background, rgba(128, 128, 128, 0.08));
  }

  .item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .link {
    background: transparent;
    border: none;
    color: var(--vscode-textLink-foreground);
    font: inherit;
    cursor: pointer;
    padding: 0;
  }

  .link:hover {
    text-decoration: underline;
  }

  .muted {
    opacity: 0.7;
  }
</style>
