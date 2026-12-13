# ShipCheck

**Is it ready to ship?** ShipCheck answers that for a Jira issue or a whole release, and shows the evidence.

## What you get

- **Issue panel:** a verdict (READY, NOT DONE YET, AT RISK, BLOCKED) with the reasons and the next step.
- **Release readiness page:** GO / NO-GO for a version, what to unblock first, dependencies that sit
  outside the release, and circular blockers.
- **Rovo agent and MCP tools:** the same checks in chat, from Rovo or an external MCP client.

## What it checks

| Check | Level |
| --- | --- |
| Open "is blocked by" link | Blocker |
| Unfinished subtasks | Blocker |
| `blocked` or `impediment` label | Blocker |
| Question in comments with no reply from anyone else | Warning |
| Story or task without acceptance criteria | Warning |
| No assignee, past due date, in progress with no update for 7 days | Warning |

The rules are plain code in `src/core/readiness.js`: the same input always gives the same answer.
The question and acceptance-criteria checks are text heuristics (English, plus a Turkish phrase for criteria).

## Permissions and data

Everything runs on Forge with the viewing user's own permissions. Nothing leaves Atlassian and nothing is stored.
The checks only read. The write scopes are used by one optional button, "Add a sample release", which creates
six demo issues so the app can be tried in an empty project.

## Develop

```
npm ci
npm test
```

Pushing to `main` deploys through GitHub Actions once these are set in the repository:
secrets `FORGE_EMAIL`, `FORGE_API_TOKEN`; variables `FORGE_SITE`, `FORGE_SPACE_ID`.
