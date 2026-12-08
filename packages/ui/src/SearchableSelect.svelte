<script lang="ts">
  import { Combobox } from "bits-ui";
  import type { SelectOption } from "./types.js";

  interface Props {
    options: SelectOption[];
    value: string;
    placeholder?: string;
    allowEmpty?: boolean;
    emptyLabel?: string;
    ariaLabel?: string;
    onChange: (value: string) => void;
  }

  let {
    options,
    value,
    placeholder = "Search or select…",
    allowEmpty = false,
    emptyLabel = "None",
    ariaLabel = "Select option",
    onChange,
  }: Props = $props();

  interface IndexedOption extends SelectOption {
    searchKey: string;
  }

  let open = $state(false);
  let searchValue = $state("");

  // Pre-compute lowercase search index once when options change (eliminates per-keystroke toLowerCase allocations)
  const indexedOptions = $derived.by((): IndexedOption[] => {
    const base = allowEmpty ? [{ value: "", label: emptyLabel }, ...options] : options;
    return base.map((opt) => ({
      value: opt.value,
      label: opt.label,
      description: opt.description,
      searchKey: `${opt.label} ${opt.value} ${opt.description ?? ""}`.toLowerCase(),
    }));
  });

  const selectedOption = $derived(indexedOptions.find((o) => o.value === value));

  const filtered = $derived.by((): IndexedOption[] => {
    const q = searchValue.trim().toLowerCase();
    if (!q) return indexedOptions.slice(0, 100);
    const out: IndexedOption[] = [];
    for (const opt of indexedOptions) {
      if (opt.searchKey.includes(q)) {
        out.push(opt);
        if (out.length >= 100) break;
      }
    }
    return out;
  });

  const displayInputValue = $derived(open ? searchValue : (selectedOption?.label ?? ""));
</script>

<Combobox.Root
  type="single"
  {value}
  bind:open
  inputValue={displayInputValue}
  onValueChange={(next) => {
    onChange(next ?? "");
    searchValue = "";
  }}
  onOpenChange={(isOpen) => {
    if (!isOpen) {
      searchValue = "";
    }
  }}
>
  <div class="combo-wrap">
    <Combobox.Input
      class="combo-input"
      aria-label={ariaLabel}
      {placeholder}
      oninput={(e) => {
        searchValue = (e.currentTarget as HTMLInputElement).value;
        if (!open) open = true;
      }}
    />
    <Combobox.Trigger class="combo-trigger" aria-label={`Toggle ${ariaLabel}`}>
      ▾
    </Combobox.Trigger>
  </div>

  <Combobox.Portal>
    <Combobox.Content class="combo-content" sideOffset={4}>
      <Combobox.Viewport class="combo-viewport">
        {#each filtered as opt (opt.value)}
          <Combobox.Item value={opt.value} label={opt.label} class="combo-item">
            <span class="opt-label">{opt.label}</span>
            {#if opt.description}
              <span class="opt-desc">{opt.description}</span>
            {/if}
          </Combobox.Item>
        {:else}
          <div class="combo-empty">No matching items</div>
        {/each}
      </Combobox.Viewport>
    </Combobox.Content>
  </Combobox.Portal>
</Combobox.Root>

<style>
  .combo-wrap {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
    min-width: 160px;
  }

  .combo-wrap :global(.combo-input) {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 28px 6px 9px;
    border-radius: 3px;
    color: var(--vscode-dropdown-foreground, var(--vscode-input-foreground));
    background: var(--vscode-dropdown-background, var(--vscode-input-background));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border));
    font-family: inherit;
    font-size: inherit;
    outline: none;
  }

  .combo-wrap :global(.combo-input:focus) {
    border-color: var(--vscode-focusBorder, #007fd4);
  }

  .combo-wrap :global(.combo-trigger) {
    position: absolute;
    right: 2px;
    top: 2px;
    bottom: 2px;
    width: 24px;
    border: none;
    background: transparent;
    color: var(--vscode-foreground);
    opacity: 0.75;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  :global(.combo-content) {
    z-index: 50;
    min-width: var(--bits-combobox-anchor-width, 200px);
    max-width: 480px;
    background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-focusBorder, var(--vscode-widget-border));
    border-radius: 4px;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
    overflow: hidden;
  }

  :global(.combo-viewport) {
    max-height: 240px;
    overflow-y: auto;
    padding: 4px;
  }

  :global(.combo-item) {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 3px;
    color: var(--vscode-dropdown-foreground, var(--vscode-foreground));
    cursor: pointer;
    user-select: none;
    outline: none;
  }

  :global(.combo-item[data-highlighted]) {
    background: var(--vscode-list-hoverBackground);
  }

  :global(.combo-item[data-selected]) {
    background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground);
  }

  .opt-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .opt-desc {
    font-size: 0.8em;
    opacity: 0.72;
    flex-shrink: 0;
  }

  .combo-empty {
    padding: 8px;
    text-align: center;
    font-size: 0.85em;
    opacity: 0.65;
  }
</style>
