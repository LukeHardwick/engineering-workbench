import { isAuthError, type BitbucketPullRequest, type JiraIssue } from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import { readSettings, type ProviderBundle } from "../config/settings.js";
import {
  findPreset,
  isJiraGroupBy,
  JIRA_FILTER_PRESETS,
  type JiraFilterPreset,
  type JiraGroupBy,
} from "../core/jiraPresets.js";
import { OfflineSnapshotStore } from "../core/offlineStore.js";
import { getAllGitWorkspaceContexts, getGitWorkspaceContext } from "../git/gitContext.js";
import type {
  BuildsSectionData,
  IssuesSectionData,
  PrsSectionData,
  SectionState,
  WorkbenchContext,
} from "../shared/protocol.js";

const PRESET_STORAGE_KEY = "engineeringWorkbench.jira.preset.v1";
const GROUP_BY_STORAGE_KEY = "engineeringWorkbench.jira.groupBy.v1";

type Service = "Jira" | "Bitbucket" | "Bamboo";

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Loads the Workbench's Issues / Pull Requests / Builds lists and the current-branch
 * context. When a server is unreachable it serves the last good snapshot, marked
 * offline, instead of blanking the list (VPN drops are common).
 */
export class WorkbenchData {
  private presetId: string;
  private groupBy: JiraGroupBy;

  constructor(
    private readonly getBundle: () => ProviderBundle,
    private readonly memento: vscode.Memento,
    private readonly snapshots: OfflineSnapshotStore,
    private readonly onAuthExpired: (service: Service) => void,
  ) {
    this.presetId = findPreset(memento.get<string>(PRESET_STORAGE_KEY)).id;
    const savedGroupBy = memento.get<unknown>(GROUP_BY_STORAGE_KEY);
    this.groupBy = isJiraGroupBy(savedGroupBy) ? savedGroupBy : readSettings().jiraGroupBy;
  }

  get bundle(): ProviderBundle {
    return this.getBundle();
  }

  get activePreset(): JiraFilterPreset {
    return findPreset(this.presetId);
  }

  get activeGroupBy(): JiraGroupBy {
    return this.groupBy;
  }

  setPreset(id: string): void {
    this.presetId = findPreset(id).id;
    void this.memento.update(PRESET_STORAGE_KEY, this.presetId);
  }

  setGroupBy(groupBy: JiraGroupBy): void {
    this.groupBy = groupBy;
    void this.memento.update(GROUP_BY_STORAGE_KEY, groupBy);
  }

  /**
   * Snapshot keys include the server URL, so switching servers (or demo ↔ live) never
   * shows another server's cached data as "offline".
   */
  private snapshotKey(service: Service, suffix: string): string {
    const bundle = this.getBundle();
    const s = readSettings();
    const base =
      bundle.mode === "demo"
        ? "demo"
        : service === "Jira"
          ? s.jiraBaseUrl
          : service === "Bitbucket"
            ? s.bitbucketBaseUrl
            : s.bambooBaseUrl;
    return `wb:${service}:${base}:${suffix}`;
  }

  private async withSnapshot<T>(service: Service, suffix: string, load: () => Promise<T>): Promise<SectionState<T>> {
    const key = this.snapshotKey(service, suffix);
    try {
      const data = await load();
      this.snapshots.set(key, data);
      return { loading: false, data };
    } catch (err) {
      if (isAuthError(err)) {
        this.onAuthExpired(service);
        return { loading: false, error: `${service} authentication expired. Re-authenticate to reload.` };
      }
      const cached = this.snapshots.get<T>(key);
      if (cached) {
        return { loading: false, data: cached.data, offline: { updatedAt: cached.updatedAt, error: errorText(err) } };
      }
      return { loading: false, error: errorText(err) };
    }
  }

  async loadIssues(): Promise<SectionState<IssuesSectionData>> {
    const preset = this.activePreset;
    const jql = preset.jql ?? readSettings().jiraJql;
    const res = await this.withSnapshot<JiraIssue[]>("Jira", `issues:${jql}`, () =>
      this.getBundle().jira.listMyIssues(jql),
    );
    return {
      ...res,
      data: res.data && {
        presetId: preset.id,
        presets: JIRA_FILTER_PRESETS.map(({ id, label }) => ({ id, label })),
        groupBy: this.groupBy,
        issues: res.data,
      },
    };
  }

  async loadPrs(): Promise<SectionState<PrsSectionData>> {
    const { bitbucket } = this.getBundle();
    return this.withSnapshot<PrsSectionData>("Bitbucket", "prs", async () => {
      const [toReview, mine] = await Promise.all([
        bitbucket.listPullRequestsToReview(),
        bitbucket.listMyOpenPullRequests(),
      ]);
      return { toReview, mine };
    });
  }

  async loadBuilds(): Promise<SectionState<BuildsSectionData>> {
    const { bamboo } = this.getBundle();
    const pinnedPlans = readSettings().bambooPinnedPlans;
    const git = await getGitWorkspaceContext();
    const branchName = git && !git.isDetached ? git.branchName : undefined;
    return this.withSnapshot<BuildsSectionData>(
      "Bamboo",
      `builds:${pinnedPlans.join(",")}:${branchName ?? ""}`,
      async () => {
        const [recent, branchBuild] = await Promise.all([
          bamboo.listRecentBuilds(pinnedPlans.length > 0 ? pinnedPlans : undefined, 30),
          branchName ? bamboo.getLatestBuildForBranch(branchName) : Promise.resolve(undefined),
        ]);
        return {
          branch: branchName ? { branchName, build: branchBuild } : undefined,
          recent,
          pinnedPlans,
        };
      },
    );
  }

  /** Best-effort: each lookup failing just leaves that part of the strip empty. */
  async loadContext(): Promise<WorkbenchContext> {
    const bundle = this.getBundle();
    const restricted = !vscode.workspace.isTrusted;
    const [active, all] = await Promise.all([getGitWorkspaceContext(), getAllGitWorkspaceContexts()]);
    if (!active) return { restricted, extraRepos: 0 };

    const ctx: WorkbenchContext = {
      restricted,
      repo: active.repoSlug ?? active.folderName,
      extraRepos: Math.max(0, all.length - 1),
      branchName: active.branchName,
      dirty: active.isDirty,
      detached: active.isDetached,
      jiraKey: active.jiraKey,
    };

    const [issue, myPrs, build] = await Promise.all([
      active.jiraKey ? bundle.jira.getIssue(active.jiraKey).catch(() => undefined) : undefined,
      bundle.bitbucket.listMyOpenPullRequests().catch((): BitbucketPullRequest[] => []),
      active.isDetached
        ? undefined
        : bundle.bamboo.getLatestBuildForBranch(active.branchName).catch(() => undefined),
    ]);
    if (issue) {
      ctx.issueSummary = issue.summary;
      ctx.issueStatus = issue.status;
    }
    const pr = myPrs.find(
      (p) =>
        p.sourceBranch === active.branchName ||
        (active.jiraKey !== undefined && p.linkedJiraKeys.includes(active.jiraKey)),
    );
    if (pr) ctx.pr = { projectKey: pr.projectKey, repoSlug: pr.repoSlug, id: pr.id, title: pr.title };
    if (build) ctx.build = { resultKey: build.resultKey, state: build.state };
    return ctx;
  }
}
