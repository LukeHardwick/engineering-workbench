import type { JiraIssue } from "@team-ext/atlassian-core";

export interface JiraHierarchy {
  topLevel: JiraIssue[];
  subtasksByParent: Map<string, JiraIssue[]>;
}

/**
 * Splits a flat list of Jira issues into top-level items and a map of child Sub-tasks
 * whose parent issue is also present in the list. Sub-tasks whose parent is not in the
 * list remain at the top level so they are never hidden.
 */
export function buildJiraHierarchy(issues: JiraIssue[]): JiraHierarchy {
  const byKey = new Map<string, JiraIssue>();
  for (const issue of issues) {
    byKey.set(issue.key.toUpperCase(), issue);
  }

  const subtasksByParent = new Map<string, JiraIssue[]>();
  const topLevel: JiraIssue[] = [];

  for (const issue of issues) {
    const parentKey = issue.parentKey?.toUpperCase();
    if (parentKey && parentKey !== issue.key.toUpperCase() && byKey.has(parentKey)) {
      const list = subtasksByParent.get(parentKey) ?? [];
      list.push(issue);
      subtasksByParent.set(parentKey, list);
    } else {
      topLevel.push(issue);
    }
  }

  return { topLevel, subtasksByParent };
}
