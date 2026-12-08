import {
  buildBranchName,
  isAuthError,
  type JiraTransition,
  type JiraTransitionField,
} from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import { readSettings, type ProviderBundle } from "../config/settings.js";
import {
  createGitBranchSafely,
  findLocalRepoForBitbucket,
  getGitWorkspaceContext,
  openLocalFileForBitbucketRepo,
} from "../git/gitContext.js";
import { buildBitbucketVirtualUri } from "../providers/bitbucketDiffProvider.js";
import type {
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
} from "../shared/protocol.js";
import type { DetailHost } from "./workbenchPanel.js";

function formatTransitionFieldValue(req: JiraTransitionField, val: string): unknown {
  if (req.schemaType === "array") {
    if (req.schemaItems === "option") return [{ value: val }];
    if (req.schemaItems === "string") return [val];
    return [{ name: val }];
  }
  if (req.schemaType === "option") {
    return { value: val };
  }
  if (
    req.key === "resolution" ||
    req.schemaType === "resolution" ||
    req.schemaType === "priority" ||
    req.schemaType === "version" ||
    req.schemaType === "component"
  ) {
    return { name: val };
  }
  return val;
}

/**
 * Loads and acts on detail views (issue, PR, build, board, create issue). Draws into
 * the Workbench's detail pane via its DetailHost rather than owning a panel.
 */
export class DetailPanelManager implements vscode.Disposable {
  private bundle: ProviderBundle;
  private lastBoardId?: number;
  private navSeq = 0;
  private createMetaSeq = 0;
  private createSessionSeq = 0;
  private readonly host: DetailHost;
  private readonly onMutated: () => void;
  private readonly onAuthExpired?: (service: "Jira" | "Bitbucket" | "Bamboo") => void;

  constructor(
    host: DetailHost,
    bundle: ProviderBundle,
    onMutated: () => void,
    onAuthExpired?: (service: "Jira" | "Bitbucket" | "Bamboo") => void,
  ) {
    this.host = host;
    this.bundle = bundle;
    this.onMutated = onMutated;
    this.onAuthExpired = onAuthExpired;
  }

  updateBundle(bundle: ProviderBundle): void {
    this.bundle = bundle;
  }

  private getCurrentUsername(): string {
    if (this.bundle.mode === "demo") {
      return "morgan";
    }
    const settings = readSettings();
    return settings.bitbucketUsername || settings.jiraUsername || "";
  }

  async showBoard(boardId?: number): Promise<void> {
    const seq = ++this.navSeq;
    const [boards, boardData] = await Promise.all([
      this.bundle.jira.listBoards(),
      this.bundle.jira.getBoardData(boardId ?? this.lastBoardId),
    ]);
    if (seq !== this.navSeq) return;
    this.lastBoardId = boardData.board.id;

    this.host.reveal();
    this.post({
      type: "showBoard",
      mode: this.bundle.mode,
      boards,
      boardData,
      currentUsername: this.getCurrentUsername(),
    });
  }

  async showCreateIssue(): Promise<void> {
    const seq = ++this.navSeq;
    const settings = readSettings();
    const [projects, recentIssues, epicIssues] = await Promise.all([
      this.bundle.jira.listProjects(),
      this.bundle.jira.listMyIssues("ORDER BY updated DESC").catch(() => []),
      this.bundle.jira.listMyIssues("issuetype = Epic ORDER BY updated DESC").catch(() => []),
    ]);
    if (seq !== this.navSeq) return;

    const selectedProjectKey = projects[0]?.key ?? "";
    const issueTypes = selectedProjectKey
      ? await this.bundle.jira.getCreateIssueTypes(selectedProjectKey)
      : [];
    if (seq !== this.navSeq) return;

    const defaultType =
      issueTypes.find((t) => t.name.toLowerCase() === "story") ?? issueTypes[0];
    const selectedIssueTypeId = defaultType?.id ?? "";
    const createFields =
      selectedProjectKey && selectedIssueTypeId
        ? await this.bundle.jira.getCreateFields(selectedProjectKey, selectedIssueTypeId)
        : [];
    if (seq !== this.navSeq) return;

    const epicMap = new Map<string, string>();
    for (const issue of recentIssues) {
      if (issue.epicKey && issue.epicName) {
        epicMap.set(issue.epicKey, issue.epicName);
      }
      if (issue.issueType.toLowerCase() === "epic") {
        epicMap.set(issue.key, issue.summary);
      }
    }
    for (const epic of epicIssues) {
      if (epic.issueType.toLowerCase() === "epic") {
        epicMap.set(epic.key, epic.summary);
      }
    }

    this.host.reveal();
    this.post({
      type: "showCreateIssue",
      sessionId: ++this.createSessionSeq,
      mode: this.bundle.mode,
      projects,
      selectedProjectKey,
      issueTypes,
      selectedIssueTypeId,
      createFields,
      pinnedCreateFields: settings.jiraPinnedCreateFields,
      jiraBaseUrl: settings.jiraBaseUrl || "https://jira.internal.example",
      existingIssues: recentIssues
        .slice(0, 25)
        .map((i) => ({ key: i.key, summary: i.summary, issueType: i.issueType })),
      epics: Array.from(epicMap.entries()).map(([key, name]) => ({ key, name })),
      canReturnToBoard: this.lastBoardId !== undefined,
    });
  }

  async showIssue(issueKey: string, fromBoard = false): Promise<void> {
    const seq = ++this.navSeq;
    const [issue, transitions] = await Promise.all([
      this.bundle.jira.getIssue(issueKey),
      this.bundle.jira.getTransitions(issueKey).catch(() => []),
    ]);
    if (seq !== this.navSeq) return;

    if (!issue) {
      vscode.window.showWarningMessage(`Jira issue ${issueKey} was not found.`);
      return;
    }

    this.host.reveal();
    this.post({
      type: "showIssue",
      mode: this.bundle.mode,
      issue,
      transitions,
      canReturnToBoard: fromBoard || this.lastBoardId !== undefined,
    });
  }

  async showPr(projectKey: string, repoSlug: string, prId: number): Promise<void> {
    const seq = ++this.navSeq;
    const [pr, localRepo] = await Promise.all([
      this.bundle.bitbucket.getPullRequest(projectKey, repoSlug, prId),
      findLocalRepoForBitbucket(projectKey, repoSlug),
    ]);
    if (seq !== this.navSeq) return;
    if (!pr) {
      vscode.window.showWarningMessage(`Pull request #${prId} was not found.`);
      return;
    }

    this.host.reveal();
    this.post({
      type: "showPr",
      mode: this.bundle.mode,
      pr,
      currentUsername: this.getCurrentUsername(),
      hasLocalRepo: localRepo !== undefined,
    });
  }

  async showBuild(resultKey: string): Promise<void> {
    const seq = ++this.navSeq;
    const build = await this.bundle.bamboo.getBuildDetail(resultKey);
    if (seq !== this.navSeq) return;
    if (!build) {
      vscode.window.showWarningMessage(`Bamboo build ${resultKey} was not found.`);
      return;
    }

    this.host.reveal();
    this.post({
      type: "showBuild",
      mode: this.bundle.mode,
      build,
    });
  }

  private post(message: ExtensionToWebviewMessage): void {
    this.host.post(message);
  }

  private async promptTransitionFields(
    issueKey: string,
    transition: JiraTransition,
  ): Promise<Record<string, unknown> | undefined> {
    const fields: Record<string, unknown> = {};
    for (const req of transition.requiredFields) {
      if (req.allowedValues && req.allowedValues.length > 0) {
        // oxlint-disable-next-line no-await-in-loop -- interactive prompts must run sequentially
        const picked = await vscode.window.showQuickPick(req.allowedValues, {
          placeHolder: `${issueKey} → ${transition.toStatus}: Select required ${req.name}`,
        });
        if (!picked) return undefined;
        fields[req.key] = formatTransitionFieldValue(req, picked);
      } else {
        // oxlint-disable-next-line no-await-in-loop -- interactive prompts must run sequentially
        const value = await vscode.window.showInputBox({
          prompt: `${issueKey} → ${transition.toStatus}: Enter required ${req.name}`,
        });
        if (!value) return undefined;
        fields[req.key] = formatTransitionFieldValue(req, value);
      }
    }
    return fields;
  }

  private serviceForMessage(msg: WebviewToExtensionMessage): "Jira" | "Bitbucket" | "Bamboo" {
    switch (msg.type) {
      case "setPrReviewStatus":
      case "addPrComment":
      case "openPrFileDiff":
      case "openPrLocalFile":
        return "Bitbucket";
      case "loadBuildJobLog":
      case "refreshBuild":
      case "triggerBuild":
      case "stopBuild":
        return "Bamboo";
      default:
        return "Jira";
    }
  }

  /** Handles detail-pane actions forwarded by the Workbench. */
  async handleMessage(msg: WebviewToExtensionMessage): Promise<void> {
    try {
      switch (msg.type) {
        case "openExternal": {
          let parsed: vscode.Uri;
          try {
            parsed = vscode.Uri.parse(msg.url, true);
          } catch {
            this.post({ type: "statusBanner", level: "error", text: "Blocked malformed URL." });
            break;
          }
          if (parsed.scheme === "https" || parsed.scheme === "http") {
            await vscode.env.openExternal(parsed);
          } else {
            this.post({
              type: "statusBanner",
              level: "error",
              text: `Blocked unsupported URL scheme: ${parsed.scheme}`,
            });
          }
          break;
        }
        case "openLinkedIssue": {
          await this.showIssue(msg.issueKey, true);
          break;
        }
        case "openBoard": {
          await this.showBoard(msg.boardId);
          break;
        }
        case "openCreateIssue": {
          await this.showCreateIssue();
          break;
        }
        case "loadProjectIssueTypes": {
          const metaSeq = ++this.createMetaSeq;
          const issueTypes = await this.bundle.jira.getCreateIssueTypes(msg.projectKey);
          if (metaSeq !== this.createMetaSeq) return;
          const defaultType =
            issueTypes.find((t) => t.name.toLowerCase() === "story") ?? issueTypes[0];
          const selectedIssueTypeId = defaultType?.id ?? "";
          const createFields = selectedIssueTypeId
            ? await this.bundle.jira.getCreateFields(msg.projectKey, selectedIssueTypeId)
            : [];
          if (metaSeq !== this.createMetaSeq) return;
          this.post({
            type: "issueTypesLoaded",
            projectKey: msg.projectKey,
            issueTypes,
            selectedIssueTypeId,
            createFields,
          });
          break;
        }
        case "loadIssueTypeFields": {
          const metaSeq = ++this.createMetaSeq;
          const createFields = await this.bundle.jira.getCreateFields(
            msg.projectKey,
            msg.issueTypeId,
          );
          if (metaSeq !== this.createMetaSeq) return;
          this.post({
            type: "issueTypeFieldsLoaded",
            projectKey: msg.projectKey,
            issueTypeId: msg.issueTypeId,
            createFields,
          });
          break;
        }
        case "submitCreateIssue": {
          const created = await this.bundle.jira.createIssue(msg.input);
          this.onMutated();
          await this.showIssue(created.key, this.lastBoardId !== undefined);
          this.post({
            type: "statusBanner",
            level: "info",
            text: `Created ${created.key}: ${created.summary}`,
          });
          break;
        }
        case "openPrFileDiff": {
          const basePath = msg.srcPath ?? msg.filePath;
          const baseUri = buildBitbucketVirtualUri(
            msg.projectKey,
            msg.repoSlug,
            basePath,
            msg.baseRef,
            msg.changeType === "ADD",
            msg.prId,
            "base",
          );
          const headUri = buildBitbucketVirtualUri(
            msg.projectKey,
            msg.repoSlug,
            msg.filePath,
            msg.headRef,
            msg.changeType === "DELETE",
            msg.prId,
            "head",
          );
          const title = `PR #${msg.prId}: ${msg.filePath} (${msg.baseRef} ↔ ${msg.headRef})`;
          await vscode.commands.executeCommand("vscode.diff", baseUri, headUri, title);
          break;
        }
        case "openPrLocalFile": {
          await openLocalFileForBitbucketRepo(msg.projectKey, msg.repoSlug, msg.filePath);
          break;
        }
        case "refreshBoard": {
          this.bundle.jira.invalidateCache();
          await this.showBoard(msg.boardId);
          break;
        }
        case "moveBoardIssue": {
          const transitions = await this.bundle.jira.getTransitions(msg.issueKey);
          const targetSet = new Set(msg.targetStatuses.map((s) => s.toLowerCase()));
          const match = transitions.find((t) => targetSet.has(t.toStatus.toLowerCase()));

          if (!match) {
            this.post({
              type: "statusBanner",
              level: "error",
              text: `No valid Jira transition from current status to ${msg.targetStatuses.join(" / ")} for ${msg.issueKey}.`,
            });
            return;
          }

          if (match.toCategory === "done") {
            const confirm = await vscode.window.showWarningMessage(
              `Move ${msg.issueKey} to '${match.toStatus}'?`,
              { modal: true },
              `Move to ${match.toStatus}`,
            );
            if (!confirm) return;
          }

          let fields: Record<string, unknown> | undefined;
          if (match.requiredFields.length > 0) {
            fields = await this.promptTransitionFields(msg.issueKey, match);
            if (!fields) return;
          }

          await this.bundle.jira.transitionIssue(msg.issueKey, match.id, fields);
          this.onMutated();
          await this.showBoard(msg.boardId);
          this.post({
            type: "statusBanner",
            level: "info",
            text: `Moved ${msg.issueKey} → ${match.toStatus}.`,
          });
          break;
        }
        case "createBranch": {
          const gitCtx = await getGitWorkspaceContext();
          if (!gitCtx) {
            this.post({
              type: "statusBanner",
              level: "error",
              text: "No Git repository open in workspace.",
            });
            return;
          }
          const suggested = buildBranchName(msg.issueKey, msg.summary, msg.issueType);
          const branchName = await vscode.window.showInputBox({
            prompt: `Create Git branch in '${gitCtx.folderName}' for ${msg.issueKey}`,
            value: suggested,
          });
          if (!branchName) return;
          const created = await createGitBranchSafely(gitCtx, branchName);
          if (!created) return;
          this.onMutated();
          this.post({
            type: "statusBanner",
            level: "info",
            text: `Checked out new branch: ${branchName}`,
          });
          break;
        }
        case "transitionIssue": {
          const transitions = await this.bundle.jira.getTransitions(msg.issueKey).catch(() => []);
          const target = transitions.find((t) => t.id === msg.transitionId);
          if (target?.toCategory === "done") {
            const confirm = await vscode.window.showWarningMessage(
              `Transition ${msg.issueKey} to '${target.toStatus}'?`,
              { modal: true },
              `Transition to ${target.toStatus}`,
            );
            if (!confirm) return;
          }
          await this.bundle.jira.transitionIssue(msg.issueKey, msg.transitionId, msg.fields);
          this.onMutated();
          await this.showIssue(msg.issueKey);
          this.post({
            type: "statusBanner",
            level: "info",
            text: `Updated status for ${msg.issueKey}.`,
          });
          break;
        }
        case "addJiraComment": {
          await this.bundle.jira.addComment(msg.issueKey, msg.body);
          await this.showIssue(msg.issueKey);
          this.post({ type: "statusBanner", level: "info", text: "Comment added." });
          break;
        }
        case "setPrReviewStatus": {
          if (msg.status === "APPROVED" && readSettings().confirmApprove) {
            const confirm = await vscode.window.showWarningMessage(
              `Approve PR #${msg.prId} in ${msg.projectKey}/${msg.repoSlug}?`,
              { modal: true },
              "Approve PR",
            );
            if (!confirm) return;
          }
          await this.bundle.bitbucket.setReviewStatus(
            msg.projectKey,
            msg.repoSlug,
            msg.prId,
            msg.status,
          );
          this.onMutated();
          await this.showPr(msg.projectKey, msg.repoSlug, msg.prId);
          this.post({
            type: "statusBanner",
            level: "info",
            text: `Review status set to ${msg.status}.`,
          });
          break;
        }
        case "addPrComment": {
          await this.bundle.bitbucket.addComment(
            msg.projectKey,
            msg.repoSlug,
            msg.prId,
            msg.text,
            undefined,
            undefined,
            msg.severity ?? "NORMAL",
          );
          this.onMutated();
          await this.showPr(msg.projectKey, msg.repoSlug, msg.prId);
          this.post({
            type: "statusBanner",
            level: "info",
            text: msg.severity === "BLOCKER" ? "PR task posted." : "PR comment posted.",
          });
          break;
        }
        case "loadBuildJobLog": {
          try {
            const log = await this.bundle.bamboo.getJobLog(msg.jobResultKey, 300);
            this.post({
              type: "buildJobLogLoaded",
              jobResultKey: msg.jobResultKey,
              log,
            });
          } catch (err) {
            const text = err instanceof Error ? err.message : String(err);
            this.post({
              type: "buildJobLogFailed",
              jobResultKey: msg.jobResultKey,
              error: text,
            });
            throw err;
          }
          break;
        }
        case "refreshBuild": {
          this.bundle.bamboo.invalidateCache();
          await this.showBuild(msg.resultKey);
          this.onMutated();
          break;
        }
        case "triggerBuild": {
          if (readSettings().confirmBuildActions) {
            const confirm = await vscode.window.showWarningMessage(
              `Trigger a new Bamboo build for plan ${msg.planKey}?`,
              { modal: true },
              "Trigger Build",
            );
            if (!confirm) return;
          }
          const queued = await this.bundle.bamboo.triggerBuild(msg.planKey);
          this.onMutated();
          await this.showBuild(queued.resultKey);
          this.post({
            type: "statusBanner",
            level: "info",
            text: `Queued Bamboo build ${queued.resultKey}.`,
          });
          break;
        }
        case "stopBuild": {
          if (readSettings().confirmBuildActions) {
            const confirm = await vscode.window.showWarningMessage(
              `Stop running Bamboo build ${msg.resultKey}?`,
              { modal: true },
              "Stop Build",
            );
            if (!confirm) return;
          }
          await this.bundle.bamboo.stopBuild(msg.resultKey);
          this.onMutated();
          await this.showBuild(msg.resultKey);
          this.post({
            type: "statusBanner",
            level: "info",
            text: `Stopped Bamboo build ${msg.resultKey}.`,
          });
          break;
        }
      }
    } catch (err) {
      if (isAuthError(err)) {
        this.onAuthExpired?.(this.serviceForMessage(msg));
      }
      const text = err instanceof Error ? err.message : String(err);
      this.post({ type: "statusBanner", level: "error", text });
    }
  }

  dispose(): void {
    // The Workbench owns the panel.
  }
}
