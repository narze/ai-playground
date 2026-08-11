/**
 * Pure Jira helpers. Nothing here may import `@raycast/api`, so the whole
 * module stays testable in plain Node.
 */

export type StatusCategoryKey = "indeterminate" | "new" | "done" | "undefined";

export type SprintState = "active" | "future" | "closed";

export interface Sprint {
  id: number;
  name: string;
  state: SprintState;
  startDate?: Date;
}

export interface Issue {
  key: string;
  summary: string;
  statusName: string;
  statusCategoryKey: StatusCategoryKey;
  updatedAt?: Date;
  /** The sprint to bucket this issue under, chosen by {@link pickCurrentSprint}. */
  sprint?: Sprint;
}

export type GroupBy = "status" | "sprint";

export interface Section {
  key: string;
  title: string;
  issues: Issue[];
}

export interface SearchRequestBody {
  jql: string;
  fields: string[];
  maxResults: number;
}

/**
 * The preferences the command reads. Renaming one in package.json without
 * renaming it here would silently yield `undefined` at runtime, so a test
 * asserts these names against the manifest. Keep the two in step.
 */
export const PREFERENCE_NAMES = ["siteUrl", "email", "apiToken", "jql"] as const;

export interface JiraPreferences {
  siteUrl: string;
  email: string;
  apiToken: string;
  jql?: string;
}

/** One page is the whole list for this command. See README for why. */
export const MAX_RESULTS = 100;

/** Kept identical to the `jql` preference default in package.json, which a test asserts. */
export const DEFAULT_JQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";

/** `GET /rest/api/3/search` is removed and answers 410. This is its replacement. */
const SEARCH_PATH = "/rest/api/3/search/jql";

/** The endpoint returns no fields unless they are named explicitly. */
const SEARCH_FIELDS = ["summary", "status", "updated"];

const SECTION_ORDER: ReadonlyArray<{ categoryKey: StatusCategoryKey; title: string }> = [
  { categoryKey: "indeterminate", title: "In Progress" },
  { categoryKey: "new", title: "To Do" },
  { categoryKey: "done", title: "Done" },
  { categoryKey: "undefined", title: "Other" },
];

/**
 * The Sprint field's schema type, stable across every Jira Cloud site
 * regardless of what an admin renamed the field to. Its numeric field ID
 * (e.g. `customfield_10020`) is not stable, so it must be resolved per site
 * via `findSprintFieldId`, not hardcoded.
 */
const SPRINT_FIELD_SCHEMA_CUSTOM = "com.pyxis.greenhopper.jira:gh-sprint";

const SPRINT_STATE_PRIORITY: Record<SprintState, number> = { active: 0, future: 1, closed: 2 };

export function normalizeSiteUrl(raw: string): string {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") {
    throw new Error("Jira site URL is not set.");
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    throw new Error(`Jira site URL is not valid: ${trimmed}`);
  }
}

export function buildBrowseUrl(siteUrl: string, issueKey: string): string {
  return `${normalizeSiteUrl(siteUrl)}/browse/${issueKey}`;
}

export function buildSearchUrl(siteUrl: string): string {
  return `${normalizeSiteUrl(siteUrl)}${SEARCH_PATH}`;
}

export function buildSearchRequestBody(
  jql: string,
  maxResults: number,
  extraFieldIds: string[] = [],
): SearchRequestBody {
  return { jql, fields: [...new Set([...SEARCH_FIELDS, ...extraFieldIds])], maxResults };
}

/**
 * JQL's `ORDER BY` can only appear once, as a trailing clause, so replacing
 * it is a matter of stripping to the end of the string and appending the
 * new one. Sprint grouping needs this: board/backlog position is `Rank`, not
 * whatever the JQL preference happens to sort by for status grouping.
 */
export function overrideOrderByRank(jql: string): string {
  const withoutOrderBy = jql.replace(/\s+order\s+by\s+.+$/i, "").trim();
  return withoutOrderBy === "" ? "ORDER BY Rank ASC" : `${withoutOrderBy} ORDER BY Rank ASC`;
}

export function basicAuthHeader(email: string, apiToken: string): string {
  return `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}`;
}

/** What lands on the clipboard, and the reason this extension exists. */
export function formatIssueForClipboard(issue: Issue): string {
  const summary = collapseWhitespace(issue.summary);
  return summary === "" ? issue.key : `${issue.key} ${summary}`;
}

/**
 * @param sprintFieldId When given, populates `Issue.sprint` from that field.
 *   Omit it entirely in status-grouping mode - there is no point paying for a
 *   field the response won't carry.
 */
export function parseSearchResponse(payload: unknown, sprintFieldId?: string): Issue[] {
  const issues = asRecord(payload)?.issues;
  if (!Array.isArray(issues)) {
    return [];
  }

  const parsed: Issue[] = [];
  for (const entry of issues) {
    const raw = asRecord(entry);
    const key = asString(raw?.key);
    if (key === undefined || key === "") {
      continue;
    }

    const fields = asRecord(raw?.fields);
    const status = asRecord(fields?.status);
    const categoryKey = asString(asRecord(status?.statusCategory)?.key);

    parsed.push({
      key,
      summary: asString(fields?.summary) ?? "",
      statusName: asString(status?.name) ?? "Unknown",
      statusCategoryKey: isKnownStatusCategory(categoryKey) ? categoryKey : "undefined",
      updatedAt: parseDate(asString(fields?.updated)),
      sprint: sprintFieldId ? pickCurrentSprint(parseSprintField(fields?.[sprintFieldId])) : undefined,
    });
  }
  return parsed;
}

/** Sections give the list a shape you can aim at without reading every row. */
export function groupIssuesByStatusCategory(issues: Issue[]): Section[] {
  return SECTION_ORDER.map(({ categoryKey, title }) => ({
    key: categoryKey,
    title,
    issues: issues.filter((issue) => issue.statusCategoryKey === categoryKey),
  })).filter((section) => section.issues.length > 0);
}

/**
 * Finds the Sprint field's ID from a `GET /rest/api/3/field` response.
 * Matched primarily by schema type, which every Jira Cloud site shares,
 * falling back to the display name in case a site's schema is unusual.
 */
export function findSprintFieldId(payload: unknown): string | undefined {
  if (!Array.isArray(payload)) {
    return undefined;
  }
  const fields = payload
    .map(asRecord)
    .filter((field): field is Record<string, unknown> => field !== undefined);

  const bySchema = fields.find(
    (field) => asString(asRecord(field.schema)?.custom) === SPRINT_FIELD_SCHEMA_CUSTOM,
  );
  if (bySchema) {
    return asString(bySchema.id);
  }

  const byName = fields.find((field) => asString(field.name)?.toLowerCase() === "sprint");
  return byName ? asString(byName.id) : undefined;
}

/** Parses the Sprint field's value: an issue can carry more than one sprint. */
export function parseSprintField(raw: unknown): Sprint[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const sprints: Sprint[] = [];
  for (const entry of raw) {
    const record = asRecord(entry);
    const id = asNumber(record?.id);
    const name = asString(record?.name);
    const state = asString(record?.state);
    if (id === undefined || name === undefined || !isSprintState(state)) {
      continue;
    }
    sprints.push({ id, name, state, startDate: parseDate(asString(record?.startDate)) });
  }
  return sprints;
}

/**
 * An issue can carry several sprints - active, plus whatever future or
 * closed sprints it passed through. This picks the one that matches where
 * the issue actually sits on the board: the active sprint if there is one,
 * else the soonest future sprint, else the most recently closed one.
 */
export function pickCurrentSprint(sprints: Sprint[]): Sprint | undefined {
  return (
    sprints.find((sprint) => sprint.state === "active") ??
    earliestByStartDate(sprints.filter((sprint) => sprint.state === "future")) ??
    latestByStartDate(sprints.filter((sprint) => sprint.state === "closed"))
  );
}

/**
 * Groups by sprint the way the Jira backlog itself does: active sprint(s)
 * first, then future sprints in start-date order, then unscheduled work
 * last. Order within a section is whatever order the issues arrived in,
 * which is `Rank` order once the caller has applied
 * {@link overrideOrderByRank} - the same order the board renders.
 */
export function groupIssuesBySprint(issues: Issue[]): Section[] {
  const buckets = new Map<string, { sprint?: Sprint; issues: Issue[] }>();
  for (const issue of issues) {
    const key = issue.sprint ? `sprint-${issue.sprint.id}` : "backlog";
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.issues.push(issue);
    } else {
      buckets.set(key, { sprint: issue.sprint, issues: [issue] });
    }
  }

  return [...buckets.entries()]
    .map(([key, { sprint, issues }]) => ({ key, sprint, title: sprint?.name ?? "Backlog", issues }))
    .sort((a, b) => compareSections(a.sprint, b.sprint))
    .map((section) => ({ key: section.key, title: section.title, issues: section.issues }));
}

function compareSections(a: Sprint | undefined, b: Sprint | undefined): number {
  if (!a && !b) return 0;
  if (!a) return 1; // no sprint (backlog) always sorts last
  if (!b) return -1;
  const stateDiff = SPRINT_STATE_PRIORITY[a.state] - SPRINT_STATE_PRIORITY[b.state];
  if (stateDiff !== 0) return stateDiff;
  return (a.startDate?.getTime() ?? 0) - (b.startDate?.getTime() ?? 0);
}

function earliestByStartDate(sprints: Sprint[]): Sprint | undefined {
  return [...sprints].sort((a, b) => (a.startDate?.getTime() ?? 0) - (b.startDate?.getTime() ?? 0))[0];
}

function latestByStartDate(sprints: Sprint[]): Sprint | undefined {
  return [...sprints].sort((a, b) => (b.startDate?.getTime() ?? 0) - (a.startDate?.getTime() ?? 0))[0];
}

/**
 * Turns a failed Jira response into something that tells you what to change.
 * Jira reports query problems in `errorMessages` and field problems in
 * `errors`, so both are worth relaying verbatim.
 */
export function formatApiError(status: number, payload: unknown): string {
  const body = asRecord(payload);
  const reported = [
    ...(Array.isArray(body?.errorMessages) ? body.errorMessages.filter(isNonEmptyString) : []),
    ...Object.values(asRecord(body?.errors) ?? {}).filter(isNonEmptyString),
  ];
  const detail = [...new Set(reported)].join(" ");

  const explanation = explainStatus(status);
  return detail === "" ? explanation : `${explanation} ${detail}`;
}

function explainStatus(status: number): string {
  switch (status) {
    case 401:
      return "Jira rejected the credentials (401). Check the account email and API token in the extension preferences.";
    case 403:
      return "Jira refused the request (403). The account may lack permission for these issues.";
    case 404:
      return "Jira could not find the search endpoint (404). Check the site URL in the extension preferences.";
    case 429:
      return "Too many requests (429). Jira is rate limiting this token, so try again shortly.";
    default:
      return `Jira request failed (${status}).`;
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function collapseWhitespace(value: string): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function isKnownStatusCategory(value: string | undefined): value is Exclude<StatusCategoryKey, "undefined"> {
  return value === "indeterminate" || value === "new" || value === "done";
}

function isSprintState(value: string | undefined): value is SprintState {
  return value === "active" || value === "future" || value === "closed";
}

function parseDate(value: string | undefined): Date | undefined {
  if (value === undefined) {
    return undefined;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
