/** Jira filter presets and grouping options shown in the Workbench Issues tab. Pure: no vscode import. */

export interface JiraFilterPreset {
  id: string;
  label: string;
  /** Absent for the "custom" preset, which uses `engineeringWorkbench.jira.jql` from settings. */
  jql?: string;
}

export const JIRA_FILTER_PRESETS: readonly JiraFilterPreset[] = [
  {
    id: "assigned",
    label: "Assigned to Me",
    jql: "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
  },
  { id: "teamOpen", label: "All Open (Team)", jql: "resolution = Unresolved ORDER BY updated DESC" },
  { id: "reported", label: "Reported by Me", jql: "reporter = currentUser() ORDER BY updated DESC" },
  { id: "recent", label: "Recently Updated", jql: "ORDER BY updated DESC" },
  { id: "custom", label: "Custom JQL (from Settings)" },
];

export type JiraGroupBy = "flat" | "status" | "epic";

export interface JiraGroupOption {
  id: JiraGroupBy;
  label: string;
  description: string;
}

export const JIRA_GROUP_OPTIONS: readonly JiraGroupOption[] = [
  { id: "flat", label: "Flat List", description: "Issues ordered by JQL (with nested Sub-tasks)" },
  { id: "status", label: "Group by Status", description: "In Progress, To Do, then Done" },
  { id: "epic", label: "Group by Epic", description: "Issues under their parent Epic" },
];

export function findPreset(id: string | undefined): JiraFilterPreset {
  return JIRA_FILTER_PRESETS.find((p) => p.id === id) ?? JIRA_FILTER_PRESETS[0]!;
}

export function isJiraGroupBy(value: unknown): value is JiraGroupBy {
  return value === "flat" || value === "status" || value === "epic";
}
