import type { InboxGroup } from "@team-ext/atlassian-core";

// Mirrors atlassian-core's INBOX_GROUP_* constants. Duplicated (not imported) so the
// browser bundle never pulls in atlassian-core's Node HTTP client — only types cross over.
export const GROUP_ORDER: readonly InboxGroup[] = ["review", "returned", "blocked", "ready", "active", "waiting"];

export const GROUP_LABELS: Record<InboxGroup, string> = {
  review: "Needs Your Review",
  returned: "Returned to You",
  blocked: "Blocked",
  ready: "Ready to Merge",
  active: "My Active Issues",
  waiting: "Waiting on Others",
};

export const ACTIONABLE_GROUPS: ReadonlySet<InboxGroup> = new Set(["review", "returned", "blocked", "ready"]);

export function relativeTime(ts: number, now: number): string {
  if (!ts) return "—";
  const diff = Math.max(0, now - ts);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days < 14 ? `${days}d ago` : new Date(ts).toLocaleDateString();
}
