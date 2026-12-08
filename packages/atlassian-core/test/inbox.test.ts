import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyTriage,
  baselineTriageState,
  deriveInbox,
  emptyTriageState,
  inboxItemSource,
  latestBuildPerBranch,
  MockBambooProvider,
  MockBitbucketProvider,
  MockJiraProvider,
  pruneTriageState,
  type BambooBuildSummary,
  type BitbucketPullRequest,
  type BitbucketReviewer,
  type JiraIssue,
} from "../dist/index.js";

function pr(id: number, over: Partial<BitbucketPullRequest> = {}): BitbucketPullRequest {
  return {
    id,
    title: `PR ${id}`,
    description: "",
    state: "OPEN",
    projectKey: "SIM",
    repoSlug: "dds-core",
    sourceBranch: `feature/SIM-${id}-thing`,
    targetBranch: "main",
    author: "morgan",
    authorDisplayName: "Morgan",
    reviewers: [],
    updatedDate: 1_000 + id,
    browseUrl: "",
    commentCount: 0,
    linkedJiraKeys: [`SIM-${id}`],
    ...over,
  };
}

function rv(username: string, status: BitbucketReviewer["status"]): BitbucketReviewer {
  return { username, displayName: username, status };
}

function build(branchName: string, state: BambooBuildSummary["state"], n: number, at: string): BambooBuildSummary {
  return {
    resultKey: `SIM-DDS${n}-${n}`,
    planKey: `SIM-DDS${branchName.length}`,
    masterPlanKey: "SIM-DDS",
    planName: "DDS Core",
    projectName: "Sim",
    branchName,
    buildNumber: n,
    state,
    lifeCycleState: "Finished",
    buildReason: "",
    durationMs: 1,
    completedAt: at,
    successfulTestCount: 0,
    failedTestCount: state === "Failed" ? 2 : 0,
    skippedTestCount: 0,
    linkedJiraKeys: [],
  };
}

function issue(key: string, cat: JiraIssue["statusCategory"]): JiraIssue {
  return {
    key,
    summary: `Issue ${key}`,
    description: "",
    status: cat === "inprogress" ? "In Progress" : cat === "done" ? "Done" : "To Do",
    statusCategory: cat,
    priority: "High",
    issueType: "Task",
    labels: [],
    updated: "2026-12-01T10:00:00.000+0000",
    browseUrl: "",
  };
}

describe("inbox/deriveInbox", () => {
  it("puts review requests where I'm still UNAPPROVED in 'review', skipping ones I already reviewed", () => {
    const items = deriveInbox({
      me: "morgan",
      toReview: [
        pr(1, { author: "casey", reviewers: [rv("morgan", "UNAPPROVED")] }),
        pr(2, { author: "casey", reviewers: [rv("morgan", "APPROVED")] }),
        pr(3, { author: "casey", reviewers: [rv("MORGAN", "NEEDS_WORK")] }),
      ],
    });
    assert.deepEqual(items.map((i) => [i.id, i.group]), [["pr:SIM/dds-core#1", "review"]]);
  });

  it("classifies my PRs: needs-work > failed build > no reviewers > approved > waiting", () => {
    const items = deriveInbox({
      me: "morgan",
      myPrs: [
        pr(10, { reviewers: [rv("a", "NEEDS_WORK"), rv("b", "APPROVED")] }),
        pr(11, { reviewers: [rv("a", "APPROVED")] }),
        pr(12, { reviewers: [] }),
        pr(13, { reviewers: [rv("a", "APPROVED"), rv("b", "APPROVED")] }),
        pr(14, { reviewers: [rv("a", "APPROVED"), rv("b", "UNAPPROVED")] }),
      ],
      builds: [build("feature/SIM-11-thing", "Failed", 5, "2026-12-01T10:00:00Z")],
    });
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    assert.equal(byId["pr:SIM/dds-core#10"]?.group, "returned");
    assert.equal(byId["pr:SIM/dds-core#11"]?.group, "blocked");
    assert.match(byId["pr:SIM/dds-core#11"]?.reason ?? "", /Build #5 failed \(2 failed tests\)/);
    assert.equal(byId["pr:SIM/dds-core#12"]?.group, "blocked");
    assert.match(byId["pr:SIM/dds-core#12"]?.reason ?? "", /No reviewers/);
    assert.equal(byId["pr:SIM/dds-core#13"]?.group, "ready");
    assert.equal(byId["pr:SIM/dds-core#14"]?.group, "waiting");
    // Sorted by group urgency.
    assert.deepEqual(
      items.map((i) => i.group),
      ["returned", "blocked", "blocked", "ready", "waiting"],
    );
  });

  it("ignores an old failure once a newer build on the same branch succeeded", () => {
    const latest = latestBuildPerBranch([
      build("feature/SIM-11-thing", "Failed", 5, "2026-12-01T10:00:00Z"),
      build("feature/SIM-11-thing", "Successful", 6, "2026-12-01T11:00:00Z"),
    ]);
    assert.equal(latest.get("feature/sim-11-thing")?.state, "Successful");
    const items = deriveInbox({
      myPrs: [pr(11, { reviewers: [rv("a", "UNAPPROVED")] })],
      builds: [
        build("feature/SIM-11-thing", "Failed", 5, "2026-12-01T10:00:00Z"),
        build("feature/SIM-11-thing", "Successful", 6, "2026-12-01T11:00:00Z"),
      ],
    });
    assert.equal(items[0]?.group, "waiting");
  });

  it("matches PR builds by Jira key when branch names differ", () => {
    const items = deriveInbox({
      myPrs: [pr(42, { sourceBranch: "bugfix/SIM-42-x", reviewers: [rv("a", "UNAPPROVED")] })],
      builds: [build("feature/SIM-42-y", "Failed", 9, "2026-12-01T10:00:00Z")],
    });
    assert.equal(items[0]?.group, "blocked");
  });

  it("surfaces failed builds for my in-flight issues without a PR, and active issues not covered by a PR", () => {
    const items = deriveInbox({
      myPrs: [pr(7, { reviewers: [rv("a", "UNAPPROVED")] })],
      myIssues: [issue("SIM-7", "inprogress"), issue("SIM-8", "inprogress"), issue("SIM-9", "todo"), issue("SIM-5", "done")],
      builds: [
        build("feature/SIM-8-wip", "Failed", 3, "2026-12-01T10:00:00Z"),
        build("feature/SIM-99-other", "Failed", 4, "2026-12-01T10:00:00Z"),
      ],
    });
    const ids = items.map((i) => `${i.group}:${i.id}`);
    assert.ok(ids.includes("blocked:build:SIM-DDS17"), ids.join());
    assert.ok(ids.includes("active:issue:SIM-8"));
    assert.ok(!ids.some((i) => i.includes("SIM-7") && i.startsWith("active")), "SIM-7 is covered by PR #7");
    assert.ok(!ids.some((i) => i.includes("SIM-9") || i.includes("SIM-5") || i.includes("SIM-99")));
  });

  it("derives a sensible inbox from the demo-mode mocks", async () => {
    const [toReview, myPrs, myIssues, builds] = await Promise.all([
      new MockBitbucketProvider().listPullRequestsToReview(),
      new MockBitbucketProvider().listMyOpenPullRequests(),
      new MockJiraProvider().listMyIssues("assignee = currentUser() AND resolution = Unresolved"),
      new MockBambooProvider().listRecentBuilds(undefined, 50),
    ]);
    const items = deriveInbox({ me: "morgan", toReview, myPrs, myIssues, builds });
    assert.ok(items.some((i) => i.group === "review"));
    assert.ok(items.length >= 3);
    assert.equal(new Set(items.map((i) => i.id)).size, items.length, "ids are unique");
  });
});

describe("inbox/triage", () => {
  const items = deriveInbox({
    me: "morgan",
    toReview: [pr(1, { author: "casey", reviewers: [rv("morgan", "UNAPPROVED")] })],
    myPrs: [pr(2, { reviewers: [rv("a", "APPROVED")] })],
  });

  it("flags unread until seen, and hides done items until their version changes", () => {
    const state = emptyTriageState();
    let res = applyTriage(items, state, 0);
    assert.equal(res.visible.filter((v) => v.unread).length, 2);

    state.seen[items[0]!.id] = items[0]!.version;
    state.done[items[1]!.id] = items[1]!.version;
    res = applyTriage(items, state, 0);
    assert.deepEqual(res.visible.map((v) => [v.item.id, v.unread]), [[items[0]!.id, false]]);
    assert.equal(res.hiddenCount, 1);

    const changed = items.map((i) => ({ ...i, version: `${i.version}!` }));
    res = applyTriage(changed, state, 0);
    assert.equal(res.visible.length, 2, "done item resurfaces on new activity");
    assert.ok(res.visible.every((v) => v.unread));
  });

  it("hides snoozed items until expiry or new activity, and prunes stale state", () => {
    const state = emptyTriageState();
    state.snoozed[items[0]!.id] = { until: 100, version: items[0]!.version };
    assert.equal(applyTriage(items, state, 50).hiddenCount, 1);
    assert.equal(applyTriage(items, state, 150).hiddenCount, 0);
    assert.equal(
      applyTriage(items.map((i) => ({ ...i, version: "v2" })), state, 50).hiddenCount,
      0,
    );

    state.seen["pr:GONE/x#1"] = "v";
    const pruned = pruneTriageState(state, items, 150);
    assert.equal(pruned.seen["pr:GONE/x#1"], undefined);
    assert.equal(pruned.snoozed[items[0]!.id], undefined, "expired snooze dropped");
  });
});

function inPlan(b: BambooBuildSummary, plan: string): BambooBuildSummary {
  return { ...b, masterPlanKey: plan, planKey: `${plan}1` };
}

describe("inbox/build matching (finding 2)", () => {
  const at = "2026-12-01T10:00:00Z";

  it("ignores the Jira-key fallback when several branches share the key", () => {
    const items = deriveInbox({
      myPrs: [pr(142, { sourceBranch: "feature/SIM-142-csharp", reviewers: [rv("a", "UNAPPROVED")] })],
      builds: [
        inPlan(build("feature/SIM-142-qos", "Failed", 1, at), "CPP"),
        inPlan(build("feature/SIM-142-other", "Successful", 2, at), "CS"),
      ],
    });
    assert.equal(items[0]?.group, "waiting", "ambiguous key match must not block the PR");
  });

  it("only treats an exact branch match across plans as failed when every plan failed", () => {
    const branch = "feature/SIM-142-qos";
    const mixed = deriveInbox({
      myPrs: [pr(142, { sourceBranch: branch, reviewers: [rv("a", "UNAPPROVED")] })],
      builds: [inPlan(build(branch, "Failed", 1, at), "CPP"), inPlan(build(branch, "Successful", 2, at), "CS")],
    });
    assert.equal(mixed[0]?.group, "waiting");

    const allFailed = deriveInbox({
      myPrs: [pr(142, { sourceBranch: branch, reviewers: [rv("a", "UNAPPROVED")] })],
      builds: [inPlan(build(branch, "Failed", 1, at), "CPP"), inPlan(build(branch, "Failed", 2, at), "CS")],
    });
    assert.equal(allFailed[0]?.group, "blocked");
  });

  it("keeps a PR's version stable when its (passing) build drops out of the recent-builds window", () => {
    const p = pr(11, { reviewers: [rv("a", "UNAPPROVED")] });
    const withBuild = deriveInbox({ myPrs: [p], builds: [build("feature/SIM-11-thing", "Successful", 6, at)] });
    const without = deriveInbox({ myPrs: [p], builds: [] });
    assert.equal(withBuild[0]?.version, without[0]?.version);
  });

  it("adds the blocking build to the version so a new failure resurfaces the PR", () => {
    const p = pr(11, { reviewers: [rv("a", "UNAPPROVED")] });
    const v1 = deriveInbox({ myPrs: [p], builds: [build("feature/SIM-11-thing", "Failed", 6, at)] })[0]?.version;
    const v2 = deriveInbox({ myPrs: [p], builds: [build("feature/SIM-11-thing", "Failed", 7, "2026-12-01T11:00:00Z")] })[0]?.version;
    assert.match(v1 ?? "", /build:/);
    assert.notEqual(v1, v2);
  });
});

describe("inbox/per-source triage (finding 1)", () => {
  const items = deriveInbox({
    me: "morgan",
    toReview: [pr(1, { author: "casey", reviewers: [rv("morgan", "UNAPPROVED")] })],
    myIssues: [issue("SIM-8", "inprogress")],
  });

  it("maps item ids to their source", () => {
    assert.equal(inboxItemSource("pr:SIM/x#1"), "bitbucket");
    assert.equal(inboxItemSource("issue:SIM-1"), "jira");
    assert.equal(inboxItemSource("build:SIM-DDS1"), "bamboo");
  });

  it("baselines only sources that succeeded, and baselines a late source on its first success", () => {
    let state = baselineTriageState(emptyTriageState(), items, new Set(["bitbucket", "jira"]));
    assert.equal(state.baselined, false, "Bamboo has not loaded yet");
    assert.ok(applyTriage(items, state, 0).visible.every((v) => !v.unread));

    const buildItem = { ...items[0]!, id: "build:SIM-DDS1", version: "r1" };
    const later = [...items, buildItem];
    state = baselineTriageState(state, later, new Set(["bamboo"]));
    assert.equal(state.baselined, true);
    assert.equal(state.seen["build:SIM-DDS1"], "r1", "first Bamboo load is baselined");

    // Already-baselined sources are not re-baselined: new activity stays unread.
    // oxlint-disable-next-line no-map-spread -- tiny test fixture; clarity over allocation
    const changed = later.map((i) => ({ ...i, version: `${i.version}!` }));
    const after = baselineTriageState(state, changed, new Set(["bitbucket", "jira", "bamboo"]));
    assert.ok(applyTriage(changed, after, 0).visible.every((v) => v.unread));
  });

  it("treats legacy state with baselined=true as fully baselined", () => {
    const legacy = { ...emptyTriageState(), baselined: true };
    assert.equal(baselineTriageState(legacy, items, new Set(["jira"])), legacy);
  });

  it("prunes only ids whose source succeeded this poll", () => {
    const state = emptyTriageState();
    state.seen["build:GONE"] = "v";
    state.seen["pr:GONE/x#1"] = "v";
    state.done["issue:GONE-1"] = "v";
    const pruned = pruneTriageState(state, items, 0, new Set(["bitbucket"]));
    assert.equal(pruned.seen["pr:GONE/x#1"], undefined, "Bitbucket succeeded: stale PR state pruned");
    assert.equal(pruned.seen["build:GONE"], "v", "Bamboo failed: its state is kept");
    assert.equal(pruned.done["issue:GONE-1"], "v", "Jira failed: its state is kept");
  });
});

describe("inbox/mock reviewer list (finding 5)", () => {
  it("only lists PRs where I'm still UNAPPROVED, matching participantStatus=UNAPPROVED", async () => {
    const prs = await new MockBitbucketProvider().listPullRequestsToReview();
    assert.ok(prs.length > 0);
    for (const p of prs) {
      assert.equal(p.reviewers.find((r) => r.username === "morgan")?.status, "UNAPPROVED");
    }
  });
});
