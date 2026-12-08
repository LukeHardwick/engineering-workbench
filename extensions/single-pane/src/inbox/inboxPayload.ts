import type { InboxItem } from "@team-ext/atlassian-core";
import type { InboxPayload, InboxRow } from "../shared/protocol.js";
import type { InboxSnapshot } from "./inboxStore.js";

function contextFor(item: InboxItem): { context: string; browseUrl?: string } {
  switch (item.kind) {
    case "pr":
      return { context: `${item.pr.projectKey}/${item.pr.repoSlug}`, browseUrl: item.pr.browseUrl || undefined };
    case "build":
      return { context: item.build.planName, browseUrl: item.build.browseUrl || undefined };
    case "issue":
      return { context: item.issue.issueType, browseUrl: item.issue.browseUrl || undefined };
  }
}

/** Maps the store snapshot to a slim, serializable payload for webviews. */
export function toInboxPayload(snap: InboxSnapshot): InboxPayload {
  const rows: InboxRow[] = snap.visible.map(({ item, unread }) => ({
    id: item.id,
    kind: item.kind,
    group: item.group,
    title: item.title,
    reason: item.reason,
    unread,
    updatedAt: item.updatedAt,
    ...contextFor(item),
  }));
  return {
    loaded: snap.loaded,
    loading: snap.loading,
    lastLoadedAt: snap.lastLoadedAt,
    hiddenCount: snap.hiddenCount,
    unreadActionable: snap.unreadActionable,
    errors: snap.errors,
    rows,
  };
}
