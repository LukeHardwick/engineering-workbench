import type {
  BambooBuildDetail,
  BambooBuildSummary,
  BambooPlanSummary,
  BitbucketCommentAnchor,
  BitbucketCommentSeverity,
  BitbucketPrFileChange,
  BitbucketPullRequest,
  BitbucketReviewStatus,
  ConnectionHealthResult,
  CreateJiraIssueInput,
  CreatePullRequestInput,
  JiraBoardData,
  JiraBoardSummary,
  JiraCreateFieldMeta,
  JiraIssue,
  JiraIssueTypeMeta,
  JiraProjectSummary,
  JiraTransition,
} from "../models/types.js";

export interface JiraProvider {
  readonly mode: "live" | "demo";
  testConnection(signal?: AbortSignal): Promise<ConnectionHealthResult>;
  listMyIssues(jql?: string, signal?: AbortSignal): Promise<JiraIssue[]>;
  getIssue(issueKey: string, signal?: AbortSignal): Promise<JiraIssue | undefined>;
  getTransitions(issueKey: string, signal?: AbortSignal): Promise<JiraTransition[]>;
  transitionIssue(
    issueKey: string,
    transitionId: string,
    fields?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<void>;
  addComment(issueKey: string, body: string, signal?: AbortSignal): Promise<void>;
  listBoards(signal?: AbortSignal): Promise<JiraBoardSummary[]>;
  getBoardData(boardId?: number, signal?: AbortSignal): Promise<JiraBoardData>;
  listProjects(signal?: AbortSignal): Promise<JiraProjectSummary[]>;
  getCreateIssueTypes(projectKey: string, signal?: AbortSignal): Promise<JiraIssueTypeMeta[]>;
  getCreateFields(
    projectKey: string,
    issueTypeId: string,
    signal?: AbortSignal,
  ): Promise<JiraCreateFieldMeta[]>;
  createIssue(input: CreateJiraIssueInput, signal?: AbortSignal): Promise<JiraIssue>;
  invalidateCache(): void;
  dispose(): void;
}

export interface BitbucketProvider {
  readonly mode: "live" | "demo";
  testConnection(signal?: AbortSignal): Promise<ConnectionHealthResult>;
  listPullRequestsToReview(signal?: AbortSignal): Promise<BitbucketPullRequest[]>;
  listMyOpenPullRequests(signal?: AbortSignal): Promise<BitbucketPullRequest[]>;
  getPullRequest(
    projectKey: string,
    repoSlug: string,
    prId: number,
    signal?: AbortSignal,
  ): Promise<BitbucketPullRequest | undefined>;
  setReviewStatus(
    projectKey: string,
    repoSlug: string,
    prId: number,
    status: BitbucketReviewStatus,
    signal?: AbortSignal,
  ): Promise<void>;
  addComment(
    projectKey: string,
    repoSlug: string,
    prId: number,
    text: string,
    signal?: AbortSignal,
    anchor?: BitbucketCommentAnchor,
    severity?: BitbucketCommentSeverity,
    /** Posts a reply in an existing thread instead of a new anchored comment. */
    parentId?: number,
  ): Promise<void>;
  createPullRequest(input: CreatePullRequestInput, signal?: AbortSignal): Promise<BitbucketPullRequest>;
  listPullRequestChanges(
    projectKey: string,
    repoSlug: string,
    prId: number,
    signal?: AbortSignal,
  ): Promise<BitbucketPrFileChange[]>;
  getFileContentAtRef(
    projectKey: string,
    repoSlug: string,
    filePath: string,
    ref: string,
    signal?: AbortSignal,
  ): Promise<string>;
  invalidateCache(): void;
  dispose(): void;
}

/**
 * Extension points for v2 (Bamboo CI) & v3 (Confluence) so all services share
 * the same CorporateHttpClient, AuthConfig, and TtlCache architecture.
 */
export interface BambooProvider {
  readonly mode: "live" | "demo";
  testConnection(signal?: AbortSignal): Promise<ConnectionHealthResult>;
  listPlans(signal?: AbortSignal): Promise<BambooPlanSummary[]>;
  listRecentBuilds(
    planKeys?: string[],
    maxResults?: number,
    signal?: AbortSignal,
  ): Promise<BambooBuildSummary[]>;
  getLatestBuildForBranch(
    branchName: string,
    signal?: AbortSignal,
  ): Promise<BambooBuildSummary | undefined>;
  getBuildDetail(resultKey: string, signal?: AbortSignal): Promise<BambooBuildDetail | undefined>;
  getJobLog(jobResultKey: string, maxLines?: number, signal?: AbortSignal): Promise<string>;
  triggerBuild(planKey: string, signal?: AbortSignal): Promise<BambooBuildSummary>;
  stopBuild(resultKey: string, signal?: AbortSignal): Promise<void>;
  invalidateCache(): void;
  dispose(): void;
}

export interface ConfluencePageSummary {
  id: string;
  title: string;
  spaceKey: string;
  excerpt: string;
  browseUrl: string;
}

export interface ConfluenceProvider {
  readonly mode: "live" | "demo";
  testConnection(signal?: AbortSignal): Promise<ConnectionHealthResult>;
  searchPages(query: string, signal?: AbortSignal): Promise<ConfluencePageSummary[]>;
  dispose(): void;
}
