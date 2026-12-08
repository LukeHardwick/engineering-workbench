import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { checkRxoCompatibility } from "../core/qosValidator.js";
import type {
  DdsQosProfile,
  HostToWebviewMessage,
  WebviewToHostMessage,
  WorkspaceSimSnapshot,
} from "../shared/types.js";

export class SimInspectorPanel {
  private panel?: vscode.WebviewPanel;
  private isReady = false;
  private latestSnapshot?: WorkspaceSimSnapshot;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly onRefresh: () => Promise<WorkspaceSimSnapshot>,
    private readonly onReveal: (filePath: string, line: number, column?: number) => Promise<void>,
  ) {}

  show(snapshot: WorkspaceSimSnapshot): void {
    this.latestSnapshot = snapshot;

    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        "simDomain.inspector",
        "DDS & HLA Sim Inspector",
        vscode.ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist")],
        },
      );
      this.isReady = false;
      this.panel.webview.onDidReceiveMessage((msg: WebviewToHostMessage) => {
        void this.handleMessage(msg);
      });
      this.panel.onDidDispose(() => {
        this.panel = undefined;
        this.isReady = false;
      });
      this.panel.webview.html = this.buildHtml(this.panel.webview);
    } else {
      this.panel.reveal(vscode.ViewColumn.Active);
    }

    if (this.isReady) {
      this.post({ type: "snapshot", data: snapshot });
    }
  }

  updateSnapshot(snapshot: WorkspaceSimSnapshot): void {
    this.latestSnapshot = snapshot;
    if (this.panel && this.isReady) {
      this.post({ type: "snapshot", data: snapshot });
    }
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
  }

  private post(message: HostToWebviewMessage): void {
    void this.panel?.webview.postMessage(message);
  }

  private async handleMessage(msg: WebviewToHostMessage): Promise<void> {
    switch (msg.type) {
      case "ready": {
        this.isReady = true;
        if (this.latestSnapshot) {
          this.post({ type: "snapshot", data: this.latestSnapshot });
        }
        break;
      }
      case "refresh": {
        const snap = await this.onRefresh();
        this.updateSnapshot(snap);
        break;
      }
      case "reveal": {
        await this.onReveal(msg.filePath, msg.line, msg.column);
        break;
      }
      case "checkRxo": {
        const allProfiles: DdsQosProfile[] = (this.latestSnapshot?.qosFiles ?? []).flatMap(
          (f) => f.profiles,
        );
        const findProfile = (key: string): DdsQosProfile | undefined =>
          allProfiles.find((p) => `${p.filePath}::${p.id}` === key) ??
          allProfiles.find((p) => p.id === key);
        const writer = findProfile(msg.writerProfileId);
        const reader = findProfile(msg.readerProfileId);
        if (writer && reader) {
          const result = checkRxoCompatibility(writer, reader);
          this.post({ type: "rxoResult", result });
        }
        break;
      }
    }
  }

  private buildHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString("hex");
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "dist", "webview.js"),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "dist", "webview.css"),
    );

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>DDS &amp; HLA Sim Inspector</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
