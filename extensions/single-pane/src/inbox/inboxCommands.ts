import { INBOX_GROUP_LABELS, INBOX_GROUP_ORDER, type InboxItem } from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import { InboxItemNode } from "../views/inboxTreeProvider.js";
import type { InboxStore } from "./inboxStore.js";

async function openInboxItem(store: InboxStore, id: string): Promise<void> {
  const item = store.getItem(id);
  if (!item) return;
  store.markSeen(id);
  await openTarget(item);
}

function openTarget(item: InboxItem): Thenable<unknown> {
  switch (item.kind) {
    case "pr":
      return vscode.commands.executeCommand("engineeringWorkbench.openPr", item.pr.projectKey, item.pr.repoSlug, item.pr.id);
    case "build":
      return vscode.commands.executeCommand("engineeringWorkbench.openBuild", item.build.resultKey);
    case "issue":
      return vscode.commands.executeCommand("engineeringWorkbench.openIssue", item.issue.key);
  }
}

function nextMorning(daysAhead: number): number {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

function nextMonday(): number {
  const d = new Date();
  const daysAhead = ((8 - d.getDay()) % 7) || 7;
  return nextMorning(daysAhead);
}

async function pickSnoozeUntil(): Promise<number | undefined> {
  const choice = await vscode.window.showQuickPick(
    [
      { label: "$(clock) 1 hour", until: () => Date.now() + 3600_000 },
      { label: "$(clock) 4 hours", until: () => Date.now() + 4 * 3600_000 },
      { label: "$(calendar) Tomorrow 9:00", until: () => nextMorning(1) },
      { label: "$(calendar) Next Monday 9:00", until: nextMonday },
    ],
    { title: "Snooze until… (returns early if there's new activity)" },
  );
  return choice?.until();
}

/** Resolves the target id from a tree node (inline action) or a raw id (quick pick). */
function idFrom(arg: unknown): string | undefined {
  if (arg instanceof InboxItemNode) return arg.entry.item.id;
  return typeof arg === "string" ? arg : undefined;
}

async function showWhatsNext(store: InboxStore): Promise<void> {
  type Pick = vscode.QuickPickItem & { id?: string };
  const doneButton = { iconPath: new vscode.ThemeIcon("check"), tooltip: "Mark done" };
  const snoozeButton = { iconPath: new vscode.ThemeIcon("clock"), tooltip: "Snooze" };

  const qp = vscode.window.createQuickPick<Pick>();
  qp.title = "What's next?";
  qp.placeholder = "Type to filter · Enter to open · use the buttons to mark done or snooze";
  qp.matchOnDescription = true;

  const render = () => {
    const snap = store.snapshot();
    const picks: Pick[] = [];
    for (const group of INBOX_GROUP_ORDER) {
      const entries = snap.visible.filter((v) => v.item.group === group);
      if (entries.length === 0) continue;
      picks.push({ label: INBOX_GROUP_LABELS[group], kind: vscode.QuickPickItemKind.Separator });
      for (const { item, unread } of entries) {
        picks.push({
          id: item.id,
          label: `${unread ? "$(circle-filled) " : ""}${item.title}`,
          description: item.reason,
          buttons: [doneButton, snoozeButton],
        });
      }
    }
    qp.items = picks.length > 0 ? picks : [{ label: "$(check-all) Nothing needs your attention" }];
    qp.busy = snap.loading;
  };

  render();
  const sub = store.onDidChange(render);
  qp.onDidAccept(() => {
    const id = qp.selectedItems[0]?.id;
    qp.hide();
    if (id) void openInboxItem(store, id);
  });
  qp.onDidTriggerItemButton(async (e) => {
    const id = e.item.id;
    if (!id) return;
    if (e.button === doneButton) {
      store.markDone(id);
    } else {
      qp.hide();
      const until = await pickSnoozeUntil();
      if (until) store.snooze(id, until);
    }
  });
  qp.onDidHide(() => {
    sub.dispose();
    qp.dispose();
  });
  qp.show();
}

export function registerInboxCommands(store: InboxStore): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand("engineeringWorkbench.inbox.open", (id?: string) =>
      id ? openInboxItem(store, id) : undefined,
    ),
    vscode.commands.registerCommand("engineeringWorkbench.inbox.refresh", () => store.refresh()),
    vscode.commands.registerCommand("engineeringWorkbench.inbox.markAllRead", () => store.markAllRead()),
    vscode.commands.registerCommand("engineeringWorkbench.inbox.restoreHidden", () => store.restoreHidden()),
    vscode.commands.registerCommand("engineeringWorkbench.inbox.markDone", (arg?: unknown) => {
      const id = idFrom(arg);
      if (id) store.markDone(id);
    }),
    vscode.commands.registerCommand("engineeringWorkbench.inbox.snooze", async (arg?: unknown) => {
      const id = idFrom(arg);
      if (!id) return;
      const until = await pickSnoozeUntil();
      if (until) store.snooze(id, until);
    }),
    vscode.commands.registerCommand("engineeringWorkbench.inbox.whatsNext", () => showWhatsNext(store)),
  ];
}
