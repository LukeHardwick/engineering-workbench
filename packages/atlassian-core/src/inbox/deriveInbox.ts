import type { BambooBuildSummary, BitbucketPullRequest, JiraIssue } from "../models/types.js";
import { extractFirstJiraKey } from "../utils/jiraKeys.js";

/**
 * "Needs Attention" groups, ordered by the action the user must take
 * (not by source system), most urgent first.
 */
export type InboxGroup = "review" | "returned" | "blocked" | "ready" | "active" | "waiting";

export const INBOX_GROUP_ORDER: readonly InboxGroup[] = [
  "review",
  "returned",
  "blocked",
  "ready",
  "active",
  "waiting",
];

export const INBOX_GROUP_LABELS: Record<InboxGroup, string> = {
  review: "Needs Your Review",
  returned: "Returned to You",
  blocked: "Blocked",
  ready: "Ready to Merge",
  active: "My Active Issues",
  waiting: "Waiting on Others",
};

/** Groups that count towards the unread badge (things the user must act on). */
export const ACTIONABLE_INBOX_GROUPS: ReadonlySet<InboxGroup> = new Set([
  "review",
  "returned",
  "blocked",
  "ready",
]);

interface InboxItemBase {
  /** Stable identity across polls, e.g. `pr:SIM/dds-core#12`. */
  id: string;
  group: InboxGroup;
  title: string;
  /** Short reason the item is in its group, e.g. "Needs work from Jordan". */
  reason: string;
  /** Changes whenever the item meaningfully changes; drives unread + snooze/done resurfacing. */
  version: string;
  updatedAt: number;
}

export type InboxItem =
  | (InboxItemBase & { kind: "pr"; pr: BitbucketPullRequest; build?: BambooBuildSummary })
  | (InboxItemBase & { kind: "build"; build: BambooBuildSummary })
  | (InboxItemBase & { kind: "issue"; issue: JiraIssue });

export interface DeriveInboxInput {
  /** Bitbucket username of the current user, if known. */
  me?: string;
  toReview?: BitbucketPullRequest[];
  myPrs?: BitbucketPullRequest[];
  myIssues?: JiraIssue[];
  builds?: BambooBuildSummary[];
}

function buildTime(b: BambooBuildSummary): number {
  const t = Date.parse(b.completedAt ?? b.startedAt ?? "");
  return Number.isNaN(t) ? 0 : t;
}

function isNewer(b: BambooBuildSummary, prev: BambooBuildSummary): boolean {
  return buildTime(b) > buildTime(prev) || (buildTime(b) === buildTime(prev) && b.buildNumber > prev.buildNumber);
}

/** Keeps only the most recent build per branch (an older failure is irrelevant once a newer build ran). */
export function latestBuildPerBranch(builds: BambooBuildSummary[]): Map<string, BambooBuildSummary> {
  return latestBuildBy(builds, (b) => b.branchName.toLowerCase());
}

/**
 * Keeps the most recent build per (master plan, branch). The same branch name can be
 * built by several plans (e.g. the C++ and C# repos), so plans must not overwrite each other.
 */
export function latestBuildPerPlanBranch(builds: BambooBuildSummary[]): Map<string, BambooBuildSummary> {
  return latestBuildBy(builds, (b) => `${b.masterPlanKey || b.planKey}|${b.branchName.toLowerCase()}`);
}

function latestBuildBy(
  builds: BambooBuildSummary[],
  keyOf: (b: BambooBuildSummary) => string,
): Map<string, BambooBuildSummary> {
  const latest = new Map<string, BambooBuildSummary>();
  for (const b of builds) {
    const key = keyOf(b);
    const prev = latest.get(key);
    if (!prev || isNewer(b, prev)) {
      latest.set(key, b);
    }
  }
  return latest;
}

/**
 * Resolves several candidate builds (one per plan) to a single verdict. Without a
 * plan→repo mapping we can't tell which plan builds this PR's repo, so a failure only
 * counts when every candidate plan failed; anything mixed is "unknown".
 */
function resolveCandidates(candidates: BambooBuildSummary[]): BambooBuildSummary | undefined {
  if (candidates.length <= 1) return candidates[0];
  if (!candidates.every((b) => b.state === "Failed")) return undefined;
  return candidates.reduce((best, b) => (isNewer(b, best) ? b : best));
}

/**
 * Matches a PR to its latest build: exact branch name first, then a shared Jira key in
 * the branch names, but only when exactly one plan/branch carries that key.
 */
function findBuildForPr(
  pr: BitbucketPullRequest,
  latest: Map<string, BambooBuildSummary>,
): BambooBuildSummary | undefined {
  const branch = pr.sourceBranch.toLowerCase();
  const exact = [...latest.values()].filter((b) => b.branchName.toLowerCase() === branch);
  if (exact.length > 0) return resolveCandidates(exact);
  const prKey = extractFirstJiraKey(pr.sourceBranch);
  if (!prKey) return undefined;
  const byKey = [...latest.values()].filter((b) => extractFirstJiraKey(b.branchName) === prKey);
  return byKey.length === 1 ? byKey[0] : undefined;
}

function prId(pr: BitbucketPullRequest): string {
  return `pr:${pr.projectKey}/${pr.repoSlug}#${pr.id}`;
}

/**
 * The build is deliberately not part of a PR's version: a build falling out of the
 * recent-builds window must not mark the PR unread or resurface done/snoozed items.
 * Only a build that is the reason the PR is blocked adds a suffix.
 */
function prVersion(pr: BitbucketPullRequest, blockingBuild?: BambooBuildSummary): string {
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh array from map(); lib is ES2022 (no toSorted)
  const reviews = pr.reviewers.map((r) => `${r.username}=${r.status}`).sort().join(",");
  const base = `${pr.updatedDate}|${reviews}|${pr.commentCount}`;
  return blockingBuild ? `${base}|build:${blockingBuild.resultKey}:${blockingBuild.state}` : base;
}

function names(list: { displayName: string }[]): string {
  return list.map((r) => r.displayName).join(", ");
}

function describeFailedBuild(b: BambooBuildSummary): string {
  const tests = b.failedTestCount > 0 ? ` (${b.failedTestCount} failed test${b.failedTestCount === 1 ? "" : "s"})` : "";
  return `Build #${b.buildNumber} failed${tests}`;
}

/**
 * Pure function: merges Bitbucket, Jira and Bamboo signals into one list grouped
 * by the action the user needs to take. Each source item lands in exactly one group.
 */
export function deriveInbox(input: DeriveInboxInput): InboxItem[] {
  const me = input.me?.toLowerCase();
  const latest = latestBuildPerPlanBranch(input.builds ?? []);
  const items: InboxItem[] = [];
  const myPrs = input.myPrs ?? [];
  const seenPrIds = new Set<string>();
  const coveredJiraKeys = new Set<string>();
  const coveredBranches = new Set<string>();

  for (const pr of input.toReview ?? []) {
    if (pr.state !== "OPEN") continue;
    if (me && pr.author.toLowerCase() === me) continue;
    const mine = me ? pr.reviewers.find((r) => r.username.toLowerCase() === me) : undefined;
    // Already approved / marked needs-work: nothing to do until the author responds.
    if (mine && mine.status !== "UNAPPROVED") continue;
    const id = prId(pr);
    seenPrIds.add(id);
    items.push({
      id,
      kind: "pr",
      group: "review",
      title: `#${pr.id} ${pr.title}`,
      reason: `By ${pr.authorDisplayName}`,
      version: prVersion(pr),
      updatedAt: pr.updatedDate,
      pr,
    });
  }

  for (const pr of myPrs) {
    if (pr.state !== "OPEN") continue;
    const id = prId(pr);
    if (seenPrIds.has(id)) continue;
    seenPrIds.add(id);
    for (const key of pr.linkedJiraKeys) coveredJiraKeys.add(key.toUpperCase());
    const build = findBuildForPr(pr, latest);
    if (build) coveredBranches.add(build.branchName.toLowerCase());

    const needsWork = pr.reviewers.filter((r) => r.status === "NEEDS_WORK");
    const approved = pr.reviewers.filter((r) => r.status === "APPROVED");
    let group: InboxGroup;
    let reason: string;
    let blockingBuild: BambooBuildSummary | undefined;
    if (needsWork.length > 0) {
      group = "returned";
      reason = `Needs work from ${names(needsWork)}`;
    } else if (build?.state === "Failed") {
      group = "blocked";
      reason = describeFailedBuild(build);
      blockingBuild = build;
    } else if (pr.reviewers.length === 0) {
      group = "blocked";
      reason = "No reviewers assigned";
    } else if (approved.length === pr.reviewers.length) {
      group = "ready";
      reason = `Approved by ${names(approved)}`;
    } else {
      group = "waiting";
      reason = `${approved.length}/${pr.reviewers.length} approved · waiting on ${names(
        pr.reviewers.filter((r) => r.status === "UNAPPROVED"),
      )}`;
    }
    items.push({
      id,
      kind: "pr",
      group,
      title: `#${pr.id} ${pr.title}`,
      reason,
      version: prVersion(pr, blockingBuild),
      updatedAt: pr.updatedDate,
      pr,
      build,
    });
  }

  const myIssues = (input.myIssues ?? []).filter((i) => i.statusCategory !== "done");
  const myIssueKeys = new Set(myIssues.map((i) => i.key.toUpperCase()));

  // Failed builds on branches tied to my issues that have no PR yet.
  for (const build of latest.values()) {
    if (build.state !== "Failed") continue;
    if (coveredBranches.has(build.branchName.toLowerCase())) continue;
    const key = extractFirstJiraKey(build.branchName)?.toUpperCase();
    if (!key || !myIssueKeys.has(key) || coveredJiraKeys.has(key)) continue;
    items.push({
      id: `build:${build.planKey}`,
      kind: "build",
      group: "blocked",
      title: `${build.planName} · ${build.branchName}`,
      reason: describeFailedBuild(build),
      version: build.resultKey,
      updatedAt: buildTime(build),
      build,
    });
  }

  for (const issue of myIssues) {
    if (issue.statusCategory !== "inprogress") continue;
    if (coveredJiraKeys.has(issue.key.toUpperCase())) continue;
    const updatedAt = Date.parse(issue.updated);
    items.push({
      id: `issue:${issue.key}`,
      kind: "issue",
      group: "active",
      title: `${issue.key} ${issue.summary}`,
      reason: `${issue.status} · ${issue.priority}`,
      version: `${issue.updated}|${issue.status}`,
      updatedAt: Number.isNaN(updatedAt) ? 0 : updatedAt,
      issue,
    });
  }

  const order = new Map(INBOX_GROUP_ORDER.map((g, i) => [g, i]));
  // oxlint-disable-next-line unicorn/no-array-sort -- items is a local array built above; lib is ES2022 (no toSorted)
  return items.sort(
    (a, b) => (order.get(a.group) ?? 0) - (order.get(b.group) ?? 0) || b.updatedAt - a.updatedAt,
  );
}

/** Which upstream service an inbox item is derived from. */
export type InboxSource = "jira" | "bitbucket" | "bamboo";

/** Maps an item id (`pr:…`, `issue:…`, `build:…`) to the service it comes from. */
export function inboxItemSource(id: string): InboxSource | undefined {
  if (id.startsWith("pr:")) return "bitbucket";
  if (id.startsWith("issue:")) return "jira";
  if (id.startsWith("build:")) return "bamboo";
  return undefined;
}

/** Persisted per-user triage state (seen / snoozed / done), keyed by item id. */
export interface InboxTriageState {
  /**
   * Legacy flag: true once every source has been baselined. Older saved state only
   * has this, so `true` here means all sources are baselined.
   */
  baselined: boolean;
  /** Sources whose first successful load has been marked read, so the badge starts meaningful. */
  baselinedSources?: InboxSource[];
  seen: Record<string, string>;
  done: Record<string, string>;
  snoozed: Record<string, { until: number; version: string }>;
}

export function emptyTriageState(): InboxTriageState {
  return { baselined: false, seen: {}, done: {}, snoozed: {} };
}

export interface TriagedInboxItem {
  item: InboxItem;
  unread: boolean;
}

/**
 * Applies triage state: hides done/snoozed items until they change (new version)
 * or the snooze expires, and flags unread items.
 */
export function applyTriage(
  items: InboxItem[],
  state: InboxTriageState,
  now: number,
): { visible: TriagedInboxItem[]; hiddenCount: number } {
  const visible: TriagedInboxItem[] = [];
  let hiddenCount = 0;
  for (const item of items) {
    if (state.done[item.id] === item.version) {
      hiddenCount++;
      continue;
    }
    const snooze = state.snoozed[item.id];
    if (snooze && snooze.version === item.version && snooze.until > now) {
      hiddenCount++;
      continue;
    }
    visible.push({ item, unread: state.seen[item.id] !== item.version });
  }
  return { visible, hiddenCount };
}

export const ALL_INBOX_SOURCES: readonly InboxSource[] = ["jira", "bitbucket", "bamboo"];

/**
 * Marks items from newly-successful sources as read on their first load, so a source
 * that was down on first install doesn't flood the badge once it comes back.
 * Returns a new state; `succeeded` lists the sources that loaded this poll.
 */
export function baselineTriageState(
  state: InboxTriageState,
  items: InboxItem[],
  succeeded: ReadonlySet<InboxSource>,
): InboxTriageState {
  const done = new Set<InboxSource>(state.baselined ? ALL_INBOX_SOURCES : (state.baselinedSources ?? []));
  const fresh = [...succeeded].filter((s) => !done.has(s));
  if (fresh.length === 0) return state;
  const seen = { ...state.seen };
  for (const item of items) {
    const src = inboxItemSource(item.id);
    if (src && fresh.includes(src)) seen[item.id] = item.version;
  }
  for (const s of fresh) done.add(s);
  const all = ALL_INBOX_SOURCES.every((s) => done.has(s));
  return { ...state, seen, baselined: all, baselinedSources: [...done] };
}

/**
 * Drops state for items that no longer exist, so storage doesn't grow forever.
 * Pass `prunable` to only drop ids whose source loaded successfully this poll;
 * an unreachable source must not wipe its items' seen/done/snoozed state.
 */
export function pruneTriageState(
  state: InboxTriageState,
  items: InboxItem[],
  now: number,
  prunable?: ReadonlySet<InboxSource>,
): InboxTriageState {
  const live = new Set(items.map((i) => i.id));
  const canDrop = (id: string): boolean => {
    if (!prunable) return true;
    const src = inboxItemSource(id);
    return src !== undefined && prunable.has(src);
  };
  const keep = <T>(rec: Record<string, T>, extra?: (v: T) => boolean): Record<string, T> =>
    Object.fromEntries(
      Object.entries(rec).filter(([id, v]) => (live.has(id) || !canDrop(id)) && (!extra || extra(v))),
    );
  return {
    ...state,
    seen: keep(state.seen),
    done: keep(state.done),
    snoozed: keep(state.snoozed, (s) => s.until > now),
  };
}
