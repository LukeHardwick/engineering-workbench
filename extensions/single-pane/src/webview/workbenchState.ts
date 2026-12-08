import type {
  BambooBuildDetail,
  BitbucketPullRequest,
  JiraBoardData,
  JiraBoardSummary,
  JiraCreateFieldMeta,
  JiraIssue,
  JiraIssueTypeMeta,
  JiraProjectSummary,
  JiraTransition,
} from "@team-ext/atlassian-core";
import type {
  BuildsSectionData,
  InboxPayload,
  IssuesSectionData,
  PrsSectionData,
  SectionState,
  WorkbenchContext,
} from "../shared/protocol.js";

export type WorkbenchTab = "inbox" | "issues" | "prs" | "builds" | "board";

/** What the detail pane beside the list shows. */
export type DetailState =
  | {
      kind: "issue";
      mode: "demo" | "live";
      issue: JiraIssue;
      transitions: JiraTransition[];
      canReturnToBoard: boolean;
    }
  | {
      kind: "pr";
      mode: "demo" | "live";
      pr: BitbucketPullRequest;
      currentUsername: string;
      hasLocalRepo?: boolean;
    }
  | {
      kind: "build";
      mode: "demo" | "live";
      build: BambooBuildDetail;
      jobLogs: Record<string, string>;
      jobLogErrors: Record<string, string>;
    }
  | {
      kind: "createIssue";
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
    };

export interface BoardState {
  mode: "demo" | "live";
  boards: JiraBoardSummary[];
  boardData: JiraBoardData;
  currentUsername: string;
}

export interface WorkbenchState {
  mode: "demo" | "live";
  tab: WorkbenchTab;
  inbox?: InboxPayload;
  sections: {
    issues?: SectionState<IssuesSectionData>;
    prs?: SectionState<PrsSectionData>;
    builds?: SectionState<BuildsSectionData>;
  };
  context?: WorkbenchContext;
  detail?: DetailState;
  board?: BoardState;
}

export function emptyWorkbenchState(): WorkbenchState {
  return { mode: "demo", tab: "inbox", sections: {} };
}

/** Stable id of what the detail pane shows, used to highlight the matching list row. */
export function detailKey(detail: DetailState | undefined): string | undefined {
  if (!detail) return undefined;
  switch (detail.kind) {
    case "issue":
      return `issue:${detail.issue.key}`;
    case "pr":
      return `pr:${detail.pr.projectKey}/${detail.pr.repoSlug}#${detail.pr.id}`;
    case "build":
      return `build:${detail.build.resultKey}`;
    case "createIssue":
      return undefined;
  }
}

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
