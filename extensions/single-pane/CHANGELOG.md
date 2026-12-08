# Changelog

## 0.2.0

### The Workbench is now the whole extension

- **One tab for everything.** The Engineering Workbench now has **Inbox**, **Issues**, **Pull Requests**, **Builds** and **Board** tabs, and opens issue, PR, build and Create Issue details **beside the list** instead of in a second editor tab.
- **Current-branch strip** above the tabs: repo, branch, Jira issue, PR and latest build, all clickable.
- **Slimmer sidebar:** only the Needs Attention inbox. The Current Branch Context, Jira, Bitbucket and Bamboo sidebar views are gone; their content lives in the Workbench.
- The Engineering Workbench Status Bar item and `Workbench: Switch Jira Filter` / `Group Workbench Issues` now open the Workbench.

### New

- **Needs Attention inbox:** one list across Jira, Bitbucket and Bamboo, grouped by what you need to do, with unread tracking, Mark Done, Snooze, an Activity Bar badge and `Workbench: What's Next?`.
- **Offline (Cached):** when a server is unreachable, lists keep their last good data with a clear label and Retry.
- **Jira grouping:** flat, by status or by epic, with sub-tasks nested under their parent.
- **Inline Bitbucket PR comments** in diff editors, including replies to existing threads and tasks.
- **Open the local file** from a PR diff when the repo is open.
- **PR descriptions** pre-filled from the repo's template and your commits; reviewers remembered per repo.
- **`Workbench: Doctor`** diagnostics with a copyable report.

### Fixed

- Restricted Mode: Git commands no longer run in untrusted workspaces, and connection settings can't be redirected by a workspace's settings.
- Inbox: an unreachable server no longer stalls polling or triage for the others; PRs are no longer wrongly marked *Blocked* by another repo's build; actions no longer fetch everything twice.
- Inbox: PRs you've already approved or marked *Needs work* no longer appear in *Needs Your Review* (or in *Awaiting my review*).
