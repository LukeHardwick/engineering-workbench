import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import {
  BambooServerProvider,
  BitbucketServerProvider,
  buildAuthHeaders,
  buildBranchName,
  extractAllJiraKeys,
  extractFirstJiraKey,
  HttpError,
  isAuthError,
  JiraServerProvider,
  mapBambooBuildDetail,
  mapBitbucketPr,
  MockBambooProvider,
  MockBitbucketProvider,
  MockJiraProvider,
  normalizeBambooState,
  TtlCache,
} from "../dist/index.js";

describe("auth/headers & HttpError", () => {
  it("builds Bearer header for PAT", () => {
    assert.deepEqual(buildAuthHeaders({ type: "pat", token: "abc123" }), {
      Authorization: "Bearer abc123",
    });
  });

  it("builds Basic header with base64 credentials", () => {
    const headers = buildAuthHeaders({ type: "basic", username: "morgan", password: "secret" });
    assert.equal(headers.Authorization, `Basic ${Buffer.from("morgan:secret").toString("base64")}`);
  });

  it("supports custom header and cookie fallbacks for SSO environments", () => {
    assert.deepEqual(
      buildAuthHeaders({ type: "cookie", cookie: "JSESSIONID=xyz" }),
      { Cookie: "JSESSIONID=xyz" },
    );
    assert.deepEqual(
      buildAuthHeaders({ type: "header", headerName: "X-Auth-Token", headerValue: "tok" }),
      { "X-Auth-Token": "tok" },
    );
  });

  it("detects 401/403 auth expiry errors", () => {
    assert.equal(isAuthError(new HttpError(401, "Unauthorized", "")), true);
    assert.equal(isAuthError(new HttpError(403, "Forbidden", "")), true);
    assert.equal(isAuthError(new HttpError(404, "Not Found", "")), false);
    assert.equal(isAuthError(new Error("timeout")), false);
  });
});

describe("utils/jiraKeys", () => {
  it("extracts first and all unique Jira keys", () => {
    assert.equal(extractFirstJiraKey("bugfix/SIM-142-dds-qos"), "SIM-142");
    assert.deepEqual(
      extractAllJiraKeys("Fixes SIM-142 and relates to HLA2-99 (dup SIM-142)"),
      ["SIM-142", "HLA2-99"],
    );
    assert.equal(extractFirstJiraKey("main"), undefined);
  });

  it("builds standardized branch names", () => {
    assert.equal(
      buildBranchName("SIM-142", "Fix DDS QoS reliability mismatch!", "Bug"),
      "bugfix/SIM-142-fix-dds-qos-reliability-mismatch",
    );
    assert.equal(
      buildBranchName("SIM-163", "Add Team Starter Pack", "Task"),
      "feature/SIM-163-add-team-starter-pack",
    );
  });
});

describe("cache/TtlCache", () => {
  it("deduplicates concurrent in-flight loads and serves cached results", async () => {
    const cache = new TtlCache(10);
    let calls = 0;
    const loader = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return "payload";
    };

    const [a, b] = await Promise.all([
      cache.getOrLoad("k1", 5_000, loader),
      cache.getOrLoad("k1", 5_000, loader),
    ]);
    assert.equal(a, "payload");
    assert.equal(b, "payload");
    assert.equal(calls, 1);

    const c = await cache.getOrLoad("k1", 5_000, loader);
    assert.equal(c, "payload");
    assert.equal(calls, 1);
  });

  it("does not poison cache when invalidated while an in-flight load is pending", async () => {
    const cache = new TtlCache(10);
    let resolveFirst!: (val: string) => void;
    const firstPromise = cache.getOrLoad(
      "k-race",
      5_000,
      () => new Promise<string>((resolve) => { resolveFirst = resolve; }),
    );

    cache.invalidate("k-race");
    resolveFirst("stale-value");
    assert.equal(await firstPromise, "stale-value");
    assert.equal(cache.get("k-race"), undefined);
  });

  it("isolates one caller's AbortSignal from a concurrent caller sharing the same in-flight load", async () => {
    const cache = new TtlCache(10);
    const acA = new AbortController();
    const acB = new AbortController();
    let calls = 0;

    const loader = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 25));
      return "fresh";
    };

    const pA = cache.getOrLoad("k-abort", 5_000, loader, acA.signal);
    const pB = cache.getOrLoad("k-abort", 5_000, loader, acB.signal);
    acA.abort();

    await assert.rejects(() => pA, /aborted/i);
    assert.equal(await pB, "fresh");
    assert.equal(calls, 1);
  });
});

describe("providers/mockProviders", () => {
  it("enforces required transition fields and updates Jira status", async () => {
    const jira = new MockJiraProvider();
    const issues = await jira.listMyIssues();
    assert.ok(issues.length >= 3);

    await jira.transitionIssue("SIM-163", "21");
    await assert.rejects(() => jira.transitionIssue("SIM-163", "41"));
    await jira.transitionIssue("SIM-163", "41", { resolution: { name: "Done" } });

    await jira.addComment("SIM-163", "Completed scaffolding.");
    const updated = await jira.getIssue("SIM-163");
    assert.equal(updated?.status, "Done");
    assert.equal(updated?.comments?.at(-1)?.body, "Completed scaffolding.");
  });

  it("returns Jira Agile board columns and sprint issues", async () => {
    const jira = new MockJiraProvider();
    const boards = await jira.listBoards();
    assert.ok(boards.length >= 2);

    const boardData = await jira.getBoardData(boards[0]?.id);
    assert.equal(boardData.columns.length, 4);
    assert.ok(boardData.issues.length >= 5);
  });

  it("supports dynamic project issue types and issue creation", async () => {
    const jira = new MockJiraProvider();
    const projects = await jira.listProjects();
    assert.equal(projects.length, 2);

    const simTypes = await jira.getCreateIssueTypes("SIM");
    const toolsTypes = await jira.getCreateIssueTypes("TOOLS");
    assert.ok(simTypes.some((t) => t.subtask));
    assert.ok(!toolsTypes.some((t) => t.subtask));

    const storyFields = await jira.getCreateFields("SIM", "2");
    assert.ok(storyFields.some((f) => f.name === "Acceptance Criteria" && f.required));
    const bugFields = await jira.getCreateFields("SIM", "4");
    assert.ok(bugFields.some((f) => f.name === "Steps to Reproduce" && f.required));

    const created = await jira.createIssue({
      projectKey: "SIM",
      issueTypeName: "Bug",
      summary: "Validate DDS QoS durability",
      description: "Automated test ticket",
      customFields: { customfield_10421: { value: "Major" } },
    });
    assert.ok(created.key.startsWith("SIM-"));
    const reloaded = await jira.getIssue(created.key);
    assert.equal(reloaded?.summary, "Validate DDS QoS durability");
    assert.ok(reloaded?.description.includes("Major"));
  });

  it("supports Bitbucket demo review status toggle, comments, and PR diffs", async () => {
    const bb = new MockBitbucketProvider();
    const toReview = await bb.listPullRequestsToReview();
    assert.ok(toReview.length >= 2);

    await bb.setReviewStatus("SIM", "hla-cpp-bridge", 412, "APPROVED");
    let pr = await bb.getPullRequest("SIM", "hla-cpp-bridge", 412);
    assert.equal(pr?.reviewers.find((r) => r.username === "morgan")?.status, "APPROVED");
    assert.ok((pr?.changedFiles?.length ?? 0) >= 2);

    const base = await bb.getFileContentAtRef(
      "SIM",
      "hla-cpp-bridge",
      "src/ambassador/ObjectRegistry.cpp",
      "develop",
    );
    const head = await bb.getFileContentAtRef(
      "SIM",
      "hla-cpp-bridge",
      "src/ambassador/ObjectRegistry.cpp",
      "bugfix/SIM-151-null-object-handle",
    );
    assert.notEqual(base, head);

    await bb.setReviewStatus("SIM", "hla-cpp-bridge", 412, "UNAPPROVED");
    pr = await bb.getPullRequest("SIM", "hla-cpp-bridge", 412);
    assert.equal(pr?.reviewers.find((r) => r.username === "morgan")?.status, "UNAPPROVED");
  });

  it("supports Bamboo demo plans, branch matching, failed tests, logs, trigger & stop", async () => {
    const bamboo = new MockBambooProvider();
    const plans = await bamboo.listPlans();
    assert.ok(plans.length >= 3);

    const branchBuild = await bamboo.getLatestBuildForBranch("feature/SIM-142-fix-dds-qos");
    assert.equal(branchBuild?.resultKey, "SIM-DDS0-42");
    assert.equal(branchBuild?.state, "Failed");

    const detail = await bamboo.getBuildDetail("SIM-DDS0-42");
    assert.equal(detail?.stages.length, 2);
    const failedJob = detail?.stages[1]?.jobs[0];
    assert.equal(failedJob?.failedTests.length, 2);

    const log = await bamboo.getJobLog("SIM-DDS0-SMOKE-42", 50);
    assert.ok(log.includes("Incompatible QoS on topic 'EntityState'"));

    const queued = await bamboo.triggerBuild("SIM-DDS0");
    assert.equal(queued.state, "Queued");
    await bamboo.stopBuild(queued.resultKey);
    const stopped = await bamboo.getBuildDetail(queued.resultKey);
    assert.equal(stopped?.state, "Failed");
    assert.ok(stopped?.buildReason.includes("stopped by user"));
  });
});

describe("providers/bambooServer", () => {
  it("normalizes Bamboo states and maps stages, failed tests, and HTML build reasons", () => {
    assert.equal(normalizeBambooState("Successful", "Finished"), "Successful");
    assert.equal(normalizeBambooState("Failed", "Finished"), "Failed");
    assert.equal(normalizeBambooState("Unknown", "InProgress"), "InProgress");
    assert.equal(normalizeBambooState("Unknown", "Queued"), "Queued");

    const detail = mapBambooBuildDetail(
      {
        key: "SIM-DDS0-42",
        buildNumber: 42,
        buildState: "Failed",
        lifeCycleState: "Finished",
        buildReason: "Code updated by <a href=\"/user/morgan\">Morgan</a> for SIM-142",
        buildDuration: 45_000,
        successfulTestCount: 10,
        failedTestCount: 1,
        plan: {
          key: "SIM-DDS0",
          shortName: "feature/SIM-142-qos",
          master: {
            key: "SIM-DDS",
            shortName: "DDS Bridge",
            projectName: "Simulation Core",
          },
        },
        stages: {
          stage: [
            {
              name: "Test",
              state: "Failed",
              results: {
                result: [
                  {
                    key: "SIM-DDS0-TEST-42",
                    buildState: "Failed",
                    plan: { shortKey: "TEST", shortName: "Unit Tests" },
                    testResults: {
                      failedTests: {
                        testResult: [
                          {
                            className: "QosTest",
                            methodName: "MatchesReliability",
                            duration: 120,
                            errors: { error: [{ message: "Expected RELIABLE" }] },
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      "https://bamboo.internal.example/",
    );

    assert.equal(detail.branchName, "feature/SIM-142-qos");
    assert.equal(detail.masterPlanKey, "SIM-DDS");
    assert.equal(detail.buildReason, "Code updated by Morgan for SIM-142");
    assert.deepEqual(detail.linkedJiraKeys, ["SIM-142"]);
    assert.equal(detail.stages[0]?.jobs[0]?.failedTests[0]?.errorMessage, "Expected RELIABLE");
  });

  it("communicates with Bamboo 8/9 REST /rest/api/latest endpoints over HTTP", async () => {
    const server = http.createServer((req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/rest/api/latest/currentUser.json") {
        res.end(JSON.stringify({ name: "morgan", fullName: "Morgan" }));
        return;
      }
      if (req.url?.startsWith("/rest/api/latest/result.json")) {
        res.end(
          JSON.stringify({
            results: {
              result: [
                {
                  key: "SIM-DDS0-42",
                  buildNumber: 42,
                  buildState: "Successful",
                  lifeCycleState: "Finished",
                  plan: {
                    key: "SIM-DDS0",
                    shortName: "feature/SIM-142-fix-dds-qos",
                    master: { key: "SIM-DDS", shortName: "DDS Bridge" },
                  },
                },
              ],
            },
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url === "/rest/api/latest/queue/SIM-DDS0.json") {
        res.end(
          JSON.stringify({
            planKey: "SIM-DDS0",
            buildNumber: 43,
            buildResultKey: "SIM-DDS0-43",
          }),
        );
        return;
      }
      if (req.method === "DELETE" && req.url === "/rest/api/latest/queue/SIM-DDS0-43.json") {
        res.statusCode = 204;
        res.end();
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: "Not found" }));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    const provider = new BambooServerProvider({
      baseUrl: `http://127.0.0.1:${port}`,
      auth: { type: "pat", token: "bamboo-test-pat" },
    });

    try {
      const health = await provider.testConnection();
      assert.equal(health.ok, true);
      assert.equal(health.userDisplayName, "Morgan");

      const branchBuild = await provider.getLatestBuildForBranch("feature/SIM-142-fix-dds-qos");
      assert.equal(branchBuild?.resultKey, "SIM-DDS0-42");

      const queued = await provider.triggerBuild("SIM-DDS0");
      assert.equal(queued.resultKey, "SIM-DDS0-43");
      assert.equal(queued.state, "Queued");

      await provider.stopBuild("SIM-DDS0-43");
    } finally {
      provider.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("uses max-results=, sorts pinned plan builds by recency, and rethrows auth errors", async () => {
    const seenUrls: string[] = [];
    let forceAuthError = false;

    const server = http.createServer((req, res) => {
      seenUrls.push(req.url ?? "");
      res.setHeader("Content-Type", "application/json");
      if (forceAuthError) {
        res.statusCode = 401;
        res.end(JSON.stringify({ message: "Unauthorized" }));
        return;
      }
      if (req.url?.startsWith("/rest/api/latest/result/PLAN-A.json")) {
        res.end(
          JSON.stringify({
            results: {
              result: [
                {
                  key: "PLAN-A-10",
                  buildNumber: 10,
                  buildState: "Successful",
                  buildStartedTime: "2026-12-06T10:00:00Z",
                },
              ],
            },
          }),
        );
        return;
      }
      if (req.url?.startsWith("/rest/api/latest/result/PLAN-B.json")) {
        res.end(
          JSON.stringify({
            results: {
              result: [
                {
                  key: "PLAN-B-20",
                  buildNumber: 20,
                  buildState: "Failed",
                  buildStartedTime: "2026-12-06T12:00:00Z",
                },
              ],
            },
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    const provider = new BambooServerProvider({
      baseUrl: `http://127.0.0.1:${port}`,
      auth: { type: "pat", token: "bamboo-test-pat" },
    });

    try {
      const builds = await provider.listRecentBuilds(["PLAN-A", "PLAN-B"], 10);
      assert.equal(builds.length, 2);
      assert.equal(builds[0]?.resultKey, "PLAN-B-20");
      assert.equal(builds[1]?.resultKey, "PLAN-A-10");
      assert.ok(seenUrls.every((u) => u.includes("max-results=") && !u.includes("max-result=")));

      provider.invalidateCache();
      forceAuthError = true;
      await assert.rejects(
        () => provider.listRecentBuilds(["PLAN-A", "PLAN-B"], 10),
        (err: unknown) => isAuthError(err),
      );
    } finally {
      provider.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("providers/bitbucketServer & jiraServer hardening", () => {
  it("maps fork PRs to toRef.repository and includes repository on createPullRequest", async () => {
    const forkPr = mapBitbucketPr(
      {
        id: 77,
        title: "Fork contribution SIM-200",
        state: "OPEN",
        fromRef: {
          displayId: "feature/SIM-200",
          repository: { slug: "sim-fork", project: { key: "~jdoe" } },
        },
        toRef: {
          displayId: "develop",
          repository: { slug: "sim-core", project: { key: "SIM" } },
        },
      },
      "https://bitbucket.internal.example",
    );
    assert.equal(forkPr.projectKey, "SIM");
    assert.equal(forkPr.repoSlug, "sim-core");

    let receivedBody: Record<string, unknown> | undefined;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        receivedBody = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            id: 88,
            title: "Test PR",
            state: "OPEN",
            fromRef: {
              displayId: "feature/test",
              repository: { slug: "sim-core", project: { key: "SIM" } },
            },
            toRef: {
              displayId: "develop",
              repository: { slug: "sim-core", project: { key: "SIM" } },
            },
          }),
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    const bb = new BitbucketServerProvider({
      baseUrl: `http://127.0.0.1:${port}`,
      auth: { type: "pat", token: "bb-pat" },
    });

    try {
      await bb.createPullRequest({
        projectKey: "SIM",
        repoSlug: "sim-core",
        title: "Test PR",
        description: "",
        sourceBranch: "refs/heads/feature/test",
        targetBranch: "develop",
      });
      const fromRef = receivedBody?.fromRef as { id: string; repository?: { slug: string; project: { key: string } } };
      const toRef = receivedBody?.toRef as { id: string; repository?: { slug: string; project: { key: string } } };
      assert.equal(fromRef.id, "refs/heads/feature/test");
      assert.equal(toRef.id, "refs/heads/develop");
      assert.deepEqual(fromRef.repository, { slug: "sim-core", project: { key: "SIM" } });
      assert.deepEqual(toRef.repository, { slug: "sim-core", project: { key: "SIM" } });
    } finally {
      bb.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("discovers gh-epic-link field, excludes it from createFields, and sends epicKey on createIssue", async () => {
    let createdPayload: { fields?: Record<string, unknown> } | undefined;

    const server = http.createServer((req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/rest/api/2/issue/createmeta/SIM/issuetypes/2")) {
        res.end(
          JSON.stringify({
            values: [
              {
                fieldId: "customfield_10008",
                name: "Epic Link",
                required: false,
                schema: { type: "any", custom: "com.pyxis.greenhopper.jira:gh-epic-link" },
              },
              {
                fieldId: "components",
                name: "Component/s",
                required: false,
                schema: { type: "array", items: "component" },
                allowedValues: [{ name: "DDS" }, { name: "HLA" }],
              },
            ],
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url === "/rest/api/2/issue") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          createdPayload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            fields?: Record<string, unknown>;
          };
          res.end(JSON.stringify({ key: "SIM-999" }));
        });
        return;
      }
      if (req.url?.startsWith("/rest/api/2/issue/SIM-999")) {
        res.end(
          JSON.stringify({
            key: "SIM-999",
            fields: {
              summary: "Story with epic",
              status: { name: "To Do", statusCategory: { key: "new" } },
              issuetype: { name: "Story" },
            },
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    const jira = new JiraServerProvider({
      baseUrl: `http://127.0.0.1:${port}`,
      auth: { type: "pat", token: "jira-pat" },
    });

    try {
      const fields = await jira.getCreateFields("SIM", "2");
      assert.equal(fields.some((f) => f.key === "customfield_10008"), false);
      const comp = fields.find((f) => f.key === "components");
      assert.equal(comp?.inputType, "multiselect");
      assert.equal(comp?.schemaItems, "component");

      const created = await jira.createIssue({
        projectKey: "SIM",
        issueTypeName: "Story",
        summary: "Story with epic",
        description: "Body",
        epicKey: "SIM-100",
      });
      assert.equal(created.key, "SIM-999");
      assert.equal(createdPayload?.fields?.customfield_10008, "SIM-100");
    } finally {
      jira.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
