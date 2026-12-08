<script lang="ts">
  import type { SectionState, WorkbenchSection } from "../shared/protocol.js";
  import { postToExtension } from "./vscodeApi.js";
  import { timeAgo } from "./workbenchState.js";

  /** Loading / error / offline banner shared by the list tabs. */
  let { section, name, label }: { section: SectionState<unknown> | undefined; name: WorkbenchSection; label: string } =
    $props();
</script>

{#if !section}
  <p class="wb-empty">Loading {label}…</p>
{:else if section.offline}
  <div class="wb-offline" role="status">
    <span>
      <strong>Offline (Cached)</strong> · showing data from {timeAgo(section.offline.updatedAt)} ·
      {section.offline.error}
    </span>
    <button class="wb-btn" onclick={() => postToExtension({ type: "workbenchLoad", section: name, force: true })}>
      Retry
    </button>
  </div>
{:else if section.error && !section.data}
  <div class="wb-error" role="alert">
    Couldn't load {label}: {section.error}
    <button class="wb-btn" onclick={() => postToExtension({ type: "workbenchLoad", section: name, force: true })}>
      Retry
    </button>
  </div>
{/if}
