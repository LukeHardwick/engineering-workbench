import * as vscode from "vscode";
import { toInboxPayload } from "../inbox/inboxPayload.js";
import type { InboxStore } from "../inbox/inboxStore.js";
import type {
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
  WorkbenchSection,
} from "../shared/protocol.js";
import type { WorkbenchData } from "../workbench/workbenchData.js";
import { renderWebviewHtml } from "./webviewHtml.js";

export const WORKBENCH_VIEW_TYPE = "engineeringWorkbench.workbench";

/** Where detail views (issue, PR, build, board, create issue) are drawn. */
export interface DetailHost {
  /** Opens the Workbench if needed and brings it to the front. */
  reveal(): void;
  post(message: ExtensionToWebviewMessage): void;
}

/** Messages that replace what the detail pane / board shows; only the latest matters while loading. */
function isNavigationMessage(msg: ExtensionToWebviewMessage): boolean {
  return (
    msg.type === "showIssue" ||
    msg.type === "showPr" ||
    msg.type === "showBoard" ||
    msg.type === "showCreateIssue" ||
    msg.type === "showBuild"
  );
}

/**
 * The Engineering Workbench: the extension's single editor tab. Hosts the Inbox,
 * Issues, Pull Requests, Builds and Board tabs, plus a detail pane for whatever is
 * selected. Detail actions are forwarded to the detail controller.
 */
export class WorkbenchPanel implements vscode.Disposable, DetailHost {
  private panel: vscode.WebviewPanel | undefined;
  private ready = false;
  private pending: ExtensionToWebviewMessage[] = [];
  /** Sections the webview has asked for, so a refresh only reloads what's on screen. */
  private readonly requested = new Set<WorkbenchSection>();
  private readonly loadSeq: Record<WorkbenchSection, number> = { issues: 0, prs: 0, builds: 0 };
  private contextSeq = 0;
  private detailHandler: ((msg: WebviewToExtensionMessage) => Promise<void>) | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly store: InboxStore,
    private readonly data: WorkbenchData,
    private readonly getMode: () => "demo" | "live",
  ) {
    this.disposables.push(
      store.onDidChange(() => {
        if (this.panel?.visible) this.postInbox();
      }),
      vscode.window.registerWebviewPanelSerializer(WORKBENCH_VIEW_TYPE, {
        deserializeWebviewPanel: async (panel) => {
          this.attach(panel);
        },
      }),
    );
  }

  /** Detail actions (transition, comment, approve, trigger build…) are handled by the detail controller. */
  setDetailHandler(handler: (msg: WebviewToExtensionMessage) => Promise<void>): void {
    this.detailHandler = handler;
  }

  show(): void {
    this.reveal();
  }

  reveal(): void {
    if (this.panel) {
      this.panel.reveal(undefined, false);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      WORKBENCH_VIEW_TYPE,
      "Engineering Workbench",
      vscode.ViewColumn.Active,
      this.webviewOptions(),
    );
    this.attach(panel);
  }

  /** Reloads every list section the user has opened, plus the context strip. */
  refreshLists(): void {
    if (!this.panel || !this.ready) return;
    for (const section of this.requested) void this.loadSection(section);
    void this.loadContext();
  }

  /** Re-renders the Issues section after the preset or grouping changed from the Command Palette. */
  reloadIssues(): void {
    if (this.panel && this.ready && this.requested.has("issues")) void this.loadSection("issues");
  }

  private webviewOptions(): vscode.WebviewPanelOptions & vscode.WebviewOptions {
    return {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist")],
    };
  }

  private attach(panel: vscode.WebviewPanel): void {
    this.panel?.dispose();
    this.panel = panel;
    this.ready = false;
    this.requested.clear();
    panel.webview.options = this.webviewOptions();
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, "media", "team-hub.svg");
    panel.webview.html = renderWebviewHtml(panel.webview, this.extensionUri, "Engineering Workbench");
    panel.webview.onDidReceiveMessage((msg: WebviewToExtensionMessage) => {
      void this.handleMessage(msg);
    });
    panel.onDidChangeViewState((e) => {
      // Catch up on inbox changes that happened while the tab was in the background.
      if (e.webviewPanel.visible) this.postInbox();
    });
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
        this.ready = false;
        this.pending = [];
        this.requested.clear();
      }
    });
  }

  post(message: ExtensionToWebviewMessage): void {
    if (this.panel && this.ready) {
      void this.panel.webview.postMessage(message);
    } else if (isNavigationMessage(message)) {
      // Keep only the latest navigation until the webview is ready.
      this.pending = [...this.pending.filter((m) => !isNavigationMessage(m)), message];
    } else {
      this.pending.push(message);
    }
  }

  private postInbox(): void {
    if (!this.ready) return;
    this.post({ type: "inboxUpdated", mode: this.getMode(), inbox: toInboxPayload(this.store.snapshot()) });
  }

  private async loadSection(section: WorkbenchSection): Promise<void> {
    this.requested.add(section);
    const seq = ++this.loadSeq[section];
    const stale = () => seq !== this.loadSeq[section];
    switch (section) {
      case "issues": {
        const state = await this.data.loadIssues();
        if (!stale()) this.post({ type: "workbenchIssues", state });
        break;
      }
      case "prs": {
        const state = await this.data.loadPrs();
        if (!stale()) this.post({ type: "workbenchPrs", state });
        break;
      }
      case "builds": {
        const state = await this.data.loadBuilds();
        if (!stale()) this.post({ type: "workbenchBuilds", state });
        break;
      }
    }
  }

  private async loadContext(): Promise<void> {
    const seq = ++this.contextSeq;
    try {
      const context = await this.data.loadContext();
      if (seq === this.contextSeq) this.post({ type: "workbenchContext", context });
    } catch {
      // The context strip is best-effort.
    }
  }

  private async handleMessage(msg: WebviewToExtensionMessage): Promise<void> {
    switch (msg.type) {
      case "ready": {
        this.ready = true;
        this.post({ type: "showWorkbench", mode: this.getMode(), inbox: toInboxPayload(this.store.snapshot()) });
        const queued = this.pending;
        this.pending = [];
        for (const m of queued) this.post(m);
        void this.loadContext();
        return;
      }
      case "workbenchLoad":
        if (msg.force) {
          const { jira, bitbucket, bamboo } = this.data.bundle;
          if (msg.section === "issues") jira.invalidateCache();
          if (msg.section === "prs") bitbucket.invalidateCache();
          if (msg.section === "builds") bamboo.invalidateCache();
        }
        await this.loadSection(msg.section);
        return;
      case "jiraSetPreset":
        this.data.setPreset(msg.presetId);
        await this.loadSection("issues");
        return;
      case "jiraSetGroupBy":
        this.data.setGroupBy(msg.groupBy);
        await this.loadSection("issues");
        return;
      case "inboxOpen":
        await vscode.commands.executeCommand("engineeringWorkbench.inbox.open", msg.id);
        return;
      case "inboxMarkDone":
        this.store.markDone(msg.id);
        return;
      case "inboxSnooze":
        await vscode.commands.executeCommand("engineeringWorkbench.inbox.snooze", msg.id);
        return;
      case "inboxMarkAllRead":
        this.store.markAllRead();
        return;
      case "inboxRefresh":
        await this.store.refresh();
        return;
      case "inboxRestoreHidden":
        this.store.restoreHidden();
        return;
      case "openPr":
        await vscode.commands.executeCommand("engineeringWorkbench.openPr", msg.projectKey, msg.repoSlug, msg.prId);
        return;
      case "openBuild":
        await vscode.commands.executeCommand("engineeringWorkbench.openBuild", msg.resultKey);
        return;
      case "createPrFromBranch":
        await vscode.commands.executeCommand("engineeringWorkbench.createPrFromBranch");
        return;
      case "configureConnection":
        await vscode.commands.executeCommand("engineeringWorkbench.configureConnection");
        return;
      case "runDoctor":
        await vscode.commands.executeCommand("engineeringWorkbench.doctor");
        return;
      default:
        await this.detailHandler?.(msg);
    }
  }

  dispose(): void {
    this.panel?.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
