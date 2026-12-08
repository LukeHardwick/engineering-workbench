import { extractFirstJiraKey } from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import { readSettings, type ProviderBundle } from "../config/settings.js";

const JIRA_WORD_REGEX = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/;

/**
 * Lightweight, zero-overhead HoverProvider for Jira keys in Java/C#/C++/Markdown.
 * Short-circuits on regex mismatch and honors VS Code's CancellationToken immediately.
 */
export class JiraHoverProvider implements vscode.HoverProvider {
  private bundle: ProviderBundle;

  constructor(bundle: ProviderBundle) {
    this.bundle = bundle;
  }

  updateBundle(bundle: ProviderBundle): void {
    this.bundle = bundle;
  }

  async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.Hover | undefined> {
    if (!readSettings().hoverEnabled) {
      return undefined;
    }

    const range = document.getWordRangeAtPosition(position, JIRA_WORD_REGEX);
    if (!range) {
      return undefined;
    }

    const key = extractFirstJiraKey(document.getText(range));
    if (!key) {
      return undefined;
    }

    const controller = new AbortController();
    const cancelSub = token.onCancellationRequested(() => controller.abort());

    try {
      const issue = await this.bundle.jira.getIssue(key, controller.signal);
      if (!issue || token.isCancellationRequested) {
        return undefined;
      }

      const md = new vscode.MarkdownString();
      md.isTrusted = { enabledCommands: ["engineeringWorkbench.openIssue"] };
      md.appendMarkdown(`**${issue.key}** — `);
      md.appendText(issue.summary);
      md.appendMarkdown("\n\nStatus: ");
      md.appendText(issue.status);
      md.appendMarkdown(" · Priority: ");
      md.appendText(issue.priority);
      md.appendMarkdown(" · Assignee: ");
      md.appendText(issue.assignee?.displayName ?? "Unassigned");
      md.appendMarkdown("\n\n");

      const openCmd = vscode.Uri.parse(
        `command:engineeringWorkbench.openIssue?${encodeURIComponent(JSON.stringify([issue.key]))}`,
      );
      md.appendMarkdown(`[Open in Workbench](${openCmd.toString()})`);

      try {
        const browseUri = vscode.Uri.parse(issue.browseUrl, true);
        if (browseUri.scheme === "https" || browseUri.scheme === "http") {
          md.appendMarkdown(` · [Open in Browser](${browseUri.toString()})`);
        }
      } catch {
        // Ignore malformed browseUrl
      }

      return new vscode.Hover(md, range);
    } catch {
      return undefined;
    } finally {
      cancelSub.dispose();
    }
  }
}
