<script lang="ts">
  import { ToggleGroup } from "bits-ui";
  import type { SegmentedOption } from "./types.js";

  interface Props {
    options: SegmentedOption[];
    value: string;
    ariaLabel?: string;
    onChange: (value: string) => void;
  }

  let { options, value, ariaLabel = "View mode", onChange }: Props = $props();
</script>

<ToggleGroup.Root
  type="single"
  {value}
  onValueChange={(next) => {
    if (next) onChange(next);
  }}
  aria-label={ariaLabel}
  class="ui-segmented"
>
  {#each options as opt (opt.value)}
    <ToggleGroup.Item value={opt.value} class="ui-seg-item">
      {opt.label}
    </ToggleGroup.Item>
  {/each}
</ToggleGroup.Root>

<style>
  :global(.ui-segmented) {
    display: inline-flex;
    border: 1px solid var(--vscode-widget-border);
    border-radius: 4px;
    overflow: hidden;
  }

  :global(.ui-seg-item) {
    border: none;
    border-radius: 0;
    padding: 5px 10px;
    background: var(--vscode-editorWidget-background);
    color: var(--vscode-foreground);
    font-family: inherit;
    font-size: 0.88em;
    cursor: pointer;
  }

  :global(.ui-seg-item:hover) {
    background: var(--vscode-list-hoverBackground);
  }

  :global(.ui-seg-item[data-state="on"]) {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    font-weight: 600;
  }
</style>
