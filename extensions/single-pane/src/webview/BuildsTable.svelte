<script lang="ts">
  import type { BambooBuildSummary } from "@team-ext/atlassian-core";
  import type { BuildsSectionData, SectionState } from "../shared/protocol.js";
  import SectionStatus from "./SectionStatus.svelte";
  import { postToExtension } from "./vscodeApi.js";
  import { timeAgo } from "./workbenchState.js";

  let { section, selectedKey }: { section: SectionState<BuildsSectionData> | undefined; selectedKey?: string } =
    $props();

  let failedOnly = $state(false);

  const data = $derived(section?.data);
  const recent = $derived((data?.recent ?? []).filter((b) => !failedOnly || b.state === "Failed"));

  function stateClass(b: BambooBuildSummary): string {
    return b.state === "Successful" ? "ok" : b.state === "Failed" ? "bad" : b.state === "InProgress" || b.state === "Queued" ? "busy" : "";
  }

  function when(b: BambooBuildSummary): string {
    const t = Date.parse(b.completedAt ?? b.startedAt ?? "");
    return Number.isNaN(t) ? "" : timeAgo(t);
  }
</script>

{#snippet row(b: BambooBuildSummary)}
  <button
    class="wb-row"
    class:selected={selectedKey === `build:${b.resultKey}`}
    onclick={() => postToExtension({ type: "openBuild", resultKey: b.resultKey })}
  >
    <span class="wb-pill {stateClass(b)}">{b.state}</span>
    <span class="wb-title"><span class="wb-key">{b.resultKey}</span>{b.planName} · {b.branchName}</span>
    <span class="wb-meta">
      {#if b.failedTestCount > 0}{b.failedTestCount} failed tests · {/if}{when(b)}
    </span>
  </button>
{/snippet}

<div class="wb-toolbar">
  <label><input type="checkbox" bind:checked={failedOnly} /> Failed only</label>
  {#if data && data.pinnedPlans.length > 0}
    <span class="wb-meta">Pinned plans: {data.pinnedPlans.join(", ")}</span>
  {/if}
  <span class="wb-spacer"></span>
  <button class="wb-btn" onclick={() => postToExtension({ type: "workbenchLoad", section: "builds", force: true })}>
    Refresh
  </button>
</div>

<SectionStatus {section} name="builds" label="Bamboo builds" />

{#if data}
  {#if data.branch}
    <h3 class="wb-group">Current branch · {data.branch.branchName}</h3>
    {#if data.branch.build}
      <div class="wb-rows">{@render row(data.branch.build)}</div>
    {:else}
      <p class="wb-empty">No Bamboo build found for this branch.</p>
    {/if}
  {/if}
  <h3 class="wb-group">Recent builds · {recent.length}</h3>
  {#if recent.length === 0}
    <p class="wb-empty">{failedOnly ? "No failed builds." : "No recent builds."}</p>
  {/if}
  <div class="wb-rows">
    {#each recent as b (b.resultKey)}
      {@render row(b)}
    {/each}
  </div>
{/if}
