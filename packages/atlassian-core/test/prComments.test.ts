import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { flattenCommentThread, MockBitbucketProvider } from "../dist/index.js";

describe("bitbucket/PR comment threads", () => {
  it("flattens nested replies into the root's thread with the root's anchor", () => {
    const flat = flattenCommentThread(
      {
        id: 1,
        text: "root",
        createdDate: 1,
        comments: [{ id: 2, text: "reply", createdDate: 2, comments: [{ id: 3, text: "nested", createdDate: 3 }] }],
      },
      { path: "src/a.cpp", line: 10, fileType: "TO" },
    );
    assert.deepEqual(
      flat.map((c) => [c.id, c.parentId, c.filePath, c.line, c.fileType]),
      [
        [1, undefined, "src/a.cpp", 10, "TO"],
        [2, 1, "src/a.cpp", 10, "TO"],
        [3, 1, "src/a.cpp", 10, "TO"],
      ],
    );
  });

  it("mock provider posts replies into the parent's thread", async () => {
    const bb = new MockBitbucketProvider();
    const [pr] = await bb.listMyOpenPullRequests();
    assert.ok(pr);
    await bb.addComment(pr.projectKey, pr.repoSlug, pr.id, "root", undefined, { filePath: "x.cpp", line: 4 });
    const root = (await bb.getPullRequest(pr.projectKey, pr.repoSlug, pr.id))?.comments?.at(-1);
    assert.ok(root);
    await bb.addComment(pr.projectKey, pr.repoSlug, pr.id, "reply", undefined, undefined, "NORMAL", root.id);
    const reply = (await bb.getPullRequest(pr.projectKey, pr.repoSlug, pr.id))?.comments?.at(-1);
    assert.equal(reply?.parentId, root.id);
    assert.equal(reply?.line, 4);
    assert.equal(reply?.filePath, "x.cpp");
  });
});
