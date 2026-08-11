# Jira My Issues

A Raycast extension that does one thing: find one of your open Jira issues and
put `ABC-123 Fix login redirect loop` on the clipboard, ready to paste into an
AI agent.

That is the whole workflow it serves:

1. Find my issue.
2. Copy the issue key and title.
3. Go to the agent and start the task.

## Why not the official extension

[`raycast/jira`](https://www.raycast.com/raycast/jira) exists, is maintained by
Raycast, and does far more than this: sprint-aware sections, issue creation,
status transitions, filters. If you want a Jira client, install that one.

This extension is deliberately smaller. It has one command, one primary action,
and no features that do not serve the copy-into-an-agent loop.

## Setup

Run the guided setup script and skip to [Usage](#usage):

```bash
./scripts/setup.sh
```

It walks you through creating the API token and pasting everything into
Raycast. It writes nothing to disk - the token goes to your clipboard only,
then straight into Raycast's Keychain-backed preferences.

To do it by hand instead:

1. Create an API token at
   [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens).
2. Open the extension preferences in Raycast and fill in:
   - **Jira Site URL** - `https://your-team.atlassian.net`. A pasted deep link
     works too; it is reduced to its origin.
   - **Account Email** - the Atlassian account that owns the token.
   - **API Token** - stored by Raycast in the macOS Keychain, because the
     preference is declared as a password field. It is never written to disk by
     this extension.
   - **JQL** - optional, see below.

This targets **Jira Cloud**. Jira Server and Data Center use a different API
version and a Bearer token, so they are not supported.

## Usage

Run **My Issues**. The list loads once, then the search bar filters what was
fetched, so typing never waits on the network.

| Action                     | Shortcut |
| -------------------------- | -------- |
| Copy key and summary       | `↵`      |
| Open issue in browser      | `⌘ ↵`    |
| Copy issue URL             | `⌘ ⇧ C`  |

Rows show the summary as the title and the key as the subtitle, with the status
and the last-updated time on the right.

A dropdown next to the search bar switches how issues are grouped, and
remembers your choice between runs:

- **Status** (default) - grouped by status category, In Progress first.
- **Sprint** - grouped and ordered the way Jira's own backlog view is: your
  active sprint(s) first, then future sprints in start-date order, then
  unscheduled work under Backlog. Within a sprint, order matches its board
  rank rather than your JQL's own sort - see below.

## Configuring the query

The **JQL** preference controls what the list contains. The default is:

```
assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC
```

Change it to narrow by project, widen to reported or watched issues, or sort
differently. Leaving it blank restores the default.

The command fetches a single page of up to 100 issues. If your query matches
more than that, narrow it - past 100 open issues, typing in the search bar beats
scrolling anyway.

Sprint grouping only works on a Scrum board - it needs Jira's Sprint field,
which the extension resolves once per site and caches. If your JQL's own
`ORDER BY` matters to you, note that Sprint grouping overrides it with
`ORDER BY Rank ASC` for the fetch, so the list matches board position; Status
grouping always uses your JQL's order untouched.

## Development

```bash
npm install
npm run dev     # loads the extension into Raycast
npm test        # vitest over the pure modules
npm run lint    # ray lint
```

`src/lib/jira.ts` holds every pure function - URL building, request shaping,
response mapping, clipboard formatting, status grouping, error messages - and is
where the tests live. It never imports `@raycast/api`, so the suite runs in plain
Node. `src/jira-client.ts` is the only module that touches the network, and
`src/my-issues.tsx` is the only one that renders.

One API note worth keeping: `GET /rest/api/3/search` has been removed from Jira
Cloud and answers `410 Gone`. This uses `POST /rest/api/3/search/jql`, which
requires an explicit `fields` array and paginates by cursor rather than
`startAt`.
