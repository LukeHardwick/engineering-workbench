export type AuthConfig =
  | { type: "pat"; token: string }
  | { type: "basic"; username: string; password: string }
  | { type: "header"; headerName: string; headerValue: string }
  | { type: "cookie"; cookie: string };

export interface TlsOptions {
  /** Optional path to a corporate CA bundle (.pem) */
  caCertPath?: string;
  /** Set false only if connecting to self-signed internal servers without a CA bundle */
  rejectUnauthorized?: boolean;
}

export interface ServerConnectionConfig {
  baseUrl: string;
  auth: AuthConfig;
  tls?: TlsOptions;
  timeoutMs?: number;
}

export interface JiraUser {
  username: string;
  displayName: string;
  email?: string;
}

export interface JiraComment {
  id: string;
  author: string;
  body: string;
  created: string;
}

export interface JiraTransitionField {
  key: string;
  name: string;
  required: boolean;
  allowedValues?: string[];
  schemaType?: string;
  schemaItems?: string;
}

export interface JiraTransition {
  id: string;
  name: string;
  toStatus: string;
  toCategory: "todo" | "inprogress" | "done";
  requiredFields: JiraTransitionField[];
}

export interface JiraIssue {
  key: string;
  summary: string;
  description: string;
  status: string;
  statusCategory: "todo" | "inprogress" | "done";
  priority: string;
  issueType: string;
  assignee?: JiraUser;
  reporter?: JiraUser;
  epicKey?: string;
  epicName?: string;
  parentKey?: string;
  parentSummary?: string;
  labels: string[];
  updated: string;
  browseUrl: string;
  comments?: JiraComment[];
}

export interface JiraProjectSummary {
  key: string;
  name: string;
}

export interface JiraIssueTypeMeta {
  id: string;
  name: string;
  subtask: boolean;
}

export type JiraFieldInputType =
  | "text"
  | "textarea"
  | "number"
  | "select"
  | "multiselect"
  | "date"
  | "unsupported";

export interface JiraCreateFieldMeta {
  key: string;
  name: string;
  required: boolean;
  inputType: JiraFieldInputType;
  allowedValues?: string[];
  schemaType?: string;
  schemaItems?: string;
}

export interface CreateJiraIssueInput {
  projectKey: string;
  issueTypeName: string;
  summary: string;
  description: string;
  priority?: string;
  parentKey?: string;
  epicKey?: string;
  epicName?: string;
  customFields?: Record<string, unknown>;
}

export interface JiraBoardSummary {
  id: number;
  name: string;
  type: "scrum" | "kanban" | "simple";
}

export interface JiraBoardColumn {
  name: string;
  statuses: string[];
  category: "todo" | "inprogress" | "done";
}

export interface JiraBoardData {
  board: JiraBoardSummary;
  sprintName?: string;
  columns: JiraBoardColumn[];
  issues: JiraIssue[];
}

export type BitbucketReviewStatus = "UNAPPROVED" | "APPROVED" | "NEEDS_WORK";

export interface BitbucketReviewer {
  username: string;
  displayName: string;
  status: BitbucketReviewStatus;
}

export type BitbucketCommentSeverity = "NORMAL" | "BLOCKER";
export type BitbucketCommentState = "OPEN" | "RESOLVED";

export interface BitbucketCommentAnchor {
  filePath: string;
  line: number;
  lineType?: "ADDED" | "REMOVED" | "CONTEXT";
}

export interface BitbucketComment {
  id: number;
  author: string;
  text: string;
  createdDate: number;
  filePath?: string;
  line?: number;
  /** Which side of the diff the anchor is on: "FROM" (old file) or "TO" (new file). */
  fileType?: "FROM" | "TO";
  /** Set on replies: the id of the top-level comment that starts the thread. */
  parentId?: number;
  /** "BLOCKER" represents a Bitbucket Server / Data Center Pull Request Task; "NORMAL" is a regular comment. */
  severity?: BitbucketCommentSeverity;
  state?: BitbucketCommentState;
}

export type BitbucketFileChangeType = "ADD" | "MODIFY" | "DELETE" | "MOVE";

export interface BitbucketPrFileChange {
  path: string;
  srcPath?: string;
  changeType: BitbucketFileChangeType;
}

export interface BitbucketPullRequest {
  id: number;
  title: string;
  description: string;
  state: "OPEN" | "MERGED" | "DECLINED";
  projectKey: string;
  repoSlug: string;
  sourceBranch: string;
  targetBranch: string;
  fromCommit?: string;
  toCommit?: string;
  author: string;
  authorDisplayName: string;
  reviewers: BitbucketReviewer[];
  updatedDate: number;
  browseUrl: string;
  commentCount: number;
  comments?: BitbucketComment[];
  changedFiles?: BitbucketPrFileChange[];
  linkedJiraKeys: string[];
}

export interface CreatePullRequestInput {
  projectKey: string;
  repoSlug: string;
  title: string;
  description: string;
  sourceBranch: string;
  targetBranch: string;
  reviewerUsernames?: string[];
}

export interface ConnectionHealthResult {
  service: "jira" | "bitbucket" | "bamboo" | "confluence";
  ok: boolean;
  latencyMs: number;
  userDisplayName?: string;
  error?: string;
}

export type BambooBuildState = "Successful" | "Failed" | "InProgress" | "Queued" | "Unknown";

export interface BambooPlanSummary {
  key: string;
  projectKey: string;
  projectName: string;
  shortName: string;
  name: string;
  enabled: boolean;
  isBuilding: boolean;
  isActive: boolean;
  browseUrl: string;
}

export interface BambooBranchSummary {
  key: string;
  planKey: string;
  shortName: string;
  enabled: boolean;
  browseUrl: string;
}

export interface BambooFailedTest {
  className: string;
  methodName: string;
  durationMs: number;
  errorMessage: string;
}

export interface BambooJobResult {
  key: string;
  shortKey: string;
  name: string;
  state: BambooBuildState;
  durationMs: number;
  successfulTestCount: number;
  failedTestCount: number;
  skippedTestCount: number;
  failedTests: BambooFailedTest[];
}

export interface BambooStageResult {
  name: string;
  state: BambooBuildState;
  jobs: BambooJobResult[];
}

export interface BambooBuildSummary {
  resultKey: string;
  planKey: string;
  masterPlanKey: string;
  planName: string;
  projectName: string;
  branchName: string;
  buildNumber: number;
  state: BambooBuildState;
  lifeCycleState: string;
  buildReason: string;
  durationMs: number;
  startedAt?: string;
  completedAt?: string;
  successfulTestCount: number;
  failedTestCount: number;
  skippedTestCount: number;
  vcsRevisionKey?: string;
  linkedJiraKeys: string[];
  browseUrl: string;
}

export interface BambooBuildDetail extends BambooBuildSummary {
  stages: BambooStageResult[];
}
