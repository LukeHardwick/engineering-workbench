import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type * as vscode from "vscode";

const execFileAsync = promisify(execFile);

const PR_TEMPLATE_CANDIDATES = [
  ".bitbucket/PULL_REQUEST_TEMPLATE.md",
  ".bitbucket/pull_request_template.md",
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/pull_request_template.md",
  "docs/PULL_REQUEST_TEMPLATE.md",
  "PULL_REQUEST_TEMPLATE.md",
  "pull_request_template.md",
];

const REVIEWERS_STORAGE_KEY = "engineeringWorkbench.bitbucket.rememberedReviewers.v1";

export async function findRepoPrTemplate(
  cwd: string,
): Promise<{ relativePath: string; content: string } | undefined> {
  for (const rel of PR_TEMPLATE_CANDIDATES) {
    const full = path.join(cwd, rel);
    try {
      // oxlint-disable-next-line no-await-in-loop -- check candidate template paths in priority order
      const content = await fs.readFile(full, "utf8");
      const trimmed = content.trim();
      if (trimmed.length > 0) {
        return { relativePath: rel, content: trimmed };
      }
    } catch {
      // Candidate not present; try next
    }
  }
  return undefined;
}

async function runGitLog(cwd: string, range?: string): Promise<string[]> {
  const args = range
    ? ["log", range, "--pretty=format:%s", "--no-merges", "-n", "20"]
    : ["log", "-n", "5", "--pretty=format:%s", "--no-merges"];
  try {
    const { stdout } = await execFileAsync("git", args, { cwd, timeout: 3_000 });
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    return [];
  }
}

export async function getBranchCommitMessages(
  cwd: string,
  targetBranch: string,
): Promise<string[]> {
  const cleanTarget = targetBranch.trim();
  if (cleanTarget && !cleanTarget.startsWith("-")) {
    const fromLocal = await runGitLog(cwd, `${cleanTarget}..HEAD`);
    if (fromLocal.length > 0) return fromLocal;

    const fromOrigin = await runGitLog(cwd, `origin/${cleanTarget}..HEAD`);
    if (fromOrigin.length > 0) return fromOrigin;
  }
  return runGitLog(cwd);
}

export function buildAutoPrDescription(opts: {
  jiraKey?: string;
  template?: string;
  commits: string[];
}): string {
  const sections: string[] = [];

  if (opts.template) {
    sections.push(opts.template.trim());
  }

  if (opts.jiraKey) {
    const hasKeyInTemplate = opts.template
      ?.toUpperCase()
      .includes(opts.jiraKey.toUpperCase());
    if (!hasKeyInTemplate) {
      sections.push(`Linked Jira issue: ${opts.jiraKey}`);
    }
  }

  if (opts.commits.length > 0) {
    const bullets = opts.commits.map((msg) => `- ${msg}`).join("\n");
    sections.push(`### Commits\n${bullets}`);
  }

  return sections.join("\n\n");
}

export function parseReviewerList(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const username = part.trim();
    if (!username) continue;
    const key = username.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(username);
    }
  }
  return result;
}

function repoReviewerKey(projectKey: string, repoSlug: string): string {
  return `${projectKey.trim().toUpperCase()}/${repoSlug.trim().toLowerCase()}`;
}

export function getRememberedReviewers(
  storage: vscode.Memento,
  projectKey: string,
  repoSlug: string,
  settingsDefaults: Record<string, string[]>,
): string[] {
  const key = repoReviewerKey(projectKey, repoSlug);
  const saved = storage.get<Record<string, string[]>>(REVIEWERS_STORAGE_KEY);
  if (saved && Array.isArray(saved[key])) {
    return saved[key];
  }

  // Fallback to case-insensitive match in user/workspace settings
  for (const [k, reviewers] of Object.entries(settingsDefaults)) {
    const [p, r] = k.split("/");
    if (
      p &&
      r &&
      repoReviewerKey(p, r) === key &&
      Array.isArray(reviewers)
    ) {
      return reviewers.filter((u): u is string => typeof u === "string" && u.trim().length > 0);
    }
  }
  return [];
}

export async function saveRememberedReviewers(
  storage: vscode.Memento,
  projectKey: string,
  repoSlug: string,
  reviewers: string[],
): Promise<void> {
  const key = repoReviewerKey(projectKey, repoSlug);
  const existing = storage.get<Record<string, string[]>>(REVIEWERS_STORAGE_KEY) ?? {};
  const next = { ...existing, [key]: reviewers };
  await storage.update(REVIEWERS_STORAGE_KEY, next);
}
