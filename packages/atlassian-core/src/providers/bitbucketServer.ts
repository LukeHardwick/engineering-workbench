import { TtlCache } from "../cache/ttlCache.js";
import { CorporateHttpClient, HttpError } from "../http/client.js";
import type {
  BitbucketComment,
  BitbucketCommentAnchor,
  BitbucketCommentSeverity,
  BitbucketCommentState,
  BitbucketFileChangeType,
  BitbucketPrFileChange,
  BitbucketPullRequest,
  BitbucketReviewStatus,
  ConnectionHealthResult,
  CreatePullRequestInput,
  ServerConnectionConfig,
} from "../models/types.js";
import { extractAllJiraKeys } from "../utils/jiraKeys.js";
import type { BitbucketProvider } from "./types.js";

interface RawBitbucketPr {
  id: number;
  title: string;
  description?: string;
  state: "OPEN" | "MERGED" | "DECLINED";
  updatedDate?: number;
  fromRef: {
    displayId: string;
    latestCommit?: string;
    repository: {
      slug: string;
      project: { key: string };
    };
  };
  toRef: {
    displayId: string;
    latestCommit?: string;
    repository?: {
      slug: string;
      project: { key: string };
    };
  };
  author?: {
    user?: { name?: string; displayName?: string };
  };
  reviewers?: Array<{
    user?: { name?: string; displayName?: string };
    status?: BitbucketReviewStatus;
  }>;
  properties?: {
    commentCount?: number;
  };
  links?: {
    self?: Array<{ href: string }>;
  };
}

interface RawPagedResponse<T> {
  values: T[];
  isLastPage: boolean;
}

export interface RawBitbucketComment {
  id: number;
  text: string;
  createdDate: number;
  author?: { displayName?: string };
  severity?: BitbucketCommentSeverity;
  state?: BitbucketCommentState;
  /** Replies, nested to any depth. */
  comments?: RawBitbucketComment[];
}

export interface RawBitbucketActivity {
  action: string;
  comment?: RawBitbucketComment;
  commentAnchor?: {
    path?: string;
    line?: number;
    fileType?: "FROM" | "TO";
  };
}

/** Flattens a comment and its nested replies into one thread, all sharing the root's anchor. */
export function flattenCommentThread(
  root: RawBitbucketComment,
  anchor: RawBitbucketActivity["commentAnchor"],
): BitbucketComment[] {
  const out: BitbucketComment[] = [];
  const visit = (c: RawBitbucketComment, parentId?: number): void => {
    out.push({
      id: c.id,
      author: c.author?.displayName ?? "Unknown",
      text: c.text,
      createdDate: c.createdDate,
      filePath: anchor?.path,
      line: anchor?.line,
      fileType: anchor?.fileType,
      parentId,
      severity: c.severity === "BLOCKER" ? "BLOCKER" : "NORMAL",
      state: c.state,
    });
    for (const reply of c.comments ?? []) visit(reply, root.id);
  };
  visit(root);
  return out;
}

const PR_LIST_TTL_MS = 45_000;
const PR_DETAIL_TTL_MS = 60_000;

function normalizeBranchRef(branch: string): string {
  return `refs/heads/${branch.trim().replace(/^refs\/heads\//, "")}`;
}

export function mapBitbucketPr(raw: RawBitbucketPr, baseUrl: string): BitbucketPullRequest {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const targetRepo = raw.toRef.repository ?? raw.fromRef.repository;
  const projectKey = targetRepo.project.key;
  const repoSlug = targetRepo.slug;
  const sourceBranch = raw.fromRef.displayId;
  const title = raw.title ?? "(Untitled PR)";
  const description = raw.description ?? "";

  const browseUrl =
    raw.links?.self?.[0]?.href ??
    `${normalizedBase}/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${raw.id}/overview`;

  const linkedJiraKeys = extractAllJiraKeys(`${sourceBranch} ${title} ${description}`);

  return {
    id: raw.id,
    title,
    description,
    state: raw.state,
    projectKey,
    repoSlug,
    sourceBranch,
    targetBranch: raw.toRef.displayId,
    fromCommit: raw.fromRef.latestCommit,
    toCommit: raw.toRef.latestCommit,
    author: raw.author?.user?.name ?? "unknown",
    authorDisplayName: raw.author?.user?.displayName ?? "Unknown",
    reviewers: (raw.reviewers ?? []).map((r) => ({
      username: r.user?.name ?? "unknown",
      displayName: r.user?.displayName ?? "Unknown",
      status: r.status ?? "UNAPPROVED",
    })),
    updatedDate: raw.updatedDate ?? Date.now(),
    browseUrl,
    commentCount: raw.properties?.commentCount ?? 0,
    linkedJiraKeys,
  };
}

/**
 * Bitbucket Server / Data Center client using REST API 1.0.
 */
export class BitbucketServerProvider implements BitbucketProvider {
  readonly mode = "live" as const;
  private readonly http: CorporateHttpClient;
  private readonly baseUrl: string;
  private readonly cache = new TtlCache(150);
  private currentUsername?: string;

  constructor(config: ServerConnectionConfig, username?: string) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.http = new CorporateHttpClient(config);
    this.currentUsername = username;
  }

  async testConnection(signal?: AbortSignal): Promise<ConnectionHealthResult> {
    const start = performance.now();
    try {
      await this.http.requestJson<RawPagedResponse<RawBitbucketPr>>({
        path: "/rest/api/1.0/dashboard/pull-requests?limit=1",
        signal,
      });
      return {
        service: "bitbucket",
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        userDisplayName: this.currentUsername,
      };
    } catch (err) {
      return {
        service: "bitbucket",
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listPullRequestsToReview(signal?: AbortSignal): Promise<BitbucketPullRequest[]> {
    return this.cache.getOrLoad(
      "bb:prs:reviewer",
      PR_LIST_TTL_MS,
      async () => {
        const res = await this.http.requestJson<RawPagedResponse<RawBitbucketPr>>({
          path: "/rest/api/1.0/dashboard/pull-requests?state=OPEN&role=REVIEWER&participantStatus=UNAPPROVED&limit=30",
        });
        return res.values.map((raw) => mapBitbucketPr(raw, this.baseUrl));
      },
      signal,
    );
  }

  async listMyOpenPullRequests(signal?: AbortSignal): Promise<BitbucketPullRequest[]> {
    return this.cache.getOrLoad(
      "bb:prs:author",
      PR_LIST_TTL_MS,
      async () => {
        const res = await this.http.requestJson<RawPagedResponse<RawBitbucketPr>>({
          path: "/rest/api/1.0/dashboard/pull-requests?state=OPEN&role=AUTHOR&limit=30",
        });
        return res.values.map((raw) => mapBitbucketPr(raw, this.baseUrl));
      },
      signal,
    );
  }

  async getPullRequest(
    projectKey: string,
    repoSlug: string,
    prId: number,
    signal?: AbortSignal,
  ): Promise<BitbucketPullRequest | undefined> {
    const cacheKey = `bb:pr:${projectKey}/${repoSlug}/${prId}`;
    return this.cache.getOrLoad(
      cacheKey,
      PR_DETAIL_TTL_MS,
      async () => {
        try {
          const basePath = `/rest/api/1.0/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${prId}`;
          const [rawPr, activities, changedFiles] = await Promise.all([
            this.http.requestJson<RawBitbucketPr>({ path: basePath }),
            this.http.requestJson<RawPagedResponse<RawBitbucketActivity>>({
              path: `${basePath}/activities?limit=50`,
            }),
            this.listPullRequestChanges(projectKey, repoSlug, prId).catch(() => []),
          ]);

          const pr = mapBitbucketPr(rawPr, this.baseUrl);
          const comments: BitbucketComment[] = [];
          for (const act of activities.values) {
            if (act.action === "COMMENTED" && act.comment) {
              comments.push(...flattenCommentThread(act.comment, act.commentAnchor));
            }
          }
          pr.comments = comments;
          pr.changedFiles = changedFiles;
          return pr;
        } catch (err) {
          if (err instanceof HttpError && err.statusCode === 404) {
            return undefined;
          }
          throw err;
        }
      },
      signal,
    );
  }

  async setReviewStatus(
    projectKey: string,
    repoSlug: string,
    prId: number,
    status: BitbucketReviewStatus,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!this.currentUsername) {
      throw new Error(
        "Bitbucket username is required to update review status. Set `engineeringWorkbench.bitbucket.username` in settings.",
      );
    }
    const path = `/rest/api/1.0/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${prId}/participants/${encodeURIComponent(this.currentUsername)}`;
    await this.http.requestRaw({
      method: "PUT",
      path,
      body: { status },
      signal,
    });
    this.invalidateCache();
  }

  async addComment(
    projectKey: string,
    repoSlug: string,
    prId: number,
    text: string,
    signal?: AbortSignal,
    anchor?: BitbucketCommentAnchor,
    severity: BitbucketCommentSeverity = "NORMAL",
    parentId?: number,
  ): Promise<void> {
    const path = `/rest/api/1.0/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${prId}/comments`;
    const body: Record<string, unknown> = { text, severity };
    if (parentId !== undefined) {
      // Replies inherit the parent's anchor; Bitbucket rejects an anchor on a reply.
      body.parent = { id: parentId };
    } else if (anchor) {
      body.anchor = {
        path: anchor.filePath,
        line: anchor.line,
        lineType: anchor.lineType ?? "ADDED",
        fileType: "TO",
      };
    }
    await this.http.requestRaw({
      method: "POST",
      path,
      body,
      signal,
    });
    this.cache.invalidate(`bb:pr:${projectKey}/${repoSlug}/${prId}`);
  }

  async createPullRequest(
    input: CreatePullRequestInput,
    signal?: AbortSignal,
  ): Promise<BitbucketPullRequest> {
    const path = `/rest/api/1.0/projects/${encodeURIComponent(input.projectKey)}/repos/${encodeURIComponent(input.repoSlug)}/pull-requests`;
    const repository = {
      slug: input.repoSlug,
      project: { key: input.projectKey },
    };
    const raw = await this.http.requestJson<RawBitbucketPr>({
      method: "POST",
      path,
      body: {
        title: input.title,
        description: input.description,
        fromRef: { id: normalizeBranchRef(input.sourceBranch), repository },
        toRef: { id: normalizeBranchRef(input.targetBranch), repository },
        reviewers: (input.reviewerUsernames ?? []).map((name) => ({ user: { name } })),
      },
      signal,
    });
    this.invalidateCache();
    return mapBitbucketPr(raw, this.baseUrl);
  }

  async listPullRequestChanges(
    projectKey: string,
    repoSlug: string,
    prId: number,
    signal?: AbortSignal,
  ): Promise<BitbucketPrFileChange[]> {
    const cacheKey = `bb:changes:${projectKey}/${repoSlug}/${prId}`;
    return this.cache.getOrLoad(
      cacheKey,
      PR_DETAIL_TTL_MS,
      async () => {
        interface RawChange {
          path?: { toString?: string };
          srcPath?: { toString?: string };
          type?: string;
        }
        const res = await this.http.requestJson<RawPagedResponse<RawChange>>({
          path: `/rest/api/1.0/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${prId}/changes?limit=100`,
        });
        return res.values
          .filter((c) => Boolean(c.path?.toString))
          .map((c) => {
            const rawType = (c.type ?? "MODIFY").toUpperCase();
            const changeType: BitbucketFileChangeType =
              rawType === "ADD" || rawType === "DELETE" || rawType === "MOVE" ? rawType : "MODIFY";
            return {
              path: c.path!.toString!,
              srcPath: c.srcPath?.toString,
              changeType,
            };
          });
      },
      signal,
    );
  }

  async getFileContentAtRef(
    projectKey: string,
    repoSlug: string,
    filePath: string,
    ref: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const cacheKey = `bb:raw:${projectKey}/${repoSlug}/${ref}/${filePath}`;
    return this.cache.getOrLoad(
      cacheKey,
      5 * 60_000,
      async () => {
        const encodedPath = filePath
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/");
        try {
          return await this.http.requestRaw({
            path: `/rest/api/1.0/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(repoSlug)}/raw/${encodedPath}?at=${encodeURIComponent(ref)}`,
            headers: { Accept: "text/plain" },
          });
        } catch (err) {
          if (err instanceof HttpError && err.statusCode === 404) {
            return "";
          }
          throw err;
        }
      },
      signal,
    );
  }

  invalidateCache(): void {
    this.cache.clear();
  }

  dispose(): void {
    this.cache.clear();
    this.http.dispose();
  }
}
