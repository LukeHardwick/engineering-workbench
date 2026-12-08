# Engineering Workbench

One VS Code tab for self-hosted **Jira, Bitbucket and Bamboo** (Server / Data Center).

Open it from the **Engineering Workbench** icon in the Activity Bar, the Workbench item in the Status Bar, or **`Workbench: Open Engineering Workbench`**.

## The Workbench

The Workbench has five tabs. Selecting anything opens its details **beside the list**, so you never lose your place.

| Tab | What's in it |
| :--- | :--- |
| **Inbox** | "What do I do next?" across all three servers, grouped by action: *Needs Your Review*, *Returned to You*, *Blocked*, *Ready to Merge*, *My Active Issues*, *Waiting on Others*. Mark items done or snooze them; they come back when something changes. Keyboard: `j`/`k` move, `Enter` opens, `e` done, `s` snooze, `/` filter. |
| **Issues** | Jira issues for a filter preset (*Assigned to Me*, *All Open*, *Reported by Me*, *Recently Updated*, or your custom JQL), flat or grouped by status or epic, with sub-tasks nested under their parent. |
| **Pull Requests** | PRs awaiting your review and your own open PRs, across every repo, with review status at a glance. |
| **Builds** | Your current branch's latest Bamboo build, plus recent builds (or your pinned plans). |
| **Board** | The team's Jira Scrum / Kanban board with swimlanes (per person, per epic, flat) and drag-and-drop transitions. |

The strip above the tabs shows **where you are**: the active editor's repo and branch, its Jira issue, its PR (or a *Create PR…* link) and its latest build.

### Details

- **Issue:** change status (with required-field prompts), comment, create a Git branch from the issue.
- **Pull request:** approve, needs work or unapprove; comment or add a task; open file diffs in VS Code's diff editor without checking the repo out; jump to the local file when the repo is open.
- **Build:** stages and jobs, failed tests with stack traces, filterable job logs, re-run or stop.
- **Create issue:** fields come from your Jira project's own configuration.

## Around the editor

- **Sidebar:** the Needs Attention inbox only, with an unread badge. Everything else is in the Workbench.
- **Status Bar:** Workbench (opens the Workbench) and your branch's build status, with a notification when a build you're watching finishes.
- **Inline PR comments:** in a PR diff, read and reply to Bitbucket comment threads, or start new comments and tasks on the new version of the file.
- **Jira hover:** hover over a key like `PROJ-142` in Java, C#, C++ or Markdown for a preview.
- **Create a PR from your branch:** the description is pre-filled from the repo's PR template and your branch's commits, and reviewers are remembered per repo.

## Offline and VPN drops

If a server can't be reached, each Workbench list keeps showing its last good data, clearly labelled **Offline (Cached)** with the time it was fetched and a **Retry** button.

## Setup

1. Run **`Workbench: Configure Connection`** to enter your Jira, Bitbucket and Bamboo URLs and tokens. Tokens are stored in VS Code's secret storage.
2. Run **`Workbench: Doctor`** (also a button in the Workbench header) to check server connectivity, TLS / corporate CA, Git remotes and installed extensions. **Copy Report** puts the results on your clipboard for a support thread.

Until you configure a connection, the extension runs in **Demo Mode** with sample data.

In an untrusted (Restricted Mode) workspace, Git features such as branch context, branch creation and PR creation are turned off until you trust the workspace.
