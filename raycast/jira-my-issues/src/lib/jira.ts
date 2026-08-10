/**
 * Pure Jira helpers. Nothing here may import `@raycast/api`, so the whole
 * module stays testable in plain Node.
 */

export type StatusCategoryKey = "indeterminate" | "new" | "done" | "undefined";

export interface Issue {
  key: string;
  summary: string;
  statusName: string;
  statusCategoryKey: StatusCategoryKey;
  updatedAt?: Date;
}

export interface IssueSection {
  categoryKey: StatusCategoryKey;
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

export function buildSearchRequestBody(jql: string, maxResults: number): SearchRequestBody {
  return { jql, fields: [...SEARCH_FIELDS], maxResults };
}

export function basicAuthHeader(email: string, apiToken: string): string {
  return `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}`;
}

/** What lands on the clipboard, and the reason this extension exists. */
export function formatIssueForClipboard(issue: Issue): string {
  const summary = collapseWhitespace(issue.summary);
  return summary === "" ? issue.key : `${issue.key} ${summary}`;
}

export function parseSearchResponse(payload: unknown): Issue[] {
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
    });
  }
  return parsed;
}

/** Sections give the list a shape you can aim at without reading every row. */
export function groupIssuesByStatusCategory(issues: Issue[]): IssueSection[] {
  return SECTION_ORDER.map(({ categoryKey, title }) => ({
    categoryKey,
    title,
    issues: issues.filter((issue) => issue.statusCategoryKey === categoryKey),
  })).filter((section) => section.issues.length > 0);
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

function isKnownStatusCategory(value: string | undefined): value is Exclude<StatusCategoryKey, "undefined"> {
  return value === "indeterminate" || value === "new" || value === "done";
}

function parseDate(value: string | undefined): Date | undefined {
  if (value === undefined) {
    return undefined;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
