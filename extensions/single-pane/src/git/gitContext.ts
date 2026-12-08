import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { extractFirstJiraKey } from "@team-ext/atlassian-core";
import * as vscode from "vscode";

const execFileAsync = promisify(execFile);

export interface GitWorkspaceContext {
  folderName: string;
  cwd: string;
  branchName: string;
  isDetached: boolean;
  jiraKey?: string;
  projectKey?: string;
  repoSlug?: string;
  isDirty: boolean;
}

/**
 * Parses Bitbucket Server clone URLs (SSH or HTTPS) to extract projectKey & repoSlug.
 */
export function parseBitbucketRemote(remoteUrl: string): { projectKey?: string; repoSlug?: string } {
  const cleaned = remoteUrl.trim().replace(/\.git$/, "");
  const match = /\/(?:scm\/)?([^/]+)\/([^/]+)$/.exec(cleaned);
  if (!match?.[1] || !match[2]) {
    return {};
  }
  const rawProject = match[1];
  return {
    // Personal Bitbucket repos (~username) are case-sensitive
    projectKey: rawProject.startsWith("~") ? rawProject : rawProject.toUpperCase(),
    repoSlug: match[2],
  };
}

/**
 * Running `git` inside an untrusted repo can execute code from its `.git/config`
 * (e.g. `core.fsmonitor`), so all Git calls are skipped until the workspace is trusted.
 */
export function ensureTrustedForGit(showMessage = false): boolean {
  if (vscode.workspace.isTrusted) {
    return true;
  }
  if (showMessage) {
    void vscode.window.showWarningMessage(
      "Engineering Workbench Git features are disabled in Restricted Mode. Trust this workspace to enable them.",
      "Manage Workspace Trust",
    ).then((choice) => {
      if (choice) void vscode.commands.executeCommand("workbench.trust.manage");
    });
  }
  return false;
}

async function runGit(cwd: string, args: string[]): Promise<string | undefined> {
  if (!ensureTrustedForGit()) {
    return undefined;
  }
  try {
    const { stdout } = await execFileAsync("git", args, { cwd, timeout: 3_000 });
    return stdout.trim();
  } catch {
    return undefined;
  }
}

async function inspectFolder(folder: vscode.WorkspaceFolder): Promise<GitWorkspaceContext | undefined> {
  const cwd = folder.uri.fsPath;
  const rawBranch = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!rawBranch) {
    return undefined;
  }
  const isDetached = rawBranch === "HEAD";
  const branchName = isDetached ? "(detached HEAD)" : rawBranch;
  const [remoteUrl, statusOut] = await Promise.all([
    runGit(cwd, ["config", "--get", "remote.origin.url"]),
    runGit(cwd, ["status", "--porcelain"]),
  ]);
  const { projectKey, repoSlug } = remoteUrl ? parseBitbucketRemote(remoteUrl) : {};

  return {
    folderName: folder.name,
    cwd,
    branchName,
    isDetached,
    jiraKey: isDetached ? undefined : extractFirstJiraKey(branchName),
    projectKey,
    repoSlug,
    isDirty: Boolean(statusOut && statusOut.length > 0),
  };
}

/**
 * Multi-root aware: resolves the Git repo of the currently active editor first,
 * falling back to the first Git workspace folder.
 */
export async function getGitWorkspaceContext(): Promise<GitWorkspaceContext | undefined> {
  const activeUri = vscode.window.activeTextEditor?.document.uri;
  if (activeUri) {
    const activeFolder = vscode.workspace.getWorkspaceFolder(activeUri);
    if (activeFolder) {
      const ctx = await inspectFolder(activeFolder);
      if (ctx) return ctx;
    }
  }

  const contexts = await getAllGitWorkspaceContexts();
  return contexts[0];
}

/**
 * Returns Git contexts for all open Git workspace folders (useful in multi-root 30+ repo setups).
 */
export async function getAllGitWorkspaceContexts(): Promise<GitWorkspaceContext[]> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const results = await Promise.all(folders.map((f) => inspectFolder(f)));
  return results.filter((r): r is GitWorkspaceContext => r !== undefined);
}

/**
 * Finds an open workspace folder matching a Bitbucket projectKey/repoSlug.
 * Matches exact Git remote first, then falls back to folder name matching repoSlug.
 */
export async function findLocalRepoForBitbucket(
  projectKey: string,
  repoSlug: string,
): Promise<GitWorkspaceContext | undefined> {
  const contexts = await getAllGitWorkspaceContexts();
  const targetProject = projectKey.toLowerCase();
  const targetSlug = repoSlug.toLowerCase();

  const exact = contexts.find(
    (ctx) =>
      ctx.projectKey?.toLowerCase() === targetProject &&
      ctx.repoSlug?.toLowerCase() === targetSlug,
  );
  if (exact) return exact;

  return contexts.find(
    (ctx) =>
      ctx.repoSlug?.toLowerCase() === targetSlug ||
      ctx.folderName.toLowerCase() === targetSlug,
  );
}

/**
 * Resolves a PR file path inside a matching locally open workspace folder,
 * guarding against path traversal outside the repo root.
 */
export async function findLocalFileForBitbucketRepo(
  projectKey: string,
  repoSlug: string,
  filePath: string,
): Promise<{ uri: vscode.Uri; folderName: string } | { reason: "noRepo" | "notFound"; folderName?: string }> {
  const repo = await findLocalRepoForBitbucket(projectKey, repoSlug);
  if (!repo) {
    return { reason: "noRepo" };
  }

  const normalizedRel = filePath.replace(/^\/+/, "");
  const resolvedRoot = path.resolve(repo.cwd);
  const candidate = path.resolve(resolvedRoot, normalizedRel);
  const rel = path.relative(resolvedRoot, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return { reason: "notFound", folderName: repo.folderName };
  }

  try {
    await fs.access(candidate);
    return { uri: vscode.Uri.file(candidate), folderName: repo.folderName };
  } catch {
    return { reason: "notFound", folderName: repo.folderName };
  }
}

/**
 * Opens the corresponding local workspace file for a Bitbucket PR file,
 * optionally jumping to the same line number as the active diff editor.
 */
export async function openLocalFileForBitbucketRepo(
  projectKey: string,
  repoSlug: string,
  filePath: string,
  lineNumber?: number,
): Promise<boolean> {
  const result = await findLocalFileForBitbucketRepo(projectKey, repoSlug, filePath);
  if ("reason" in result) {
    if (result.reason === "noRepo") {
      vscode.window.showInformationMessage(
        `Repository '${projectKey}/${repoSlug}' is not open in the current workspace.`,
      );
    } else {
      vscode.window.showWarningMessage(
        `File '${filePath}' was not found locally in '${result.folderName ?? repoSlug}'.`,
      );
    }
    return false;
  }

  const doc = await vscode.workspace.openTextDocument(result.uri);
  const editor = await vscode.window.showTextDocument(doc, { preview: false });
  if (lineNumber !== undefined && lineNumber >= 0) {
    const clampedLine = Math.min(lineNumber, Math.max(0, doc.lineCount - 1));
    const pos = new vscode.Position(clampedLine, 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }
  return true;
}

/**
 * Safely creates a new Git branch, warning and offering to stash if the working tree has uncommitted changes.
 */
export async function createGitBranchSafely(
  gitCtx: GitWorkspaceContext,
  branchName: string,
): Promise<boolean> {
  if (!ensureTrustedForGit(true)) {
    return false;
  }
  const trimmed = branchName.trim();
  if (!trimmed || trimmed.startsWith("-")) {
    vscode.window.showErrorMessage(`Invalid Git branch name: '${branchName}'.`);
    return false;
  }

  try {
    await execFileAsync("git", ["check-ref-format", "--branch", trimmed], {
      cwd: gitCtx.cwd,
      timeout: 3_000,
    });
  } catch {
    vscode.window.showErrorMessage(`Invalid Git branch name: '${trimmed}'.`);
    return false;
  }

  try {
    if (gitCtx.isDirty) {
      const choice = await vscode.window.showWarningMessage(
        `Repo '${gitCtx.folderName}' has uncommitted changes. How should we create '${trimmed}'?`,
        { modal: true },
        "Carry Changes to New Branch",
        "Stash & Switch",
      );
      if (!choice) {
        return false;
      }
      if (choice === "Stash & Switch") {
        await execFileAsync(
          "git",
          ["stash", "push", "-u", "-m", `Engineering Workbench auto-stash before ${trimmed}`],
          { cwd: gitCtx.cwd, timeout: 5_000 },
        );
      }
    }

    await execFileAsync("git", ["checkout", "-b", trimmed], { cwd: gitCtx.cwd, timeout: 5_000 });
    return true;
  } catch (err) {
    vscode.window.showErrorMessage(
      `Failed to create Git branch '${trimmed}': ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}
