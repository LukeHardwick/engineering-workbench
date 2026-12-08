<script lang="ts">
  import type {
    JiraCreateFieldMeta,
    JiraIssueTypeMeta,
    JiraProjectSummary,
  } from "@team-ext/atlassian-core";
  import { Collapsible, SearchableSelect } from "@team-ext/ui";
  import { postToExtension } from "./vscodeApi.js";

  interface Props {
    mode: "demo" | "live";
    projects: JiraProjectSummary[];
    selectedProjectKey: string;
    issueTypes: JiraIssueTypeMeta[];
    selectedIssueTypeId: string;
    createFields: JiraCreateFieldMeta[];
    pinnedCreateFields: string[];
    jiraBaseUrl: string;
    existingIssues: Array<{ key: string; summary: string; issueType: string }>;
    epics: Array<{ key: string; name: string }>;
    canReturnToBoard: boolean;
  }

  let {
    mode,
    projects,
    selectedProjectKey,
    issueTypes,
    selectedIssueTypeId,
    createFields,
    pinnedCreateFields,
    jiraBaseUrl,
    existingIssues,
    epics,
    canReturnToBoard,
  }: Props = $props();

  let summary = $state("");
  let description = $state("");
  let priority = $state("Medium");
  let parentKey = $state("");
  let epicKey = $state("");
  let customValues = $state<Record<string, string>>({});
  let showMoreFields = $state(false);

  const selectedTypeMeta = $derived(
    issueTypes.find((t) => t.id === selectedIssueTypeId) ?? issueTypes[0],
  );
  const issueTypeName = $derived(selectedTypeMeta?.name ?? "");
  const isSubtask = $derived(Boolean(selectedTypeMeta?.subtask));
  const isEpic = $derived(issueTypeName.toLowerCase() === "epic");

  const pinnedSet = $derived(new Set(pinnedCreateFields.map((n) => n.toLowerCase())));

  const primaryCustomFields = $derived(
    createFields.filter((f) => f.required || pinnedSet.has(f.name.toLowerCase())),
  );

  const optionalCustomFields = $derived(
    createFields.filter((f) => !f.required && !pinnedSet.has(f.name.toLowerCase())),
  );

  const unsupportedRequired = $derived(
    createFields.filter((f) => f.required && f.inputType === "unsupported"),
  );

  const canSubmit = $derived.by(() => {
    if (!selectedProjectKey || !issueTypeName || !summary.trim()) return false;
    if (isSubtask && !parentKey) return false;
    if (unsupportedRequired.length > 0) return false;
    for (const f of createFields) {
      if (f.required && !customValues[f.key]?.trim()) return false;
    }
    return true;
  });

  function handleProjectChange(nextKey: string) {
    if (!nextKey || nextKey === selectedProjectKey) return;
    customValues = {};
    postToExtension({ type: "loadProjectIssueTypes", projectKey: nextKey });
  }

  function handleIssueTypeChange(nextId: string) {
    if (!nextId || nextId === selectedIssueTypeId) return;
    customValues = {};
    postToExtension({
      type: "loadIssueTypeFields",
      projectKey: selectedProjectKey,
      issueTypeId: nextId,
    });
  }

  function setCustomValue(key: string, value: string) {
    customValues = { ...customValues, [key]: value };
  }

  function submit() {
    if (!canSubmit) return;
    const chosenEpic = epics.find((e) => e.key === epicKey);

    const formattedCustom: Record<string, unknown> = {};
    for (const f of createFields) {
      const raw = customValues[f.key]?.trim();
      if (!raw) continue;
      if (f.inputType === "number") {
        const parsed = Number(raw);
        if (!Number.isNaN(parsed)) {
          formattedCustom[f.key] = parsed;
        }
      } else if (f.schemaType === "array") {
        if (f.inputType === "multiselect") {
          if (f.schemaItems === "option") {
            formattedCustom[f.key] = [{ value: raw }];
          } else if (f.schemaItems === "string") {
            formattedCustom[f.key] = [raw];
          } else {
            formattedCustom[f.key] = [{ name: raw }];
          }
        } else {
          const items = raw
            .split(/[,\s]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (items.length > 0) {
            formattedCustom[f.key] = items;
          }
        }
      } else if (f.inputType === "select") {
        if (f.schemaType === "option") {
          formattedCustom[f.key] = { value: raw };
        } else if (f.schemaType === "string") {
          formattedCustom[f.key] = raw;
        } else {
          formattedCustom[f.key] = { name: raw };
        }
      } else {
        formattedCustom[f.key] = raw;
      }
    }

    postToExtension({
      type: "submitCreateIssue",
      input: {
        projectKey: selectedProjectKey,
        issueTypeName,
        summary: summary.trim(),
        description: description.trim(),
        priority,
        parentKey: isSubtask ? parentKey : undefined,
        epicKey: !isSubtask && !isEpic && epicKey ? epicKey : undefined,
        epicName: !isSubtask && !isEpic && chosenEpic ? chosenEpic.name : undefined,
        customFields: Object.keys(formattedCustom).length > 0 ? formattedCustom : undefined,
      },
    });
  }
</script>

{#snippet renderField(field: JiraCreateFieldMeta)}
  <label class="field">
    <span>
      {field.name}{#if field.required} *{/if}
    </span>
    {#if field.inputType === "textarea"}
      <textarea
        rows="4"
        value={customValues[field.key] ?? ""}
        oninput={(e) => setCustomValue(field.key, (e.currentTarget as HTMLTextAreaElement).value)}
        placeholder={`Enter ${field.name}...`}
      ></textarea>
    {:else if field.inputType === "select" || field.inputType === "multiselect"}
      <SearchableSelect
        options={(field.allowedValues ?? []).map((opt) => ({ value: opt, label: opt }))}
        value={customValues[field.key] ?? ""}
        placeholder={`Select ${field.name}…`}
        allowEmpty={!field.required}
        emptyLabel="None"
        ariaLabel={field.name}
        onChange={(v) => setCustomValue(field.key, v)}
      />
    {:else if field.inputType === "number"}
      <input
        type="number"
        step="any"
        value={customValues[field.key] ?? ""}
        oninput={(e) => setCustomValue(field.key, (e.currentTarget as HTMLInputElement).value)}
        placeholder={`Enter ${field.name}`}
      />
    {:else if field.inputType === "date"}
      <input
        type="date"
        value={customValues[field.key] ?? ""}
        oninput={(e) => setCustomValue(field.key, (e.currentTarget as HTMLInputElement).value)}
      />
    {:else if field.inputType === "unsupported"}
      <div class="unsupported">
        This field uses a custom Jira plugin type not rendered natively.
      </div>
    {:else}
      <input
        type="text"
        value={customValues[field.key] ?? ""}
        oninput={(e) => setCustomValue(field.key, (e.currentTarget as HTMLInputElement).value)}
        placeholder={`Enter ${field.name}`}
      />
    {/if}
  </label>
{/snippet}

<article class="create-page">
  {#if canReturnToBoard}
    <div class="nav-row">
      <button class="secondary" onclick={() => postToExtension({ type: "openBoard" })}>
        ← Back to Team Board
      </button>
    </div>
  {/if}

  <header class="header">
    <h1>Create Jira Issue</h1>
    {#if mode === "demo"}
      <span class="badge">Demo Mode — Switch Issue Type (Story / Bug / Epic) to see dynamic fields</span>
    {/if}
  </header>

  {#if unsupportedRequired.length > 0}
    <div class="warning-box">
      <span>
        This issue type requires custom plugin field(s) ({unsupportedRequired.map((f) => f.name).join(", ")}).
      </span>
      <button
        class="secondary"
        onclick={() =>
          postToExtension({
            type: "openExternal",
            url: `${jiraBaseUrl.replace(/\/+$/, "")}/secure/CreateIssue!default.jspa`,
          })}
      >
        Open Create Screen in Browser
      </button>
    </div>
  {/if}

  <div class="form">
    <div class="row-2">
      <div class="field">
        <span>Project *</span>
        <SearchableSelect
          options={projects.map((p) => ({ value: p.key, label: `${p.key} — ${p.name}` }))}
          value={selectedProjectKey}
          placeholder="Select project…"
          ariaLabel="Project"
          onChange={handleProjectChange}
        />
      </div>

      <div class="field">
        <span>Issue Type * (dynamic per project)</span>
        <SearchableSelect
          options={issueTypes.map((t) => ({
            value: t.id,
            label: t.name,
            description: t.subtask ? "Sub-task" : undefined,
          }))}
          value={selectedIssueTypeId}
          placeholder="Select issue type…"
          ariaLabel="Issue Type"
          onChange={handleIssueTypeChange}
        />
      </div>
    </div>

    {#if isSubtask}
      <div class="field">
        <span>Parent Issue *</span>
        <SearchableSelect
          options={existingIssues.map((item) => ({
            value: item.key,
            label: `${item.key} — ${item.summary}`,
            description: item.issueType,
          }))}
          value={parentKey}
          placeholder="Search parent issue…"
          ariaLabel="Parent Issue"
          onChange={(v) => (parentKey = v)}
        />
      </div>
    {:else if !isEpic && epics.length > 0}
      <div class="field">
        <span>Epic Link (optional)</span>
        <SearchableSelect
          options={epics.map((e) => ({ value: e.key, label: `${e.key} — ${e.name}` }))}
          value={epicKey}
          placeholder="Search epic…"
          allowEmpty={true}
          emptyLabel="No Epic"
          ariaLabel="Epic Link"
          onChange={(v) => (epicKey = v)}
        />
      </div>
    {/if}

    <label class="field">
      <span>Summary *</span>
      <input
        type="text"
        bind:value={summary}
        placeholder="e.g. Add HLA FOM XML schema validation check"
      />
    </label>

    <label class="field">
      <span>Priority</span>
      <select bind:value={priority}>
        <option value="High">High</option>
        <option value="Medium">Medium</option>
        <option value="Low">Low</option>
      </select>
    </label>

    <label class="field">
      <span>Description</span>
      <textarea
        rows="4"
        bind:value={description}
        placeholder="Context, affected DDS/HLA topics, or repos..."
      ></textarea>
    </label>

    <!-- Required & Pinned Custom Fields (e.g. Acceptance Criteria, Story Points, Steps to Reproduce) -->
    {#if primaryCustomFields.length > 0}
      <div class="custom-group">
        <h3>Required &amp; Pinned Fields</h3>
        {#each primaryCustomFields as field (field.key)}
          {@render renderField(field)}
        {/each}
      </div>
    {/if}

    <!-- Collapsible Optional Fields Drawer -->
    {#if optionalCustomFields.length > 0}
      <Collapsible
        bind:open={showMoreFields}
        title="More Fields"
        meta={`${optionalCustomFields.length} optional`}
      >
        <div class="drawer-body">
          {#each optionalCustomFields as field (field.key)}
            {@render renderField(field)}
          {/each}
        </div>
      </Collapsible>
    {/if}

    <div class="actions">
      <button class="primary" disabled={!canSubmit} onclick={submit}>
        Create {issueTypeName || "Issue"}
      </button>
      {#if canReturnToBoard}
        <button class="secondary" onclick={() => postToExtension({ type: "openBoard" })}>
          Cancel
        </button>
      {/if}
    </div>
  </div>
</article>

<style>
  .nav-row {
    margin-bottom: 12px;
  }

  .header {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }

  .header h1 {
    margin: 0;
    font-size: 1.35rem;
  }

  .badge {
    font-size: 0.8em;
    padding: 2px 9px;
    border-radius: 999px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
  }

  .warning-box {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    margin-bottom: 14px;
    border-radius: 4px;
    background: var(--vscode-inputValidation-warningBackground, rgba(204, 167, 0, 0.16));
    border: 1px solid var(--vscode-inputValidation-warningBorder, #cca700);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .row-2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 12px;
  }

  .custom-group {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--vscode-widget-border);
  }

  .custom-group h3 {
    margin: 0;
    font-size: 0.85rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.8;
  }

  .drawer-body {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    border: 1px solid var(--vscode-widget-border);
    border-radius: 4px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 0.92em;
  }

  .field span {
    font-weight: 600;
    opacity: 0.9;
  }

  .unsupported {
    font-size: 0.85em;
    opacity: 0.8;
    padding: 6px 8px;
    border: 1px dashed var(--vscode-widget-border);
    border-radius: 3px;
  }

  input,
  select,
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 7px 9px;
    border-radius: 3px;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border));
    font-family: inherit;
    font-size: inherit;
  }

  textarea {
    resize: vertical;
  }

  .actions {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }

  button {
    border: none;
    border-radius: 3px;
    padding: 7px 14px;
    cursor: pointer;
    font-family: inherit;
    font-size: inherit;
  }

  button:disabled {
    opacity: 0.45;
    cursor: default;
  }

  button.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }

  button.primary:hover:not(:disabled) {
    background: var(--vscode-button-hoverBackground);
  }

  button.secondary {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
  }
</style>
