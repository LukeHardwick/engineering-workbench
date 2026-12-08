const JIRA_KEY_GLOBAL = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g;
const JIRA_KEY_SINGLE = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/;

/**
 * Extracts the first Jira issue key (e.g. SIM-142) from a branch name, commit message, or line of text.
 */
export function extractFirstJiraKey(text: string): string | undefined {
  const match = JIRA_KEY_SINGLE.exec(text);
  return match?.[1];
}

/**
 * Extracts all unique Jira issue keys from arbitrary text.
 */
export function extractAllJiraKeys(text: string): string[] {
  const keys = new Set<string>();
  JIRA_KEY_GLOBAL.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = JIRA_KEY_GLOBAL.exec(text)) !== null) {
    if (match[1]) {
      keys.add(match[1]);
    }
  }
  return Array.from(keys);
}

/**
 * Generates a clean, standardized Git branch name from a Jira issue.
 * Example: ("SIM-142", "Fix DDS QoS reliability mismatch", "Bug") -> "bugfix/SIM-142-fix-dds-qos-reliability-mismatch"
 */
export function buildBranchName(issueKey: string, summary: string, issueType = "Task"): string {
  const normalizedType = issueType.toLowerCase();
  const prefix = normalizedType.includes("bug") || normalizedType.includes("defect") ? "bugfix" : "feature";
  const slug = summary
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");

  return slug ? `${prefix}/${issueKey}-${slug}` : `${prefix}/${issueKey}`;
}
