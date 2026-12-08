import {
  isAuthError,
  type BitbucketComment,
  type BitbucketCommentSeverity,
} from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import type { ProviderBundle } from "../config/settings.js";
import { parseBitbucketVirtualUri } from "./bitbucketDiffProvider.js";

function toVsCodeComment(c: BitbucketComment): vscode.Comment {
  const isTask = c.severity === "BLOCKER";
  return {
    author: { name: c.author },
    label: isTask ? `Task (${c.state ?? "OPEN"})` : "Comment",
    body: new vscode.MarkdownString(c.text),
    mode: vscode.CommentMode.Preview,
    timestamp: new Date(c.createdDate),
  };
}

/**
 * Renders Bitbucket PR inline comments directly inside virtual `engineering-workbench-bb:` diff
 * editors and lets reviewers post new line-anchored comments via VS Code's native
 * CommentController UI.
 */
export class BitbucketPrCommentController implements vscode.Disposable {
  private readonly controller: vscode.CommentController;
  private readonly threadsByDocUri = new Map<string, vscode.CommentThread[]>();
  /** Bitbucket id of the top-level comment behind each thread, so replies stay in that thread. */
  private readonly rootCommentIds = new WeakMap<vscode.CommentThread, number>();
  private readonly disposables: vscode.Disposable[] = [];
  private bundle: ProviderBundle;
  private readonly onMutated: () => void;
  private readonly onAuthExpired: (service: "Jira" | "Bitbucket" | "Bamboo") => void;

  constructor(
    bundle: ProviderBundle,
    onMutated: () => void,
    onAuthExpired: (service: "Jira" | "Bitbucket" | "Bamboo") => void,
  ) {
    this.bundle = bundle;
    this.onMutated = onMutated;
    this.onAuthExpired = onAuthExpired;

    this.controller = vscode.comments.createCommentController(
      "engineeringWorkbench.prComments",
      "Bitbucket PR Comments",
    );
    this.controller.options = {
      prompt: "Reply...",
      placeHolder: "Add a Bitbucket PR review comment...",
    };
    this.controller.commentingRangeProvider = {
      provideCommentingRanges: (document) => {
        const parsed = parseBitbucketVirtualUri(document.uri);
        if (!parsed || parsed.empty || parsed.prId === undefined || parsed.side === "base") {
          return [];
        }
        const lastLine = Math.max(0, document.lineCount - 1);
        return [new vscode.Range(0, 0, lastLine, 0)];
      },
    };

    this.disposables.push(
      this.controller,
      vscode.workspace.onDidOpenTextDocument((doc) => {
        void this.syncDocument(doc);
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        this.clearThreadsForUri(doc.uri.toString());
      }),
      vscode.commands.registerCommand(
        "engineeringWorkbench.createPrInlineComment",
        async (reply: vscode.CommentReply) => {
          await this.handleCreateInlineComment(reply, "NORMAL");
        },
      ),
      vscode.commands.registerCommand(
        "engineeringWorkbench.createPrInlineTask",
        async (reply: vscode.CommentReply) => {
          await this.handleCreateInlineComment(reply, "BLOCKER");
        },
      ),
    );

    for (const doc of vscode.workspace.textDocuments) {
      void this.syncDocument(doc);
    }
  }

  updateBundle(bundle: ProviderBundle): void {
    this.bundle = bundle;
    this.refreshOpenDocs();
  }

  refreshOpenDocs(): void {
    for (const doc of vscode.workspace.textDocuments) {
      void this.syncDocument(doc);
    }
  }

  private clearThreadsForUri(uriKey: string): void {
    const existing = this.threadsByDocUri.get(uriKey);
    if (!existing) return;
    for (const thread of existing) {
      thread.dispose();
    }
    this.threadsByDocUri.delete(uriKey);
  }

  private async syncDocument(doc: vscode.TextDocument): Promise<void> {
    const parsed = parseBitbucketVirtualUri(doc.uri);
    if (!parsed || parsed.empty || parsed.prId === undefined || parsed.side === "base") {
      return;
    }

    const uriKey = doc.uri.toString();
    try {
      const pr = await this.bundle.bitbucket.getPullRequest(
        parsed.projectKey,
        parsed.repoSlug,
        parsed.prId,
      );
      this.clearThreadsForUri(uriKey);
      if (!pr?.comments || pr.comments.length === 0) {
        return;
      }

      const fileComments = pr.comments.filter(
        (c) =>
          c.filePath &&
          // Anchors on the old file ("FROM", e.g. removed lines) don't map onto this new-file document.
          c.fileType !== "FROM" &&
          c.filePath.replace(/^\/+/, "") === parsed.filePath.replace(/^\/+/, ""),
      );
      if (fileComments.length === 0) {
        return;
      }

      // One VS Code thread per Bitbucket thread (top-level comment plus its replies).
      const byRoot = new Map<number, BitbucketComment[]>();
      for (const c of fileComments) {
        const root = c.parentId ?? c.id;
        const list = byRoot.get(root) ?? [];
        list.push(c);
        byRoot.set(root, list);
      }

      const createdThreads: vscode.CommentThread[] = [];
      for (const [rootId, comments] of byRoot.entries()) {
        // oxlint-disable-next-line unicorn/no-array-sort -- sorts the local per-thread list in place
        comments.sort((a, b) => a.createdDate - b.createdDate);
        const lineNum = Math.max(1, comments[0]?.line ?? 1);
        const zeroBased = Math.min(Math.max(0, lineNum - 1), Math.max(0, doc.lineCount - 1));
        const range = new vscode.Range(zeroBased, 0, zeroBased, 0);
        const thread = this.controller.createCommentThread(
          doc.uri,
          range,
          comments.map(toVsCodeComment),
        );
        thread.label = `PR #${parsed.prId} · Line ${lineNum}`;
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
        thread.canReply = true;
        this.rootCommentIds.set(thread, rootId);
        createdThreads.push(thread);
      }
      this.threadsByDocUri.set(uriKey, createdThreads);
    } catch (err) {
      if (isAuthError(err)) {
        this.onAuthExpired("Bitbucket");
      }
    }
  }

  private async handleCreateInlineComment(
    reply: vscode.CommentReply,
    severity: BitbucketCommentSeverity,
  ): Promise<void> {
    const text = reply.text.trim();
    if (!text) return;

    const { thread } = reply;
    const parsed = parseBitbucketVirtualUri(thread.uri);
    if (!parsed || parsed.prId === undefined) {
      vscode.window.showWarningMessage("Cannot post comment: missing Bitbucket PR context.");
      return;
    }

    const line = (thread.range?.start.line ?? 0) + 1;
    // Replying in an existing Bitbucket thread: post as a reply, not a new anchored comment.
    const parentId = this.rootCommentIds.get(thread);
    try {
      await this.bundle.bitbucket.addComment(
        parsed.projectKey,
        parsed.repoSlug,
        parsed.prId,
        text,
        undefined,
        parentId === undefined ? { filePath: parsed.filePath, line } : undefined,
        severity,
        parentId,
      );

      const newComment: vscode.Comment = {
        author: { name: "You" },
        label: severity === "BLOCKER" ? "Task (OPEN)" : "Comment",
        body: new vscode.MarkdownString(text),
        mode: vscode.CommentMode.Preview,
        timestamp: new Date(),
      };
      if (parentId === undefined && !this.isTracked(thread)) {
        // A thread the user just started in the editor: the refresh below rebuilds it from
        // Bitbucket (with its real id), so drop this local copy to avoid showing it twice.
        thread.dispose();
      } else {
        thread.comments = [...thread.comments, newComment];
        thread.label = `PR #${parsed.prId} · Line ${line}`;
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
      }
      this.onMutated();
    } catch (err) {
      if (isAuthError(err)) {
        this.onAuthExpired("Bitbucket");
      } else {
        vscode.window.showErrorMessage(
          `Failed to post inline PR ${severity === "BLOCKER" ? "task" : "comment"}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  private isTracked(thread: vscode.CommentThread): boolean {
    return (this.threadsByDocUri.get(thread.uri.toString()) ?? []).includes(thread);
  }

  dispose(): void {
    for (const uriKey of Array.from(this.threadsByDocUri.keys())) {
      this.clearThreadsForUri(uriKey);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
