<script lang="ts">
  import type { JiraIssue } from "@team-ext/atlassian-core";
  import { buildJiraHierarchy } from "../core/jiraHierarchy.js";
  import { JIRA_GROUP_OPTIONS, type JiraGroupBy } from "../core/jiraPresets.js";
  import type { IssuesSectionData, SectionState } from "../shared/protocol.js";
  import SectionStatus from "./SectionStatus.svelte";
  import { postToExtension } from "./vscodeApi.js";

  let { section, selectedKey }: { section: SectionState<IssuesSectionData> | undefined; selectedKey?: string } =
    $props();

  const CATEGORY_RANK: Record<JiraIssue["statusCategory"], number> = { inprogress: 0, todo: 1, done: 2 };

  let query = $state("");

  const data = $derived(section?.data);

  const filtered = $derived.by(() => {
    const issues = data?.issues ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return issues;
    return issues.filter((i) =>
      `${i.key} ${i.summary} ${i.status} ${i.assignee?.displayName ?? ""} ${i.epicName ?? ""}`.toLowerCase().includes(q),
    );
  });

  /** Groups of top-level issues; sub-tasks nest under their parent when it's in the list. */
  const groups = $derived.by(() => {
    const { topLevel, subtasksByParent } = buildJiraHierarchy(filtered);
    const groupBy: JiraGroupBy = data?.groupBy ?? "flat";
    let buckets: Array<{ label: string; issues: JiraIssue[] }>;
    if (groupBy === "status") {
      const byStatus = new Map<string, { rank: number; issues: JiraIssue[] }>();
      for (const i of topLevel) {
        const b = byStatus.get(i.status) ?? { rank: CATEGORY_RANK[i.statusCategory], issues: [] };
        b.issues.push(i);
        byStatus.set(i.status, b);
      }
      buckets = [...byStatus.entries()]
        .toSorted(([a, x], [b, y]) => x.rank - y.rank || a.localeCompare(b))
        .map(([label, b]) => ({ label, issues: b.issues }));
    } else if (groupBy === "epic") {
      const byEpic = new Map<string, { label: string; issues: JiraIssue[] }>();
      for (const i of topLevel) {
        const key = i.epicKey ?? "";
        const b = byEpic.get(key) ?? { label: i.epicName ?? i.epicKey ?? "No Epic", issues: [] };
        b.issues.push(i);
        byEpic.set(key, b);
      }
      buckets = [...byEpic.entries()]
        .toSorted(([a, x], [b, y]) => (a === "" ? 1 : b === "" ? -1 : x.label.localeCompare(y.label)))
        .map(([, b]) => b);
    } else {
      buckets = [{ label: "", issues: topLevel }];
    }
    return buckets.map((b) => ({
      label: b.label,
      rows: b.issues.flatMap((issue) => [
        { issue, child: false },
        ...(subtasksByParent.get(issue.key.toUpperCase()) ?? []).map((sub) => ({ issue: sub, child: true })),
      ]),
    }));
  });

  function open(issue: JiraIssue) {
    postToExtension({ type: "openLinkedIssue", issueKey: issue.key });
  }

  function statusClass(i: JiraIssue): string {
    return i.statusCategory === "done" ? "ok" : i.statusCategory === "inprogress" ? "busy" : "";
  }
</script>

<div class="wb-toolbar">
  {#if data}
    <select
      aria-label="Jira filter"
      value={data.presetId}
      onchange={(e) => postToExtension({ type: "jiraSetPreset", presetId: e.currentTarget.value })}
    >
      {#each data.presets as p (p.id)}
        <option value={p.id}>{p.label}</option>
      {/each}
    </select>
    <select
      aria-label="Group issues"
      value={data.groupBy}
      onchange={(e) => postToExtension({ type: "jiraSetGroupBy", groupBy: e.currentTarget.value as JiraGroupBy })}
    >
      {#each JIRA_GROUP_OPTIONS as g (g.id)}
        <option value={g.id}>{g.label}</option>
      {/each}
    </select>
  {/if}
  <input type="search" placeholder="Filter issues" aria-label="Filter issues" bind:value={query} />
  <span class="wb-spacer"></span>
  <button class="wb-btn" onclick={() => postToExtension({ type: "workbenchLoad", section: "issues", force: true })}>
    Refresh
  </button>
</div>

<SectionStatus {section} name="issues" label="Jira issues" />

{#if data}
  {#if filtered.length === 0}
    <p class="wb-empty">{query ? "No issues match the filter." : "No issues for this filter."}</p>
  {/if}
  {#each groups as group (group.label)}
    {#if group.label}<h3 class="wb-group">{group.label} · {group.rows.filter((r) => !r.child).length}</h3>{/if}
    <div class="wb-rows">
      {#each group.rows as { issue, child } (issue.key)}
        <button
          class="wb-row"
          class:child
          class:selected={selectedKey === `issue:${issue.key}`}
          data-issue-key={issue.key}
          onclick={() => open(issue)}
        >
          <span class="wb-pill {statusClass(issue)}">{issue.status}</span>
          <span class="wb-title"><span class="wb-key">{issue.key}</span>{issue.summary}</span>
          <span class="wb-meta">
            {issue.issueType} · {issue.priority}{#if issue.assignee} · {issue.assignee.displayName}{/if}
          </span>
        </button>
      {/each}
    </div>
  {/each}
{/if}
