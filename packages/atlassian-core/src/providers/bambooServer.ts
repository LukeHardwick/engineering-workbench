import { TtlCache } from "../cache/ttlCache.js";
import { CorporateHttpClient, HttpError, isAuthError } from "../http/client.js";
import type {
  BambooBranchSummary,
  BambooBuildDetail,
  BambooBuildState,
  BambooBuildSummary,
  BambooFailedTest,
  BambooJobResult,
  BambooPlanSummary,
  BambooStageResult,
  ConnectionHealthResult,
  ServerConnectionConfig,
} from "../models/types.js";
import { extractAllJiraKeys } from "../utils/jiraKeys.js";
import type { BambooProvider } from "./types.js";

interface RawBambooUser {
  name?: string;
  fullName?: string;
}

interface RawBambooPlan {
  key: string;
  shortName?: string;
  name?: string;
  projectKey?: string;
  projectName?: string;
  enabled?: boolean;
  isBuilding?: boolean;
  isActive?: boolean;
  master?: {
    key?: string;
    shortName?: string;
    name?: string;
    projectName?: string;
  };
}

interface RawBambooPlansResponse {
  plans?: {
    plan?: RawBambooPlan[];
  };
}

interface RawBambooBranchesResponse {
  branches?: {
    branch?: Array<{
      key: string;
      shortName?: string;
      enabled?: boolean;
    }>;
  };
}

interface RawBambooTestError {
  message?: string;
}

interface RawBambooTestResult {
  className?: string;
  methodName?: string;
  duration?: number;
  errors?: {
    error?: RawBambooTestError[];
  };
}

interface RawBambooJobResult {
  key: string;
  plan?: {
    shortKey?: string;
    shortName?: string;
    name?: string;
  };
  buildState?: string;
  state?: string;
  lifeCycleState?: string;
  buildDuration?: number;
  successfulTestCount?: number;
  failedTestCount?: number;
  skippedTestCount?: number;
  testResults?: {
    failedTests?: {
      testResult?: RawBambooTestResult[];
    };
  };
}

interface RawBambooStageResult {
  name?: string;
  state?: string;
  lifeCycleState?: string;
  results?: {
    result?: RawBambooJobResult[];
  };
}

interface RawBambooBuildResult {
  key: string;
  buildResultKey?: string;
  buildNumber?: number;
  buildState?: string;
  state?: string;
  lifeCycleState?: string;
  buildReason?: string;
  buildDuration?: number;
  buildStartedTime?: string;
  buildCompletedTime?: string;
  successfulTestCount?: number;
  failedTestCount?: number;
  skippedTestCount?: number;
  vcsRevisionKey?: string;
  plan?: RawBambooPlan;
  planName?: string;
  projectName?: string;
  stages?: {
    stage?: RawBambooStageResult[];
  };
  logEntries?: {
    logEntry?: Array<{
      formattedDate?: string;
      unstyledLog?: string;
      log?: string;
    }>;
  };
}

interface RawBambooResultsResponse {
  results?: {
    result?: RawBambooBuildResult[];
  };
}

interface RawBambooQueueResponse {
  planKey: string;
  buildNumber: number;
  buildResultKey: string;
  triggerReason?: string;
}

const PLANS_TTL_MS = 120_000;
const BUILDS_TTL_MS = 30_000;
const DETAIL_TTL_MS = 20_000;

function stripHtmlTags(input: string): string {
  return input.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

export function normalizeBambooState(
  state?: string,
  lifeCycleState?: string,
): BambooBuildState {
  const lc = (lifeCycleState ?? "").toLowerCase();
  if (lc === "queued") return "Queued";
  if (lc === "inprogress" || lc === "pending") return "InProgress";

  const st = (state ?? "").toLowerCase();
  if (st === "successful" || st === "success") return "Successful";
  if (st === "failed" || st === "failure") return "Failed";
  if (st === "inprogress") return "InProgress";
  if (st === "queued") return "Queued";
  return "Unknown";
}

function derivePlanKeyFromResultKey(resultKey: string): string {
  const idx = resultKey.lastIndexOf("-");
  return idx > 0 ? resultKey.slice(0, idx) : resultKey;
}

export function mapBambooBuildSummary(
  raw: RawBambooBuildResult,
  baseUrl: string,
): BambooBuildSummary {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const resultKey = raw.buildResultKey ?? raw.key;
  const planKey = raw.plan?.key ?? derivePlanKeyFromResultKey(resultKey);
  const masterPlanKey = raw.plan?.master?.key ?? planKey;
  const isBranch = Boolean(raw.plan?.master?.key);
  const branchName = isBranch ? (raw.plan?.shortName ?? "branch") : "main";
  const planName =
    raw.plan?.master?.name ??
    raw.plan?.master?.shortName ??
    raw.planName ??
    raw.plan?.shortName ??
    raw.plan?.name ??
    planKey;
  const projectName =
    raw.plan?.master?.projectName ?? raw.projectName ?? raw.plan?.projectName ?? "";
  const buildReason = stripHtmlTags(raw.buildReason ?? "");

  return {
    resultKey,
    planKey,
    masterPlanKey,
    planName,
    projectName,
    branchName,
    buildNumber: raw.buildNumber ?? 0,
    state: normalizeBambooState(raw.buildState ?? raw.state, raw.lifeCycleState),
    lifeCycleState: raw.lifeCycleState ?? "Finished",
    buildReason: buildReason || "Triggered build",
    durationMs: raw.buildDuration ?? 0,
    startedAt: raw.buildStartedTime,
    completedAt: raw.buildCompletedTime,
    successfulTestCount: raw.successfulTestCount ?? 0,
    failedTestCount: raw.failedTestCount ?? 0,
    skippedTestCount: raw.skippedTestCount ?? 0,
    vcsRevisionKey: raw.vcsRevisionKey,
    linkedJiraKeys: extractAllJiraKeys(`${branchName} ${buildReason}`),
    browseUrl: `${normalizedBase}/browse/${encodeURIComponent(resultKey)}`,
  };
}

export function mapBambooBuildDetail(
  raw: RawBambooBuildResult,
  baseUrl: string,
): BambooBuildDetail {
  const summary = mapBambooBuildSummary(raw, baseUrl);
  const stages: BambooStageResult[] = (raw.stages?.stage ?? []).map((stage) => {
    const jobs: BambooJobResult[] = (stage.results?.result ?? []).map((job) => {
      const failedTests: BambooFailedTest[] = (
        job.testResults?.failedTests?.testResult ?? []
      ).map((t) => ({
        className: t.className ?? "UnknownClass",
        methodName: t.methodName ?? "unknownTest",
        durationMs: t.duration ?? 0,
        errorMessage:
          t.errors?.error
            ?.map((e) => e.message ?? "")
            .filter(Boolean)
            .join("\n") || "Test failed without error message.",
      }));

      return {
        key: job.key,
        shortKey: job.plan?.shortKey ?? job.key,
        name: job.plan?.shortName ?? job.plan?.name ?? job.key,
        state: normalizeBambooState(job.buildState ?? job.state, job.lifeCycleState),
        durationMs: job.buildDuration ?? 0,
        successfulTestCount: job.successfulTestCount ?? 0,
        failedTestCount: job.failedTestCount ?? failedTests.length,
        skippedTestCount: job.skippedTestCount ?? 0,
        failedTests,
      };
    });

    return {
      name: stage.name ?? "Stage",
      state: normalizeBambooState(stage.state, stage.lifeCycleState),
      jobs,
    };
  });

  return {
    ...summary,
    stages,
  };
}

function normalizeBranchForMatch(branch: string): string {
  return branch
    .trim()
    .toLowerCase()
    .replace(/^refs\/heads\//, "")
    .replace(/[^a-z0-9]+/g, "-");
}

export class BambooServerProvider implements BambooProvider {
  public readonly mode = "live" as const;
  private readonly http: CorporateHttpClient;
  private readonly baseUrl: string;
  private readonly cache = new TtlCache(200);

  constructor(config: ServerConnectionConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.http = new CorporateHttpClient(config);
  }

  async testConnection(signal?: AbortSignal): Promise<ConnectionHealthResult> {
    const start = Date.now();
    try {
      const me = await this.http.requestJson<RawBambooUser>({
        path: "/rest/api/latest/currentUser.json",
        signal,
      });
      return {
        service: "bamboo",
        ok: true,
        latencyMs: Date.now() - start,
        userDisplayName: me.fullName ?? me.name ?? "Authenticated User",
      };
    } catch (err) {
      return {
        service: "bamboo",
        ok: false,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listPlans(signal?: AbortSignal): Promise<BambooPlanSummary[]> {
    return this.cache.getOrLoad(
      "plans",
      PLANS_TTL_MS,
      async () => {
        const resp = await this.http.requestJson<RawBambooPlansResponse>({
          path: "/rest/api/latest/plan.json?max-results=100&expand=plans.plan",
        });
        return (resp.plans?.plan ?? []).map((p) => ({
          key: p.key,
          projectKey: p.projectKey ?? p.key.split("-")[0] ?? "",
          projectName: p.projectName ?? "",
          shortName: p.shortName ?? p.name ?? p.key,
          name: p.name ?? p.shortName ?? p.key,
          enabled: p.enabled ?? true,
          isBuilding: p.isBuilding ?? false,
          isActive: p.isActive ?? false,
          browseUrl: `${this.baseUrl}/browse/${encodeURIComponent(p.key)}`,
        }));
      },
      signal,
    );
  }

  private async listPlanBranches(
    planKey: string,
    signal?: AbortSignal,
  ): Promise<BambooBranchSummary[]> {
    return this.cache.getOrLoad(
      `branches:${planKey}`,
      PLANS_TTL_MS,
      async () => {
        const resp = await this.http.requestJson<RawBambooBranchesResponse>({
          path: `/rest/api/latest/plan/${encodeURIComponent(planKey)}/branch.json?max-results=100&enabledOnly=true`,
        });
        return (resp.branches?.branch ?? []).map((b) => ({
          key: b.key,
          planKey,
          shortName: b.shortName ?? b.key,
          enabled: b.enabled ?? true,
          browseUrl: `${this.baseUrl}/browse/${encodeURIComponent(b.key)}`,
        }));
      },
      signal,
    );
  }

  async listRecentBuilds(
    planKeys?: string[],
    maxResults = 25,
    signal?: AbortSignal,
  ): Promise<BambooBuildSummary[]> {
    const normalizedKeys = (planKeys ?? []).map((k) => k.trim()).filter(Boolean);
    const cacheKey = `recent:${normalizedKeys.join(",")}:${maxResults}`;

    return this.cache.getOrLoad(
      cacheKey,
      BUILDS_TTL_MS,
      async () => {
        if (normalizedKeys.length === 0) {
          const resp = await this.http.requestJson<RawBambooResultsResponse>({
            path: `/rest/api/latest/result.json?includeAllStates=true&max-results=${maxResults}&expand=results.result.plan`,
          });
          return (resp.results?.result ?? []).map((r) => mapBambooBuildSummary(r, this.baseUrl));
        }

        const perPlan = Math.max(3, Math.ceil(maxResults / normalizedKeys.length));
        const all: BambooBuildSummary[] = [];
        const results = await Promise.allSettled(
          normalizedKeys.map((planKey) =>
            this.http.requestJson<RawBambooResultsResponse>({
              path: `/rest/api/latest/result/${encodeURIComponent(planKey)}.json?includeAllStates=true&max-results=${perPlan}&expand=results.result.plan`,
            }),
          ),
        );

        let firstRejection: unknown;
        let fulfilledCount = 0;
        for (const item of results) {
          if (item.status === "fulfilled") {
            fulfilledCount += 1;
            for (const raw of item.value.results?.result ?? []) {
              all.push(mapBambooBuildSummary(raw, this.baseUrl));
            }
          } else {
            if (isAuthError(item.reason)) {
              throw item.reason;
            }
            if (firstRejection === undefined) {
              firstRejection = item.reason;
            }
          }
        }

        if (fulfilledCount === 0 && firstRejection !== undefined) {
          throw firstRejection;
        }

        all.sort((a, b) => {
          const timeA = Date.parse(a.startedAt ?? a.completedAt ?? "") || 0;
          const timeB = Date.parse(b.startedAt ?? b.completedAt ?? "") || 0;
          if (timeB !== timeA) return timeB - timeA;
          return b.buildNumber - a.buildNumber;
        });

        return all.slice(0, maxResults);
      },
      signal,
    );
  }

  async getLatestBuildForBranch(
    branchName: string,
    signal?: AbortSignal,
  ): Promise<BambooBuildSummary | undefined> {
    const targetNorm = normalizeBranchForMatch(branchName);
    if (!targetNorm) return undefined;

    // 1. Check recent builds first (fast, 1 cached call)
    const recent = await this.listRecentBuilds(undefined, 40, signal);
    const directMatch = recent.find(
      (b) => normalizeBranchForMatch(b.branchName) === targetNorm,
    );
    if (directMatch) return directMatch;

    // 2. Scan enabled plans for a matching plan branch
    const plans = await this.listPlans(signal);
    const branchLists = await Promise.allSettled(
      plans.slice(0, 15).map((p) => this.listPlanBranches(p.key, signal)),
    );
    let matchedBranch: BambooBranchSummary | undefined;
    for (const entry of branchLists) {
      if (entry.status !== "fulfilled") continue;
      const found = entry.value.find(
        (br) => normalizeBranchForMatch(br.shortName) === targetNorm,
      );
      if (found) {
        matchedBranch = found;
        break;
      }
    }

    if (matchedBranch) {
      const resp = await this.http.requestJson<RawBambooResultsResponse>({
        path: `/rest/api/latest/result/${encodeURIComponent(matchedBranch.key)}.json?includeAllStates=true&max-results=1&expand=results.result.plan`,
        signal,
      });
      const first = resp.results?.result?.[0];
      if (first) {
        return mapBambooBuildSummary(first, this.baseUrl);
      }
    }

    return undefined;
  }

  async getBuildDetail(
    resultKey: string,
    signal?: AbortSignal,
  ): Promise<BambooBuildDetail | undefined> {
    try {
      return await this.cache.getOrLoad(
        `detail:${resultKey}`,
        DETAIL_TTL_MS,
        async () => {
          const raw = await this.http.requestJson<RawBambooBuildResult>({
            path: `/rest/api/latest/result/${encodeURIComponent(resultKey)}.json?expand=plan,stages.stage.results.result.testResults.failedTests.testResult.errors`,
          });
          return mapBambooBuildDetail(raw, this.baseUrl);
        },
        signal,
      );
    } catch (err) {
      if (err instanceof HttpError && err.statusCode === 404) {
        return undefined;
      }
      throw err;
    }
  }

  async getJobLog(
    jobResultKey: string,
    maxLines = 250,
    signal?: AbortSignal,
  ): Promise<string> {
    try {
      const raw = await this.http.requestJson<RawBambooBuildResult>({
        path: `/rest/api/latest/result/${encodeURIComponent(jobResultKey)}.json?expand=logEntries&max-results=${maxLines}`,
        signal,
      });
      const entries = raw.logEntries?.logEntry ?? [];
      if (entries.length > 0) {
        return entries
          .slice(-maxLines)
          .map((e) => {
            const prefix = e.formattedDate ? `[${e.formattedDate}] ` : "";
            return `${prefix}${e.unstyledLog ?? e.log ?? ""}`;
          })
          .join("\n");
      }
    } catch {
      // Fall through to raw build_logs endpoint
    }

    const jobPlanKey = derivePlanKeyFromResultKey(jobResultKey);
    const text = await this.http.requestRaw({
      path: `/download/${encodeURIComponent(jobPlanKey)}/build_logs/${encodeURIComponent(jobResultKey)}.log`,
      headers: { Accept: "text/plain" },
      signal,
    });
    const lines = text.split(/\r?\n/);
    return lines.slice(-maxLines).join("\n");
  }

  async triggerBuild(planKey: string, signal?: AbortSignal): Promise<BambooBuildSummary> {
    const queued = await this.http.requestJson<RawBambooQueueResponse>({
      method: "POST",
      path: `/rest/api/latest/queue/${encodeURIComponent(planKey)}.json`,
      body: {},
      signal,
    });
    this.cache.invalidatePrefix("recent:");
    this.cache.invalidatePrefix("detail:");
    return {
      resultKey: queued.buildResultKey,
      planKey: queued.planKey,
      masterPlanKey: queued.planKey,
      planName: queued.planKey,
      projectName: "",
      branchName: "triggered",
      buildNumber: queued.buildNumber,
      state: "Queued",
      lifeCycleState: "Queued",
      buildReason: stripHtmlTags(queued.triggerReason ?? "Manual build triggered from VS Code"),
      durationMs: 0,
      startedAt: new Date().toISOString(),
      successfulTestCount: 0,
      failedTestCount: 0,
      skippedTestCount: 0,
      linkedJiraKeys: [],
      browseUrl: `${this.baseUrl}/browse/${encodeURIComponent(queued.buildResultKey)}`,
    };
  }

  async stopBuild(resultKey: string, signal?: AbortSignal): Promise<void> {
    await this.http.requestRaw({
      method: "DELETE",
      path: `/rest/api/latest/queue/${encodeURIComponent(resultKey)}.json`,
      signal,
    });
    this.cache.invalidatePrefix("recent:");
    this.cache.invalidate(`detail:${resultKey}`);
  }

  invalidateCache(): void {
    this.cache.clear();
  }

  dispose(): void {
    this.invalidateCache();
    this.http.dispose();
  }
}
