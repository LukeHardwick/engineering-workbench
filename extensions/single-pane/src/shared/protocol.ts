import type {
  BambooBuildDetail,
  BambooBuildState,
  BambooBuildSummary,
  BitbucketCommentSeverity,
  InboxGroup,
  BitbucketFileChangeType,
  BitbucketPullRequest,
  BitbucketReviewStatus,
  CreateJiraIssueInput,
  JiraBoardData,
  JiraBoardSummary,
  JiraCreateFieldMeta,
  JiraIssue,
  JiraIssueTypeMeta,
  JiraProjectSummary,
  JiraTransition,
} from "@team-ext/atlassian-core";
import type { JiraGroupBy } from "../core/jiraPresets.js";

export type { JiraGroupBy };

/** Serializable, display-ready inbox row (no raw API payloads cross the webview boundary). */
export interface InboxRow {
  id: string;
  kind: "pr" | "build" | "issue";
  group: InboxGroup;
  title: string;
  reason: string;
  /** Where the item lives, e.g. `SIM/dds-core`, a Bamboo plan, or a Jira issue type. */
  context: string;
  unread: boolean;
  updatedAt: number;
  browseUrl?: string;
}

export interface InboxPayload {
  loaded: boolean;
  loading: boolean;
  lastLoadedAt?: number;
  hiddenCount: number;
  unreadActionable: number;
  errors: Array<{ service: string; message: string }>;
  rows: InboxRow[];
}

export type WorkbenchSection = "issues" | "prs" | "builds";

/** One Workbench list section: last good data, plus an offline marker when it came from the snapshot cache. */
export interface SectionState<T> {
  loading: boolean;
  data?: T;
  error?: string;
  /** Set when `data` is a cached snapshot because the server was unreachable. */
  offline?: { updatedAt: number; error: string };
}

export interface IssuesSectionData {
  presetId: string;
  presets: Array<{ id: string; label: string }>;
  groupBy: JiraGroupBy;
  issues: JiraIssue[];
}

export interface PrsSectionData {
  toReview: BitbucketPullRequest[];
  mine: BitbucketPullRequest[];
}

export interface BuildsSectionData {
  /** The active editor's branch and its latest build, if there is a Git repo open. */
  branch?: { branchName: string; build?: BambooBuildSummary };
  recent: BambooBuildSummary[];
  pinnedPlans: string[];
}

/** "Current branch" strip at the top of the Workbench. */
export interface WorkbenchContext {
  restricted: boolean;
  repo?: string;
  extraRepos: number;
  branchName?: string;
  dirty?: boolean;
  detached?: boolean;
  jiraKey?: string;
  issueSummary?: string;
  issueStatus?: string;
  pr?: { projectKey: string; repoSlug: string; id: number; title: string };
  build?: { resultKey: string; state: BambooBuildState };
}

export type ExtensionToWebviewMessage =
  | { type: "showWorkbench"; mode: "demo" | "live"; inbox: InboxPayload }
  | { type: "inboxUpdated"; mode: "demo" | "live"; inbox: InboxPayload }
  | {
      type: "showIssue";
      mode: "demo" | "live";
      issue: JiraIssue;
      transitions: JiraTransition[];
      canReturnToBoard: boolean;
    }
  | {
      type: "showPr";
      mode: "demo" | "live";
      pr: BitbucketPullRequest;
      currentUsername: string;
      hasLocalRepo: boolean;
    }
  | {
      type: "showBoard";
      mode: "demo" | "live";
      boards: JiraBoardSummary[];
      boardData: JiraBoardData;
      currentUsername: string;
    }
  | {
      type: "showCreateIssue";
      sessionId: number;
      mode: "demo" | "live";
      projects: JiraProjectSummary[];
      selectedProjectKey: string;
      issueTypes: JiraIssueTypeMeta[];
      selectedIssueTypeId: string;
      createFields: JiraCreateFieldMeta[];
      pinnedCreateFields: string[];
      jiraBaseUrl: string;
      existingIssues: Array<{ key: string; summary: string; issueType: string }>;
      epics: Array<{ key: string; name: string }>;
      canReturnToBoard: boolean;
    }
  | {
      type: "issueTypesLoaded";
      projectKey: string;
      issueTypes: JiraIssueTypeMeta[];
      selectedIssueTypeId: string;
      createFields: JiraCreateFieldMeta[];
    }
  | {
      type: "issueTypeFieldsLoaded";
      projectKey: string;
      issueTypeId: string;
      createFields: JiraCreateFieldMeta[];
    }
  | {
      type: "showBuild";
      mode: "demo" | "live";
      build: BambooBuildDetail;
    }
  | {
      type: "buildJobLogLoaded";
      jobResultKey: string;
      log: string;
    }
  | {
      type: "buildJobLogFailed";
      jobResultKey: string;
      error: string;
    }
  | {
      type: "statusBanner";
      level: "info" | "error";
      text: string;
    }
  | { type: "workbenchIssues"; state: SectionState<IssuesSectionData> }
  | { type: "workbenchPrs"; state: SectionState<PrsSectionData> }
  | { type: "workbenchBuilds"; state: SectionState<BuildsSectionData> }
  | { type: "workbenchContext"; context: WorkbenchContext };

export type WebviewToExtensionMessage =
  | { type: "ready" }
  | { type: "openExternal"; url: string }
  | { type: "createBranch"; issueKey: string; summary: string; issueType: string }
  | {
      type: "transitionIssue";
      issueKey: string;
      transitionId: string;
      fields?: Record<string, unknown>;
    }
  | { type: "addJiraComment"; issueKey: string; body: string }
  | {
      type: "setPrReviewStatus";
      projectKey: string;
      repoSlug: string;
      prId: number;
      status: BitbucketReviewStatus;
    }
  | {
      type: "addPrComment";
      projectKey: string;
      repoSlug: string;
      prId: number;
      text: string;
      severity?: BitbucketCommentSeverity;
    }
  | {
      type: "openPrFileDiff";
      projectKey: string;
      repoSlug: string;
      prId: number;
      filePath: string;
      srcPath?: string;
      changeType: BitbucketFileChangeType;
      baseRef: string;
      headRef: string;
    }
  | {
      type: "openPrLocalFile";
      projectKey: string;
      repoSlug: string;
      filePath: string;
    }
  | { type: "openLinkedIssue"; issueKey: string }
  | { type: "openBoard"; boardId?: number }
  | { type: "refreshBoard"; boardId: number }
  | { type: "moveBoardIssue"; boardId: number; issueKey: string; targetStatuses: string[] }
  | { type: "openCreateIssue" }
  | { type: "loadProjectIssueTypes"; projectKey: string }
  | { type: "loadIssueTypeFields"; projectKey: string; issueTypeId: string }
  | { type: "submitCreateIssue"; input: CreateJiraIssueInput }
  | { type: "loadBuildJobLog"; jobResultKey: string }
  | { type: "refreshBuild"; resultKey: string }
  | { type: "triggerBuild"; planKey: string }
  | { type: "stopBuild"; resultKey: string }
  | { type: "inboxOpen"; id: string }
  | { type: "inboxMarkDone"; id: string }
  | { type: "inboxSnooze"; id: string }
  | { type: "inboxMarkAllRead" }
  | { type: "inboxRefresh" }
  | { type: "inboxRestoreHidden" }
  | { type: "workbenchLoad"; section: WorkbenchSection; force?: boolean }
  | { type: "jiraSetPreset"; presetId: string }
  | { type: "jiraSetGroupBy"; groupBy: JiraGroupBy }
  | { type: "openPr"; projectKey: string; repoSlug: string; prId: number }
  | { type: "openBuild"; resultKey: string }
  | { type: "createPrFromBranch" }
  | { type: "configureConnection" }
  | { type: "runDoctor" };
