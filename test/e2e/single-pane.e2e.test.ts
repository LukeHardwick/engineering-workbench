import assert from "node:assert/strict";
import * as path from "node:path";
import test from "node:test";
import type {
  ExtensionToWebviewMessage,
  InboxPayload,
  WebviewToExtensionMessage,
} from "../../extensions/single-pane/src/shared/protocol.js";
import { launchHeadlessBrowser, mountWebview, ROOT_DIR } from "./harness.js";

test("single-pane webview renders Jira Board, Issue Detail, and Bamboo Build Detail with zero errors", async () => {
  const atlassianCore = await import("@team-ext/atlassian-core");
  const jira = new atlassianCore.MockJiraProvider();
  const bitbucket = new atlassianCore.MockBitbucketProvider();
  const bamboo = new atlassianCore.MockBambooProvider();

  const [boards, issues, prs, builds] = await Promise.all([
    jira.listBoards(),
    jira.listMyIssues(""),
    bitbucket.listPullRequestsToReview(),
    bamboo.listRecentBuilds(),
  ]);
  const firstBoard = boards[0];
  const firstIssue = issues[0];
  const firstPr = prs[0];
  const firstBuild = builds[0];
  assert.ok(firstBoard && firstIssue && firstPr && firstBuild);

  const [boardData, issue, transitions, pr, build] = await Promise.all([
    jira.getBoardData(firstBoard.id),
    jira.getIssue(firstIssue.key),
    jira.getTransitions(),
    bitbucket.getPullRequest(firstPr.projectKey, firstPr.repoSlug, firstPr.id),
    bamboo.getBuildDetail(firstBuild.resultKey),
  ]);
  assert.ok(issue && pr && build);

  const postedComments: Array<{ text: string; severity?: string }> = [];

  const browser = await launchHeadlessBrowser();
  try {
    const view = await mountWebview<WebviewToExtensionMessage, ExtensionToWebviewMessage>(browser, {
      jsPath: path.join(ROOT_DIR, "extensions/single-pane/dist/webview.js"),
      cssPath: path.join(ROOT_DIR, "extensions/single-pane/dist/webview.css"),
      onMessage: async (msg, post) => {
        if (msg.type === "ready") {
          await post({
            type: "showBoard",
            mode: "demo",
            boards,
            boardData,
            currentUsername: "morgan",
          });
        } else if (msg.type === "addPrComment") {
          postedComments.push({ text: msg.text, severity: msg.severity });
        } else if (msg.type === "loadBuildJobLog") {
          await post({
            type: "buildJobLogFailed",
            jobResultKey: msg.jobResultKey,
            error: "Simulated log fetch timeout",
          });
        }
      },
    });

    try {
      const { page } = view;

      // 1. Jira Board renders columns & cards
      await page.waitForSelector(`text=${firstIssue.key}`, { timeout: 5000 });
      await view.screenshot("single-pane-board");

      // 2. Issue Detail view renders cleanly
      await view.postToWebview({
        type: "showIssue",
        mode: "demo",
        issue,
        transitions,
        canReturnToBoard: true,
      });
      await page.waitForSelector(`text=${issue.key}`);

      // 3. PR Detail view renders cleanly with Comment vs Task distinction
      await view.postToWebview({
        type: "showPr",
        mode: "demo",
        pr,
        currentUsername: "morgan",
        hasLocalRepo: true,
      });
      await page.waitForSelector(`text=${pr.title}`);
      await page.waitForSelector("text=Open Local");
      await page.waitForSelector("text=Task (OPEN)");
      await page.waitForSelector("text=Comment");
      await view.screenshot("single-pane-pr");

      // Submit a Blocker Task and a Normal Comment and verify emitted severity
      const textarea = page.locator(".comment-form textarea");
      await textarea.fill("Please add unit test for null handle");
      await page.getByRole("button", { name: "Post as Task" }).click();
      await textarea.fill("LGTM once logging is added");
      await page.getByRole("button", { name: "Post Comment" }).click();

      await page.waitForTimeout(100);
      assert.deepEqual(postedComments, [
        { text: "Please add unit test for null handle", severity: "BLOCKER" },
        { text: "LGTM once logging is added", severity: "NORMAL" },
      ]);

      // 4. Bamboo Build Detail renders cleanly
      await view.postToWebview({
        type: "showBuild",
        mode: "demo",
        build,
      });
      await page.waitForSelector(`text=${build.resultKey}`);
      await view.screenshot("single-pane-build");

      view.assertNoErrors();
    } finally {
      await view.close();
    }
  } finally {
    await browser.close();
  }
});

test("single-pane Workbench renders the Needs Attention inbox table with keyboard triage", async () => {
  const core = await import("@team-ext/atlassian-core");
  const bitbucket = new core.MockBitbucketProvider();
  const [toReview, myPrs, myIssues, builds] = await Promise.all([
    bitbucket.listPullRequestsToReview(),
    bitbucket.listMyOpenPullRequests(),
    new core.MockJiraProvider().listMyIssues("assignee = currentUser() AND resolution = Unresolved"),
    new core.MockBambooProvider().listRecentBuilds(undefined, 50),
  ]);
  const items = core.deriveInbox({ me: "morgan", toReview, myPrs, myIssues, builds });
  const state = core.emptyTriageState();
  const firstItem = items[0];
  assert.ok(firstItem && items.length >= 3);
  state.seen[firstItem.id] = firstItem.version; // one read item, the rest unread
  const { visible, hiddenCount } = core.applyTriage(items, state, Date.now());

  const inbox: InboxPayload = {
    loaded: true,
    loading: false,
    lastLoadedAt: Date.now() - 90_000,
    hiddenCount,
    unreadActionable: visible.filter((v) => v.unread && core.ACTIONABLE_INBOX_GROUPS.has(v.item.group)).length,
    errors: [{ service: "Bamboo", message: "connect ETIMEDOUT 10.0.0.12:443" }],
    rows: visible.map(({ item, unread }) => ({
      id: item.id,
      kind: item.kind,
      group: item.group,
      title: item.title,
      reason: item.reason,
      unread,
      updatedAt: item.updatedAt,
      context:
        item.kind === "pr"
          ? `${item.pr.projectKey}/${item.pr.repoSlug}`
          : item.kind === "build"
            ? item.build.planName
            : item.issue.issueType,
      browseUrl: "https://example.invalid/item",
    })),
  };

  const browser = await launchHeadlessBrowser();
  try {
    const view = await mountWebview<WebviewToExtensionMessage, ExtensionToWebviewMessage>(browser, {
      jsPath: path.join(ROOT_DIR, "extensions/single-pane/dist/webview.js"),
      cssPath: path.join(ROOT_DIR, "extensions/single-pane/dist/webview.css"),
      viewport: { width: 1360, height: 640 },
      onMessage: async (msg, post) => {
        if (msg.type === "ready") {
          await post({ type: "showWorkbench", mode: "demo", inbox });
        }
      },
    });
    try {
      const { page } = view;
      await page.waitForSelector("text=Engineering Workbench");
      await page.waitForSelector("text=Needs Your Review");
      await page.waitForSelector("text=Bamboo unavailable");
      await view.screenshot("single-pane-workbench");

      // Click opens the item via the extension host.
      await page.click(`[data-row-id="${firstItem.id}"]`);
      assert.ok(view.sentMessages.some((m) => m.type === "inboxOpen" && m.id === firstItem.id));

      // Keyboard triage: j moves down, e marks done, s snoozes.
      await page.keyboard.press("j");
      await page.keyboard.press("e");
      const doneMsg = view.sentMessages.find((m) => m.type === "inboxMarkDone");
      assert.ok(doneMsg && doneMsg.type === "inboxMarkDone" && doneMsg.id !== firstItem.id);
      await page.keyboard.press("s");
      assert.ok(view.sentMessages.some((m) => m.type === "inboxSnooze"));

      // Enter on a focused button activates the button, not the selected row.
      const opensBefore = view.sentMessages.filter((m) => m.type === "inboxOpen").length;
      const refreshesBefore = view.sentMessages.filter((m) => m.type === "inboxRefresh").length;
      await page.focus("button:has-text('Refresh')");
      await page.keyboard.press("Enter");
      assert.equal(view.sentMessages.filter((m) => m.type === "inboxRefresh").length, refreshesBefore + 1);
      assert.equal(view.sentMessages.filter((m) => m.type === "inboxOpen").length, opensBefore);

      // Removing the selected row (e.g. after Mark Done) selects its neighbour, not the top row.
      const rowIds = await page.$$eval("[data-row-id]", (els) => els.map((el) => el.getAttribute("data-row-id")));
      const selectedIdx = await page.$$eval("[data-row-id]", (els) =>
        els.findIndex((el) => el.getAttribute("aria-selected") === "true"),
      );
      assert.ok(selectedIdx > 0, "a row below the first is selected");
      const removedId = rowIds[selectedIdx];
      await view.postToWebview({
        type: "inboxUpdated",
        mode: "demo",
        inbox: { ...inbox, rows: inbox.rows.filter((r) => r.id !== removedId) },
      });
      await page.waitForSelector(`[data-row-id="${rowIds[selectedIdx + 1]}"][aria-selected="true"]`);

      // Filter narrows rows; empty filter state renders.
      await page.fill("input[type=search]", "zzz-no-match");
      await page.waitForSelector("text=No items match the current filter.");

      // Live update replaces the payload in place.
      await view.postToWebview({ type: "inboxUpdated", mode: "live", inbox: { ...inbox, rows: [], errors: [] } });
      await page.waitForSelector("text=Nothing needs your attention.");
      await page.waitForSelector("text=Live");

      view.assertNoErrors();
    } finally {
      await view.close();
    }
  } finally {
    await browser.close();
  }
});

test("single-pane Workbench: Issues / PRs / Builds tabs open details beside the list", async () => {
  const core = await import("@team-ext/atlassian-core");
  const jira = new core.MockJiraProvider();
  const bitbucket = new core.MockBitbucketProvider();
  const bamboo = new core.MockBambooProvider();
  const [issues, toReview, mine, recent] = await Promise.all([
    jira.listMyIssues("assignee = currentUser() AND resolution = Unresolved"),
    bitbucket.listPullRequestsToReview(),
    bitbucket.listMyOpenPullRequests(),
    bamboo.listRecentBuilds(undefined, 30),
  ]);
  const subtask = issues.find((i) => i.parentKey && issues.some((p) => p.key === i.parentKey));
  assert.ok(subtask, "mock data has a sub-task whose parent is also listed");
  const parentIssue = await jira.getIssue(subtask.parentKey!);
  assert.ok(parentIssue);
  const anyPr = toReview[0] ?? mine[0];
  assert.ok(anyPr && recent[0]);

  const emptyInbox: InboxPayload = {
    loaded: true,
    loading: false,
    hiddenCount: 0,
    unreadActionable: 0,
    errors: [],
    rows: [],
  };
  const presets = [
    { id: "assigned", label: "Assigned to Me" },
    { id: "recent", label: "Recently Updated" },
  ];

  const browser = await launchHeadlessBrowser();
  try {
    const view = await mountWebview<WebviewToExtensionMessage, ExtensionToWebviewMessage>(browser, {
      jsPath: path.join(ROOT_DIR, "extensions/single-pane/dist/webview.js"),
      cssPath: path.join(ROOT_DIR, "extensions/single-pane/dist/webview.css"),
      viewport: { width: 1400, height: 800 },
      onMessage: async (msg, post) => {
        if (msg.type === "ready") {
          await post({ type: "showWorkbench", mode: "demo", inbox: emptyInbox });
          await post({
            type: "workbenchContext",
            context: {
              restricted: false,
              repo: "dds-core",
              extraRepos: 2,
              branchName: "feature/SIM-142-qos",
              jiraKey: "SIM-142",
              issueStatus: "In Progress",
              build: { resultKey: recent[0]!.resultKey, state: "Failed" },
              dirty: true,
            },
          });
        } else if (msg.type === "workbenchLoad" && msg.section === "issues") {
          await post({
            type: "workbenchIssues",
            state: { loading: false, data: { presetId: "assigned", presets, groupBy: "status", issues } },
          });
        } else if (msg.type === "workbenchLoad" && msg.section === "prs") {
          // Simulate a VPN drop: cached data, flagged offline.
          await post({
            type: "workbenchPrs",
            state: {
              loading: false,
              data: { toReview, mine },
              offline: { updatedAt: Date.now() - 5 * 60_000, error: "connect ETIMEDOUT" },
            },
          });
        } else if (msg.type === "workbenchLoad" && msg.section === "builds") {
          await post({
            type: "workbenchBuilds",
            state: { loading: false, error: "Bamboo returned 503" },
          });
        } else if (msg.type === "openLinkedIssue") {
          const issue = await jira.getIssue(msg.issueKey);
          if (issue) await post({ type: "showIssue", mode: "demo", issue, transitions: [], canReturnToBoard: false });
        }
      },
    });
    try {
      const { page } = view;
      await page.waitForSelector("text=Engineering Workbench");
      // Context strip.
      await page.waitForSelector("text=feature/SIM-142-qos");
      await page.waitForSelector("text=uncommitted changes");

      // Issues tab: loads lazily, groups by status, nests sub-tasks under their parent.
      await page.click("[role=tab]:has-text('Issues')");
      assert.ok(view.sentMessages.some((m) => m.type === "workbenchLoad" && m.section === "issues"));
      await page.waitForSelector(`[data-issue-key="${subtask.key}"].child`);
      await page.waitForSelector("h3.wb-group");

      // Selecting a row opens the issue in the detail pane, beside the list, and highlights the row.
      await page.click(`[data-issue-key="${parentIssue.key}"]`);
      await page.waitForSelector("aside.detail");
      await page.waitForSelector(`aside.detail >> text=${parentIssue.summary}`);
      await page.waitForSelector(`[data-issue-key="${parentIssue.key}"].selected`);

      // Changing the preset asks the host to reload.
      await page.selectOption("select[aria-label='Jira filter']", "recent");
      assert.ok(view.sentMessages.some((m) => m.type === "jiraSetPreset" && m.presetId === "recent"));

      // PRs tab: offline snapshot is labelled, with a retry.
      await page.click("[role=tab]:has-text('Pull Requests')");
      await page.waitForSelector("text=Offline (Cached)");
      await page.waitForSelector(`text=${anyPr.title}`);
      await page.click(".wb-offline button:has-text('Retry')");
      assert.ok(view.sentMessages.some((m) => m.type === "workbenchLoad" && m.section === "prs" && m.force === true));

      // Builds tab: an error with no cached data says so.
      await page.click("[role=tab]:has-text('Builds')");
      await page.waitForSelector("text=Bamboo returned 503");

      await view.screenshot("single-pane-workbench-split");

      // Closing the detail pane returns the list to full width.
      await page.click("button[aria-label='Close details']");
      await page.waitForSelector("aside.detail", { state: "detached" });

      view.assertNoErrors();
    } finally {
      await view.close();
    }
  } finally {
    await browser.close();
  }
});
