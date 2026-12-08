import {
  buildBranchName,
  isAuthError,
  type BambooBuildState,
  type BambooBuildSummary,
  type JiraIssue,
} from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import { JIRA_FILTER_PRESETS, JIRA_GROUP_OPTIONS } from "./core/jiraPresets.js";
import { OfflineSnapshotStore } from "./core/offlineStore.js";
import { runConfigureConnectionWizard } from "./commands/configureAuth.js";
import { runEngineeringWorkbenchDoctor } from "./commands/doctor.js";
import { createProviders, readSettings, type ProviderBundle } from "./config/settings.js";
import {
  createGitBranchSafely,
  ensureTrustedForGit,
  getGitWorkspaceContext,
  openLocalFileForBitbucketRepo,
} from "./git/gitContext.js";
import {
  buildAutoPrDescription,
  findRepoPrTemplate,
  getBranchCommitMessages,
  getRememberedReviewers,
  parseReviewerList,
  saveRememberedReviewers,
} from "./git/prErgonomics.js";
import { BitbucketPrCommentController } from "./providers/bitbucketCommentController.js";
import {
  BITBUCKET_DIFF_SCHEME,
  BitbucketDiffContentProvider,
  parseBitbucketVirtualUri,
} from "./providers/bitbucketDiffProvider.js";
import { registerInboxCommands } from "./inbox/inboxCommands.js";
import { InboxStore } from "./inbox/inboxStore.js";
import { JiraHoverProvider } from "./providers/jiraHoverProvider.js";
import { InboxTreeProvider } from "./views/inboxTreeProvider.js";
import { WorkbenchPanel } from "./views/workbenchPanel.js";
import { DetailPanelManager } from "./views/detailPanel.js";
import { WorkbenchData } from "./workbench/workbenchData.js";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  let bundle: ProviderBundle = await createProviders(context.secrets);
  let authPromptShown = false;

  const handleAuthExpired = (service: "Jira" | "Bitbucket" | "Bamboo") => {
    if (authPromptShown) return;
    authPromptShown = true;
    void vscode.window
      .showWarningMessage(
        `${service} authentication expired or was rejected (401/403).`,
        "Re-authenticate",
      )
      .then(
        (choice) => {
          authPromptShown = false;
          if (choice === "Re-authenticate") {
            void vscode.commands.executeCommand("engineeringWorkbench.configureConnection");
          }
        },
        () => {
          authPromptShown = false;
        },
      );
  };

  const handleCommandError = (
    service: "Jira" | "Bitbucket" | "Bamboo",
    action: string,
    err: unknown,
  ) => {
    if (isAuthError(err)) {
      handleAuthExpired(service);
      return;
    }
    vscode.window.showErrorMessage(
      `${action} failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  };

  const offlineCache = new OfflineSnapshotStore(context.globalState);
  const hoverProvider = new JiraHoverProvider(bundle);
  const diffProvider = new BitbucketDiffContentProvider(bundle);
  const doctorOutput = vscode.window.createOutputChannel("Workbench Doctor");

  let prComments: BitbucketPrCommentController | undefined;

  const inboxStore = new InboxStore(bundle, context.globalState, handleAuthExpired);
  const inboxTree = new InboxTreeProvider(inboxStore);
  const inboxView = vscode.window.createTreeView("engineeringWorkbench.inbox", { treeDataProvider: inboxTree });
  const updateInboxBadge = () => {
    const snap = inboxStore.snapshot();
    inboxView.badge =
      snap.unreadActionable > 0
        ? {
            value: snap.unreadActionable,
            tooltip: `${snap.unreadActionable} new item${snap.unreadActionable === 1 ? "" : "s"} need your attention`,
          }
        : undefined;
    inboxView.description = snap.loaded ? `${snap.visible.length}` : undefined;
  };
  context.subscriptions.push(
    inboxStore,
    inboxTree,
    inboxView,
    inboxStore.onDidChange(updateInboxBadge),
    ...registerInboxCommands(inboxStore),
  );
  const workbenchData = new WorkbenchData(
    () => bundle,
    context.globalState,
    offlineCache,
    handleAuthExpired,
  );
  const workbench = new WorkbenchPanel(context.extensionUri, inboxStore, workbenchData, () => bundle.mode);
  context.subscriptions.push(
    workbench,
    vscode.commands.registerCommand("engineeringWorkbench.openWorkbench", () => workbench.show()),
  );
  inboxStore.start();

  const refreshAll = () => {
    // Invalidate each provider once, then reload every consumer without invalidating
    // again, so the inbox and the trees share one set of in-flight requests.
    bundle.jira.invalidateCache();
    bundle.bitbucket.invalidateCache();
    bundle.bamboo.invalidateCache();
    void inboxStore.reload();
    workbench.refreshLists();
    prComments?.refreshOpenDocs();
    void updateStatusBar();
  };

  prComments = new BitbucketPrCommentController(bundle, refreshAll, handleAuthExpired);

  const detailPanel = new DetailPanelManager(workbench, bundle, refreshAll, handleAuthExpired);
  workbench.setDetailHandler((msg) => detailPanel.handleMessage(msg));

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  statusBar.command = "engineeringWorkbench.openWorkbench";

  const bambooStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
  context.subscriptions.push(
    statusBar,
    bambooStatusBar,
    doctorOutput,
    prComments,
  );

  let statusBarSeq = 0;
  const lastBranchBuildStates = new Map<string, BambooBuildState>();

  async function updateStatusBar(): Promise<void> {
    const seq = ++statusBarSeq;
    const gitCtx = await getGitWorkspaceContext();
    if (seq !== statusBarSeq) return;

    const modeBadge = bundle.mode === "demo" ? "Demo" : "Live";
    statusBar.text = gitCtx?.jiraKey
      ? `$(layers) Workbench (${modeBadge}): ${gitCtx.jiraKey}`
      : `$(layers) Workbench (${modeBadge})`;
    statusBar.tooltip = "Click to open the Engineering Workbench";
    statusBar.show();

    try {
      let branchBuild: BambooBuildSummary | undefined;
      if (gitCtx?.branchName && !gitCtx.isDetached) {
        branchBuild = await bundle.bamboo.getLatestBuildForBranch(gitCtx.branchName);
      }
      if (seq !== statusBarSeq) return;

      if (!branchBuild && bundle.mode === "demo") {
        const recent = await bundle.bamboo.listRecentBuilds(undefined, 1);
        branchBuild = recent[0];
      }
      if (seq !== statusBarSeq) return;

      if (branchBuild) {
        const prevState = lastBranchBuildStates.get(branchBuild.resultKey);
        if (
          (prevState === "InProgress" || prevState === "Queued") &&
          (branchBuild.state === "Successful" || branchBuild.state === "Failed") &&
          readSettings().bambooNotifyOnBuildFinish
        ) {
          const msg =
            branchBuild.state === "Successful"
              ? `Bamboo build ${branchBuild.resultKey} (${branchBuild.branchName}) passed.`
              : `Bamboo build ${branchBuild.resultKey} (${branchBuild.branchName}) failed${branchBuild.failedTestCount > 0 ? ` (${branchBuild.failedTestCount} failed test${branchBuild.failedTestCount === 1 ? "" : "s"})` : ""}.`;
          const notify =
            branchBuild.state === "Successful"
              ? vscode.window.showInformationMessage
              : vscode.window.showErrorMessage;
          void notify(msg, "Inspect Build").then((choice) => {
            if (choice === "Inspect Build") {
              void vscode.commands.executeCommand("engineeringWorkbench.openBuild", branchBuild.resultKey);
            }
          });
        }
        lastBranchBuildStates.set(branchBuild.resultKey, branchBuild.state);
        if (lastBranchBuildStates.size > 25) {
          const oldest = lastBranchBuildStates.keys().next().value;
          if (oldest !== undefined) lastBranchBuildStates.delete(oldest);
        }

        const icon =
          branchBuild.state === "Successful"
            ? "$(pass)"
            : branchBuild.state === "Failed"
              ? "$(error)"
              : branchBuild.state === "InProgress"
                ? "$(sync~spin)"
                : "$(clock)";
        bambooStatusBar.text = `${icon} ${branchBuild.resultKey}`;
        bambooStatusBar.tooltip = `${branchBuild.planName} (${branchBuild.branchName}) — ${branchBuild.state}. Click to inspect build.`;
        bambooStatusBar.command = {
          command: "engineeringWorkbench.openBuild",
          title: "Open Bamboo Build",
          arguments: [branchBuild.resultKey],
        };
        bambooStatusBar.backgroundColor =
          branchBuild.state === "Failed"
            ? new vscode.ThemeColor("statusBarItem.errorBackground")
            : undefined;
        bambooStatusBar.show();
      } else {
        bambooStatusBar.hide();
      }
    } catch {
      if (seq === statusBarSeq) {
        bambooStatusBar.hide();
      }
    }
  }

  let reloadInFlight: Promise<void> | undefined;
  let reloadPending = false;
  let configReloadTimer: ReturnType<typeof setTimeout> | undefined;
  let autoRefreshTimer: ReturnType<typeof setInterval> | undefined;
  let pendingRefreshOnFocus = false;

  function configureAutoRefresh(): void {
    if (autoRefreshTimer) {
      clearInterval(autoRefreshTimer);
      autoRefreshTimer = undefined;
    }
    const intervalMinutes = readSettings().refreshIntervalMinutes;
    if (intervalMinutes > 0) {
      autoRefreshTimer = setInterval(() => {
        if (vscode.window.state.focused) {
          refreshAll();
        } else {
          pendingRefreshOnFocus = true;
        }
      }, intervalMinutes * 60_000);
    }
  }

  async function runReloadOnce(): Promise<void> {
    authPromptShown = false;
    let nextBundle: ProviderBundle;
    try {
      nextBundle = await createProviders(context.secrets);
    } catch (err) {
      vscode.window.showErrorMessage(
        `Failed to reload Engineering Workbench providers: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    const oldBundle = bundle;
    bundle = nextBundle;
    oldBundle.dispose();

    inboxStore.updateBundle(bundle);
    workbench.refreshLists();
    hoverProvider.updateBundle(bundle);
    diffProvider.updateBundle(bundle);
    prComments?.updateBundle(bundle);
    detailPanel.updateBundle(bundle);
    configureAutoRefresh();
    await updateStatusBar();

    for (const warning of bundle.warnings) {
      vscode.window.showWarningMessage(warning);
    }
  }

  async function reloadProviders(): Promise<void> {
    if (configReloadTimer) {
      clearTimeout(configReloadTimer);
      configReloadTimer = undefined;
    }
    if (reloadInFlight) {
      reloadPending = true;
      await reloadInFlight;
      return;
    }
    reloadInFlight = (async () => {
      do {
        reloadPending = false;
        // oxlint-disable-next-line no-await-in-loop -- serialized provider reload loop
        await runReloadOnce();
      } while (reloadPending);
    })().finally(() => {
      reloadInFlight = undefined;
    });
    await reloadInFlight;
  }

  let lastActiveFolderPath: string | undefined;

  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(BITBUCKET_DIFF_SCHEME, diffProvider),
    vscode.languages.registerHoverProvider(
      [
        { language: "java" },
        { language: "csharp" },
        { language: "cpp" },
        { language: "c" },
        { language: "markdown" },
      ],
      hoverProvider,
    ),
    detailPanel,
    {
      dispose: () => {
        if (configReloadTimer) {
          clearTimeout(configReloadTimer);
          configReloadTimer = undefined;
        }
        if (autoRefreshTimer) {
          clearInterval(autoRefreshTimer);
          autoRefreshTimer = undefined;
        }
        bundle.dispose();
      },
    },
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused && pendingRefreshOnFocus) {
        pendingRefreshOnFocus = false;
        refreshAll();
      }
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor) return;
      const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
      const folderPath = folder?.uri.fsPath;
      if (folderPath && folderPath !== lastActiveFolderPath) {
        lastActiveFolderPath = folderPath;
        workbench.refreshLists();
        void updateStatusBar();
      }
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      workbench.refreshLists();
      void updateStatusBar();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("engineeringWorkbench")) {
        if (configReloadTimer) {
          clearTimeout(configReloadTimer);
        }
        configReloadTimer = setTimeout(() => {
          configReloadTimer = undefined;
          void reloadProviders();
        }, 150);
      }
    }),
    vscode.commands.registerCommand("engineeringWorkbench.refreshAll", refreshAll),
    vscode.commands.registerCommand("engineeringWorkbench.configureConnection", () =>
      runConfigureConnectionWizard(context.secrets, reloadProviders),
    ),
    vscode.commands.registerCommand("engineeringWorkbench.doctor", () =>
      runEngineeringWorkbenchDoctor(bundle, doctorOutput),
    ),
    vscode.commands.registerCommand("engineeringWorkbench.openBoard", async () => {
      try {
        await detailPanel.showBoard();
      } catch (err) {
        handleCommandError("Jira", "Open Jira Board", err);
      }
    }),
    vscode.commands.registerCommand("engineeringWorkbench.createIssue", async () => {
      try {
        await detailPanel.showCreateIssue();
      } catch (err) {
        handleCommandError("Jira", "Open Create Issue", err);
      }
    }),
    vscode.commands.registerCommand("engineeringWorkbench.selectJiraFilter", async () => {
      const picked = await vscode.window.showQuickPick(
        JIRA_FILTER_PRESETS.map((preset) => ({
          label: preset.label,
          description: preset.id === workbenchData.activePreset.id ? "Active" : undefined,
          preset,
        })),
        { placeHolder: "Select the Jira filter for the Workbench Issues tab" },
      );
      if (!picked) return;
      workbenchData.setPreset(picked.preset.id);
      workbench.show();
      workbench.reloadIssues();
    }),
    vscode.commands.registerCommand("engineeringWorkbench.selectJiraGroupBy", async () => {
      const picked = await vscode.window.showQuickPick(
        JIRA_GROUP_OPTIONS.map((option) => ({
          label: option.label,
          description: option.id === workbenchData.activeGroupBy ? "Active" : undefined,
          detail: option.description,
          option,
        })),
        { placeHolder: "Choose how to group issues in the Workbench Issues tab" },
      );
      if (!picked) return;
      workbenchData.setGroupBy(picked.option.id);
      workbench.show();
      workbench.reloadIssues();
    }),
    vscode.commands.registerCommand("engineeringWorkbench.openLocalFileFromDiff", async (resourceUri?: vscode.Uri) => {
      const activeEditor = vscode.window.activeTextEditor;
      const targetUri = resourceUri ?? activeEditor?.document.uri;
      if (!targetUri) return;
      const parsed = parseBitbucketVirtualUri(targetUri);
      if (!parsed) {
        vscode.window.showInformationMessage("Active editor is not a Bitbucket PR diff file.");
        return;
      }
      const lineNumber =
        activeEditor?.document.uri.toString() === targetUri.toString()
          ? activeEditor.selection.active.line
          : undefined;
      await openLocalFileForBitbucketRepo(
        parsed.projectKey,
        parsed.repoSlug,
        parsed.filePath,
        lineNumber,
      );
    }),
    vscode.commands.registerCommand("engineeringWorkbench.openIssue", async (issueKey?: string) => {
      if (!issueKey) return;
      try {
        await detailPanel.showIssue(issueKey);
      } catch (err) {
        handleCommandError("Jira", `Open ${issueKey}`, err);
      }
    }),
    vscode.commands.registerCommand(
      "engineeringWorkbench.openPr",
      async (projectKey?: string, repoSlug?: string, prId?: number) => {
        if (!projectKey || !repoSlug || prId === undefined) return;
        try {
          await detailPanel.showPr(projectKey, repoSlug, prId);
        } catch (err) {
          handleCommandError("Bitbucket", `Open PR #${prId}`, err);
        }
      },
    ),
    vscode.commands.registerCommand("engineeringWorkbench.openBuild", async (resultKey?: string) => {
      if (!resultKey) return;
      try {
        await detailPanel.showBuild(resultKey);
      } catch (err) {
        handleCommandError("Bamboo", `Open build ${resultKey}`, err);
      }
    }),
    vscode.commands.registerCommand(
      "engineeringWorkbench.triggerBuild",
      async (node?: { build?: BambooBuildSummary } | string) => {
        try {
          let planKey = typeof node === "string" ? node : node?.build?.planKey;
          if (!planKey) {
            const plans = await bundle.bamboo.listPlans();
            const picked = await vscode.window.showQuickPick(
              plans.map((p) => ({
                label: p.shortName,
                description: p.key,
                detail: p.projectName,
                planKey: p.key,
              })),
              { placeHolder: "Select a Bamboo build plan to trigger" },
            );
            if (!picked) return;
            planKey = picked.planKey;
          }
          const settings = readSettings();
          if (settings.confirmBuildActions) {
            const choice = await vscode.window.showWarningMessage(
              `Trigger a new Bamboo build for plan ${planKey}?`,
              { modal: true },
              "Trigger Build",
            );
            if (choice !== "Trigger Build") return;
          }
          const queued = await bundle.bamboo.triggerBuild(planKey);
          vscode.window.showInformationMessage(`Queued Bamboo build ${queued.resultKey}.`);
          refreshAll();
          await detailPanel.showBuild(queued.resultKey);
        } catch (err) {
          handleCommandError("Bamboo", "Trigger Bamboo build", err);
        }
      },
    ),
    vscode.commands.registerCommand(
      "engineeringWorkbench.stopBuild",
      async (node?: { build?: BambooBuildSummary } | string) => {
        try {
          const resultKey = typeof node === "string" ? node : node?.build?.resultKey;
          if (!resultKey) return;
          const settings = readSettings();
          if (settings.confirmBuildActions) {
            const choice = await vscode.window.showWarningMessage(
              `Stop running Bamboo build ${resultKey}?`,
              { modal: true },
              "Stop Build",
            );
            if (choice !== "Stop Build") return;
          }
          await bundle.bamboo.stopBuild(resultKey);
          vscode.window.showInformationMessage(`Stopped Bamboo build ${resultKey}.`);
          refreshAll();
        } catch (err) {
          handleCommandError("Bamboo", "Stop Bamboo build", err);
        }
      },
    ),
    vscode.commands.registerCommand(
      "engineeringWorkbench.createBranchFromIssue",
      async (arg?: string | { issue?: JiraIssue }) => {
        if (!ensureTrustedForGit(true)) return;
        const issue =
          typeof arg === "string" ? await bundle.jira.getIssue(arg).catch(() => undefined) : arg?.issue;
        if (!issue) return;
        const gitCtx = await getGitWorkspaceContext();
        if (!gitCtx) {
          vscode.window.showErrorMessage("Open a Git repository folder first.");
          return;
        }
        const suggested = buildBranchName(issue.key, issue.summary, issue.issueType);
        const branchName = await vscode.window.showInputBox({
          prompt: `Create Git branch in '${gitCtx.folderName}' for ${issue.key}`,
          value: suggested,
        });
        if (!branchName) return;
        const created = await createGitBranchSafely(gitCtx, branchName);
        if (!created) return;
        vscode.window.showInformationMessage(`Created and checked out branch ${branchName.trim()}`);
        refreshAll();
      },
    ),
    vscode.commands.registerCommand("engineeringWorkbench.createPrFromBranch", async () => {
      try {
        if (!ensureTrustedForGit(true)) return;
        const gitCtx = await getGitWorkspaceContext();
        if (!gitCtx) {
          vscode.window.showErrorMessage("No Git repository open in workspace.");
          return;
        }
        if (gitCtx.isDetached) {
          vscode.window.showErrorMessage(
            "Cannot create a Pull Request from a detached HEAD. Check out a branch first.",
          );
          return;
        }
        const projectKey =
          gitCtx.projectKey ??
          (await vscode.window.showInputBox({ prompt: "Bitbucket Project Key (e.g. SIM)" }));
        if (!projectKey) return;
        const repoSlug =
          gitCtx.repoSlug ??
          (await vscode.window.showInputBox({ prompt: "Bitbucket Repository Slug" }));
        if (!repoSlug) return;
        const targetBranch = await vscode.window.showInputBox({
          prompt: "Target branch",
          value: "develop",
        });
        if (!targetBranch) return;
        const title = await vscode.window.showInputBox({
          prompt: "Pull request title",
          value: gitCtx.jiraKey ? `${gitCtx.jiraKey}: ${gitCtx.branchName}` : gitCtx.branchName,
        });
        if (!title) return;

        const [repoTemplate, commits] = await Promise.all([
          findRepoPrTemplate(gitCtx.cwd),
          getBranchCommitMessages(gitCtx.cwd, targetBranch),
        ]);
        const autoDescription = buildAutoPrDescription({
          jiraKey: gitCtx.jiraKey,
          template: repoTemplate?.content,
          commits,
        });

        let description = autoDescription;
        if (autoDescription) {
          const sourceSummary = [
            repoTemplate ? `template (${repoTemplate.relativePath})` : undefined,
            commits.length > 0
              ? `${commits.length} commit${commits.length === 1 ? "" : "s"}`
              : undefined,
            gitCtx.jiraKey ? `Jira ${gitCtx.jiraKey}` : undefined,
          ]
            .filter(Boolean)
            .join(" + ");

          const descChoice = await vscode.window.showQuickPick(
            [
              {
                id: "auto" as const,
                label: "$(sparkle) Use auto-filled PR description",
                description: sourceSummary,
                detail: autoDescription.split("\n").slice(0, 2).join("  |  "),
              },
              {
                id: "custom" as const,
                label: "$(edit) Enter custom description",
                description: "Single-line quick summary",
              },
              {
                id: "empty" as const,
                label: "$(circle-slash) Leave description blank",
              },
            ],
            { placeHolder: "Choose Pull Request description" },
          );
          if (!descChoice) return;
          if (descChoice.id === "empty") {
            description = "";
          } else if (descChoice.id === "custom") {
            const custom = await vscode.window.showInputBox({
              prompt: "Pull request description",
              value: gitCtx.jiraKey ? `Linked Jira issue: ${gitCtx.jiraKey}` : "",
            });
            if (custom === undefined) return;
            description = custom;
          }
        } else {
          const custom = await vscode.window.showInputBox({
            prompt: "Pull request description (optional)",
            value: "",
          });
          if (custom === undefined) return;
          description = custom;
        }

        const settings = readSettings();
        const savedReviewers = getRememberedReviewers(
          context.globalState,
          projectKey,
          repoSlug,
          settings.bitbucketDefaultReviewers,
        );
        const reviewerInput = await vscode.window.showInputBox({
          prompt: `Reviewers for ${projectKey}/${repoSlug} (comma-separated usernames, remembered per repo)`,
          value: savedReviewers.join(", "),
          placeHolder: "e.g. alex, jordan (leave blank for none)",
        });
        if (reviewerInput === undefined) return;
        const reviewerUsernames = parseReviewerList(reviewerInput);
        await saveRememberedReviewers(
          context.globalState,
          projectKey,
          repoSlug,
          reviewerUsernames,
        );

        const created = await bundle.bitbucket.createPullRequest({
          projectKey,
          repoSlug,
          title,
          description,
          sourceBranch: gitCtx.branchName,
          targetBranch,
          reviewerUsernames: reviewerUsernames.length > 0 ? reviewerUsernames : undefined,
        });
        vscode.window.showInformationMessage(`Created PR #${created.id}: ${created.title}`);
        refreshAll();
        await detailPanel.showPr(created.projectKey, created.repoSlug, created.id);
      } catch (err) {
        handleCommandError("Bitbucket", "Create Pull Request", err);
      }
    }),
    vscode.commands.registerCommand(
      "engineeringWorkbench.openInBrowser",
      (arg?: string | { browseUrl?: string }) => {
        const url = typeof arg === "string" ? arg : arg?.browseUrl;
        if (!url) return;
        try {
          const parsed = vscode.Uri.parse(url, true);
          if (parsed.scheme === "https" || parsed.scheme === "http") {
            void vscode.env.openExternal(parsed);
          } else {
            vscode.window.showWarningMessage(`Blocked opening unsupported URL scheme: ${parsed.scheme}`);
          }
        } catch {
          vscode.window.showWarningMessage("Invalid URL.");
        }
      },
    ),
  );

  configureAutoRefresh();
  await updateStatusBar();
}

export function deactivate(): void {
  // All disposables are registered on context.subscriptions
}
