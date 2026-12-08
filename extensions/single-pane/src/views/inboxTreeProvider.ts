import {
  INBOX_GROUP_LABELS,
  INBOX_GROUP_ORDER,
  type InboxGroup,
  type InboxItem,
  type TriagedInboxItem,
} from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import type { InboxStore } from "../inbox/inboxStore.js";

const GROUP_ICONS: Record<InboxGroup, vscode.ThemeIcon> = {
  review: new vscode.ThemeIcon("eye", new vscode.ThemeColor("charts.blue")),
  returned: new vscode.ThemeIcon("reply", new vscode.ThemeColor("charts.orange")),
  blocked: new vscode.ThemeIcon("error", new vscode.ThemeColor("charts.red")),
  ready: new vscode.ThemeIcon("pass-filled", new vscode.ThemeColor("charts.green")),
  active: new vscode.ThemeIcon("issues"),
  waiting: new vscode.ThemeIcon("clock"),
};

export function inboxItemIcon(item: InboxItem): vscode.ThemeIcon {
  switch (item.kind) {
    case "build":
      return new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
    case "issue":
      return new vscode.ThemeIcon("issues");
    case "pr":
      return item.group === "blocked" && item.build?.state === "Failed"
        ? new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"))
        : new vscode.ThemeIcon("git-pull-request");
  }
}

class InboxGroupNode extends vscode.TreeItem {
  constructor(
    readonly group: InboxGroup,
    readonly entries: TriagedInboxItem[],
  ) {
    super(INBOX_GROUP_LABELS[group], vscode.TreeItemCollapsibleState.Expanded);
    const unread = entries.filter((e) => e.unread).length;
    this.description = unread > 0 ? `${entries.length} · ${unread} new` : `${entries.length}`;
    this.iconPath = GROUP_ICONS[group];
    this.id = `inbox-group:${group}`;
    if (group === "waiting") {
      this.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
    }
  }
}

export class InboxItemNode extends vscode.TreeItem {
  constructor(readonly entry: TriagedInboxItem) {
    const { item, unread } = entry;
    super(
      unread ? { label: item.title, highlights: [[0, item.title.length]] } : item.title,
      vscode.TreeItemCollapsibleState.None,
    );
    this.id = `inbox:${item.id}`;
    const where = item.kind === "pr" ? ` · ${item.pr.repoSlug}` : "";
    this.description = `${unread ? "● " : ""}${item.reason}${where}`;
    this.tooltip = new vscode.MarkdownString(
      `**${escapeMd(item.title)}**\n\n${escapeMd(item.reason)}${unread ? "\n\n_New since you last looked_" : ""}`,
    );
    this.iconPath = inboxItemIcon(item);
    this.contextValue = "inboxItem";
    this.command = { command: "engineeringWorkbench.inbox.open", title: "Open", arguments: [item.id] };
  }
}

function escapeMd(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&");
}

export class InboxTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  readonly onDidChangeTreeData = this.onDidChangeEmitter.event;
  private readonly sub: vscode.Disposable;

  constructor(private readonly store: InboxStore) {
    this.sub = store.onDidChange(() => this.onDidChangeEmitter.fire(undefined));
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: vscode.TreeItem): vscode.TreeItem[] {
    if (element instanceof InboxGroupNode) {
      return element.entries.map((e) => new InboxItemNode(e));
    }
    if (element) return [];

    const snap = this.store.snapshot();
    const nodes: vscode.TreeItem[] = [];
    for (const err of snap.errors) {
      const node = new vscode.TreeItem(`${err.service} unavailable — showing last known data`);
      node.description = err.message;
      node.tooltip = err.message;
      node.iconPath = new vscode.ThemeIcon("warning", new vscode.ThemeColor("problemsWarningIcon.foreground"));
      nodes.push(node);
    }
    if (!snap.loaded) {
      const loading = new vscode.TreeItem("Loading…");
      loading.iconPath = new vscode.ThemeIcon("loading~spin");
      return [...nodes, loading];
    }

    const byGroup = new Map<InboxGroup, TriagedInboxItem[]>();
    for (const entry of snap.visible) {
      const list = byGroup.get(entry.item.group) ?? [];
      list.push(entry);
      byGroup.set(entry.item.group, list);
    }
    for (const group of INBOX_GROUP_ORDER) {
      const entries = byGroup.get(group);
      if (entries?.length) nodes.push(new InboxGroupNode(group, entries));
    }

    if (snap.visible.length === 0) {
      const clear = new vscode.TreeItem("Nothing needs your attention");
      clear.iconPath = new vscode.ThemeIcon("check-all", new vscode.ThemeColor("charts.green"));
      nodes.push(clear);
    }
    if (snap.hiddenCount > 0) {
      const hidden = new vscode.TreeItem(`${snap.hiddenCount} snoozed or done`);
      hidden.description = "Click to restore";
      hidden.iconPath = new vscode.ThemeIcon("eye-closed");
      hidden.command = { command: "engineeringWorkbench.inbox.restoreHidden", title: "Restore" };
      nodes.push(hidden);
    }
    return nodes;
  }

  dispose(): void {
    this.sub.dispose();
    this.onDidChangeEmitter.dispose();
  }
}
