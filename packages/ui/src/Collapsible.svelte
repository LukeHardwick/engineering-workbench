<script lang="ts">
  import { Collapsible } from "bits-ui";
  import type { Snippet } from "svelte";

  interface Props {
    open?: boolean;
    title: string;
    badge?: string;
    meta?: string;
    children: Snippet;
  }

  let { open = $bindable(true), title, badge, meta, children }: Props = $props();
</script>

<Collapsible.Root bind:open class="ui-collapsible">
  <Collapsible.Trigger class="ui-collapsible-trigger">
    <span class="chevron">{open ? "▾" : "▸"}</span>
    <span class="title">{title}</span>
    {#if badge}
      <span class="badge">{badge}</span>
    {/if}
    {#if meta}
      <span class="meta">{meta}</span>
    {/if}
  </Collapsible.Trigger>

  <Collapsible.Content class="ui-collapsible-content">
    {@render children()}
  </Collapsible.Content>
</Collapsible.Root>

<style>
  :global(.ui-collapsible) {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  :global(.ui-collapsible-trigger) {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border-radius: 4px;
    background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-widget-border);
    color: var(--vscode-foreground);
    font-family: inherit;
    font-size: inherit;
    cursor: pointer;
  }

  :global(.ui-collapsible-trigger:hover) {
    background: var(--vscode-list-hoverBackground);
  }

  .chevron {
    font-size: 0.9em;
    opacity: 0.8;
    width: 12px;
  }

  .title {
    font-weight: 600;
  }

  .badge {
    font-family: var(--vscode-editor-font-family);
    font-size: 0.8em;
    padding: 1px 6px;
    border-radius: 3px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }

  .meta {
    margin-left: auto;
    font-size: 0.82em;
    opacity: 0.78;
  }
</style>
