import {
  Action,
  ActionPanel,
  Clipboard,
  Icon,
  List,
  getPreferenceValues,
  openExtensionPreferences,
  showHUD,
  Keyboard,
} from "@raycast/api";
import { showFailureToast, useCachedPromise, useCachedState } from "@raycast/utils";
import { fetchIssues } from "./jira-client";
import {
  DEFAULT_JQL,
  buildBrowseUrl,
  formatIssueForClipboard,
  groupIssuesBySprint,
  groupIssuesByStatusCategory,
  type GroupBy,
  type Issue,
  type JiraPreferences,
} from "./lib/jira";

export default function MyIssues() {
  const { siteUrl, email, apiToken, jql: configuredJql } = getPreferenceValues<JiraPreferences>();
  const jql = configuredJql?.trim() ? configuredJql.trim() : DEFAULT_JQL;

  // Remembered across runs, like Jira's own view switcher - flip it once and
  // it stays flipped.
  const [groupBy, setGroupBy] = useCachedState<GroupBy>("groupBy", "status");

  // Credentials are captured by the closure rather than passed as arguments,
  // which keeps the API token out of the cache key useCachedPromise persists.
  const { data, isLoading, error } = useCachedPromise(
    (query: string, grouping: GroupBy) => fetchIssues({ siteUrl, email, apiToken }, query, grouping),
    [jql, groupBy],
    {
      keepPreviousData: true,
      onError: async (failure) => {
        await showFailureToast(failure, { title: "Could not load Jira issues" });
      },
    },
  );

  const issues = data ?? [];
  const sections = groupBy === "sprint" ? groupIssuesBySprint(issues) : groupIssuesByStatusCategory(issues);

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="Filter your issues"
      searchBarAccessory={
        <List.Dropdown tooltip="Group By" value={groupBy} onChange={(value) => setGroupBy(value as GroupBy)}>
          <List.Dropdown.Item title="Status" value="status" />
          <List.Dropdown.Item title="Sprint" value="sprint" />
        </List.Dropdown>
      }
    >
      {error ? (
        <List.EmptyView
          icon={Icon.Warning}
          title="Could not load Jira issues"
          description={error.message}
          actions={<PreferencesActions />}
        />
      ) : (
        <List.EmptyView
          icon={Icon.MagnifyingGlass}
          title="No Issues"
          description={`Nothing matched this query.\n\n${jql}`}
          actions={<PreferencesActions />}
        />
      )}
      {sections.map((section) => (
        <List.Section key={section.key} title={section.title} subtitle={String(section.issues.length)}>
          {section.issues.map((issue) => (
            <IssueItem key={issue.key} issue={issue} siteUrl={siteUrl} />
          ))}
        </List.Section>
      ))}
    </List>
  );
}

/** Both empty states are usually fixed in the same place: the preferences. */
function PreferencesActions() {
  return (
    <ActionPanel>
      <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
    </ActionPanel>
  );
}

function IssueItem({ issue, siteUrl }: { issue: Issue; siteUrl: string }) {
  const browseUrl = buildBrowseUrl(siteUrl, issue.key);

  return (
    <List.Item
      // The summary is the title because the summary is what you remember.
      title={issue.summary === "" ? issue.key : issue.summary}
      subtitle={issue.key}
      keywords={[issue.key]}
      accessories={[
        { tag: issue.statusName },
        ...(issue.updatedAt
          ? [{ date: issue.updatedAt, tooltip: `Updated ${issue.updatedAt.toLocaleString()}` }]
          : []),
      ]}
      actions={
        <ActionPanel>
          <Action title="Copy Key and Summary" icon={Icon.Clipboard} onAction={() => copyForAgent(issue)} />
          <Action.OpenInBrowser url={browseUrl} shortcut={{ modifiers: ["cmd"], key: "return" }} />
          <Action.CopyToClipboard
            title="Copy Issue URL"
            content={browseUrl}
            shortcut={Keyboard.Shortcut.Common.Copy}
          />
        </ActionPanel>
      }
    />
  );
}

/** The reason this extension exists: `ABC-123 Fix login redirect loop`. */
async function copyForAgent(issue: Issue) {
  await Clipboard.copy(formatIssueForClipboard(issue));
  // showHUD closes the main window itself, so the paste target is already
  // focused by the time the confirmation appears.
  await showHUD(`Copied ${issue.key}`);
}
