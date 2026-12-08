<script lang="ts">
  import type { BitbucketPullRequest } from "@team-ext/atlassian-core";
  import type { PrsSectionData, SectionState } from "../shared/protocol.js";
  import SectionStatus from "./SectionStatus.svelte";
  import { postToExtension } from "./vscodeApi.js";
  import { timeAgo } from "./workbenchState.js";

  let { section, selectedKey }: { section: SectionState<PrsSectionData> | undefined; selectedKey?: string } = $props();

  let query = $state("");

  function matches(pr: BitbucketPullRequest): boolean {
    const q = query.trim().toLowerCase();
    return !q || `#${pr.id} ${pr.title} ${pr.repoSlug} ${pr.authorDisplayName} ${pr.sourceBranch}`.toLowerCase().includes(q);
  }

  const groups = $derived([
    { label: "Awaiting my review", prs: (section?.data?.toReview ?? []).filter(matches) },
    { label: "My open pull requests", prs: (section?.data?.mine ?? []).filter(matches) },
  ]);

  function reviewSummary(pr: BitbucketPullRequest): { text: string; cls: string } {
    if (pr.reviewers.some((r) => r.status === "NEEDS_WORK")) return { text: "Needs work", cls: "bad" };
    if (pr.reviewers.length === 0) return { text: "No reviewers", cls: "" };
    const approved = pr.reviewers.filter((r) => r.status === "APPROVED").length;
    if (approved === pr.reviewers.length) return { text: "Approved", cls: "ok" };
    return { text: `${approved}/${pr.reviewers.length} approved`, cls: "busy" };
  }
</script>

<div class="wb-toolbar">
  <input type="search" placeholder="Filter pull requests" aria-label="Filter pull requests" bind:value={query} />
  <span class="wb-spacer"></span>
  <button class="wb-btn" onclick={() => postToExtension({ type: "createPrFromBranch" })}>+ PR from current branch</button>
  <button class="wb-btn" onclick={() => postToExtension({ type: "workbenchLoad", section: "prs", force: true })}>
    Refresh
  </button>
</div>

<SectionStatus {section} name="prs" label="pull requests" />

{#if section?.data}
  {#each groups as group (group.label)}
    <h3 class="wb-group">{group.label} · {group.prs.length}</h3>
    {#if group.prs.length === 0}
      <p class="wb-empty">None.</p>
    {/if}
    <div class="wb-rows">
      {#each group.prs as pr (`${pr.projectKey}/${pr.repoSlug}#${pr.id}`)}
        {@const review = reviewSummary(pr)}
        <button
          class="wb-row"
          class:selected={selectedKey === `pr:${pr.projectKey}/${pr.repoSlug}#${pr.id}`}
          onclick={() => postToExtension({ type: "openPr", projectKey: pr.projectKey, repoSlug: pr.repoSlug, prId: pr.id })}
        >
          <span class="wb-pill {review.cls}">{review.text}</span>
          <span class="wb-title"><span class="wb-key">#{pr.id}</span>{pr.title}</span>
          <span class="wb-meta">
            {pr.projectKey}/{pr.repoSlug} · {pr.authorDisplayName} · {pr.commentCount} 💬 · {timeAgo(pr.updatedDate)}
          </span>
        </button>
      {/each}
    </div>
  {/each}
{/if}
