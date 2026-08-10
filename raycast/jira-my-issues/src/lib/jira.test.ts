import { describe, expect, it } from "vitest";
import manifest from "../../package.json";
import {
  DEFAULT_JQL,
  PREFERENCE_NAMES,
  basicAuthHeader,
  buildBrowseUrl,
  buildSearchRequestBody,
  buildSearchUrl,
  formatApiError,
  formatIssueForClipboard,
  groupIssuesByStatusCategory,
  normalizeSiteUrl,
  parseSearchResponse,
  type Issue,
} from "./jira";

const issue = (over: Partial<Issue> = {}): Issue => ({
  key: "ABC-123",
  summary: "Fix login redirect loop",
  statusName: "In Progress",
  statusCategoryKey: "indeterminate",
  updatedAt: new Date("2026-08-10T04:23:11.000Z"),
  ...over,
});

describe("normalizeSiteUrl", () => {
  it("keeps a well formed site url", () => {
    expect(normalizeSiteUrl("https://team.atlassian.net")).toBe("https://team.atlassian.net");
  });

  it("adds https when the scheme is missing", () => {
    expect(normalizeSiteUrl("team.atlassian.net")).toBe("https://team.atlassian.net");
  });

  it("trims surrounding whitespace and trailing slashes", () => {
    expect(normalizeSiteUrl("  https://team.atlassian.net/  ")).toBe("https://team.atlassian.net");
  });

  it("reduces a pasted deep link to its origin", () => {
    expect(normalizeSiteUrl("https://team.atlassian.net/jira/software/projects/ABC/boards/1")).toBe(
      "https://team.atlassian.net",
    );
  });

  it("preserves a non default port", () => {
    expect(normalizeSiteUrl("https://jira.internal:8443/")).toBe("https://jira.internal:8443");
  });

  it("rejects a blank value", () => {
    expect(() => normalizeSiteUrl("   ")).toThrow(/site url/i);
  });

  it("rejects a value that is not a url", () => {
    expect(() => normalizeSiteUrl("http://")).toThrow(/site url/i);
  });
});

describe("buildBrowseUrl", () => {
  it("points at the issue browse page", () => {
    expect(buildBrowseUrl("https://team.atlassian.net", "ABC-123")).toBe(
      "https://team.atlassian.net/browse/ABC-123",
    );
  });

  it("normalizes the site url first", () => {
    expect(buildBrowseUrl("team.atlassian.net/", "ABC-123")).toBe(
      "https://team.atlassian.net/browse/ABC-123",
    );
  });
});

describe("buildSearchUrl", () => {
  it("targets the current search endpoint, not the removed one", () => {
    expect(buildSearchUrl("https://team.atlassian.net")).toBe(
      "https://team.atlassian.net/rest/api/3/search/jql",
    );
  });
});

describe("buildSearchRequestBody", () => {
  it("carries the jql and the page size", () => {
    const body = buildSearchRequestBody("assignee = currentUser()", 100);
    expect(body.jql).toBe("assignee = currentUser()");
    expect(body.maxResults).toBe(100);
  });

  it("requests fields explicitly, since the endpoint returns none by default", () => {
    expect(buildSearchRequestBody("assignee = currentUser()", 100).fields).toEqual([
      "summary",
      "status",
      "updated",
    ]);
  });
});

describe("basicAuthHeader", () => {
  it("base64 encodes the email and token pair", () => {
    expect(basicAuthHeader("you@example.com", "tok3n")).toBe(
      `Basic ${Buffer.from("you@example.com:tok3n").toString("base64")}`,
    );
  });
});

describe("formatIssueForClipboard", () => {
  it("joins the key and the summary with a single space", () => {
    expect(formatIssueForClipboard(issue())).toBe("ABC-123 Fix login redirect loop");
  });

  it("collapses whitespace so a pasted prompt stays on one line", () => {
    expect(formatIssueForClipboard(issue({ summary: "  Fix\n\tlogin   loop  " }))).toBe(
      "ABC-123 Fix login loop",
    );
  });

  it("omits the separator when the summary is empty", () => {
    expect(formatIssueForClipboard(issue({ summary: "   " }))).toBe("ABC-123");
  });
});

describe("parseSearchResponse", () => {
  const raw = {
    issues: [
      {
        key: "ABC-1",
        fields: {
          summary: "First",
          status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
          updated: "2026-08-10T11:23:11.000+0700",
        },
      },
    ],
  };

  it("maps an issue onto the shape the list renders", () => {
    expect(parseSearchResponse(raw)).toEqual([
      {
        key: "ABC-1",
        summary: "First",
        statusName: "In Progress",
        statusCategoryKey: "indeterminate",
        updatedAt: new Date("2026-08-10T04:23:11.000Z"),
      },
    ]);
  });

  it("returns nothing when the payload has no issues", () => {
    expect(parseSearchResponse({})).toEqual([]);
    expect(parseSearchResponse(null)).toEqual([]);
  });

  it("falls back rather than dropping an issue with a missing status", () => {
    const [only] = parseSearchResponse({ issues: [{ key: "ABC-2", fields: { summary: "Second" } }] });
    expect(only.key).toBe("ABC-2");
    expect(only.statusName).toBe("Unknown");
    expect(only.statusCategoryKey).toBe("undefined");
    expect(only.updatedAt).toBeUndefined();
  });

  it("treats an unrecognised status category as undefined", () => {
    const [only] = parseSearchResponse({
      issues: [{ key: "ABC-3", fields: { status: { name: "Weird", statusCategory: { key: "wat" } } } }],
    });
    expect(only.statusCategoryKey).toBe("undefined");
  });

  it("skips entries without a key", () => {
    expect(parseSearchResponse({ issues: [{ fields: { summary: "orphan" } }] })).toEqual([]);
  });

  it("ignores an unparseable updated timestamp", () => {
    const [only] = parseSearchResponse({
      issues: [{ key: "ABC-4", fields: { updated: "not-a-date" } }],
    });
    expect(only.updatedAt).toBeUndefined();
  });
});

describe("groupIssuesByStatusCategory", () => {
  it("puts in progress work above to do work", () => {
    const sections = groupIssuesByStatusCategory([
      issue({ key: "T-1", statusCategoryKey: "new", statusName: "To Do" }),
      issue({ key: "P-1", statusCategoryKey: "indeterminate" }),
    ]);
    expect(sections.map((s) => s.title)).toEqual(["In Progress", "To Do"]);
    expect(sections[0].issues.map((i) => i.key)).toEqual(["P-1"]);
  });

  it("omits sections that have no issues", () => {
    const sections = groupIssuesByStatusCategory([issue()]);
    expect(sections).toHaveLength(1);
    expect(sections[0].title).toBe("In Progress");
  });

  it("keeps the server ordering inside a section", () => {
    const sections = groupIssuesByStatusCategory([
      issue({ key: "A-1" }),
      issue({ key: "A-2" }),
      issue({ key: "A-3" }),
    ]);
    expect(sections[0].issues.map((i) => i.key)).toEqual(["A-1", "A-2", "A-3"]);
  });

  it("sorts done and uncategorised work last", () => {
    const sections = groupIssuesByStatusCategory([
      issue({ key: "U-1", statusCategoryKey: "undefined" }),
      issue({ key: "D-1", statusCategoryKey: "done" }),
      issue({ key: "N-1", statusCategoryKey: "new" }),
    ]);
    expect(sections.map((s) => s.title)).toEqual(["To Do", "Done", "Other"]);
  });

  it("returns nothing for an empty list", () => {
    expect(groupIssuesByStatusCategory([])).toEqual([]);
  });
});

describe("the extension manifest", () => {
  it("declares the default JQL the code falls back to", () => {
    const preference = manifest.preferences.find((entry) => entry.name === "jql");
    expect(preference?.default).toBe(DEFAULT_JQL);
  });

  it("declares exactly the preferences the command reads", () => {
    expect(manifest.preferences.map((entry) => entry.name)).toEqual([...PREFERENCE_NAMES]);
  });

  it("keeps the API token in the Keychain by declaring it as a password", () => {
    const preference = manifest.preferences.find((entry) => entry.name === "apiToken");
    expect(preference?.type).toBe("password");
  });
});

describe("formatApiError", () => {
  it("blames the credentials on 401, and names the fields to check", () => {
    const message = formatApiError(401, {});
    expect(message).toMatch(/email/i);
    expect(message).toMatch(/api token/i);
  });

  it("blames permissions on 403", () => {
    expect(formatApiError(403, {})).toMatch(/permission/i);
  });

  it("surfaces the Jira message for a bad JQL query", () => {
    const message = formatApiError(400, {
      errorMessages: ["Field 'assigne' does not exist or you do not have permission to view it."],
    });
    expect(message).toContain("Field 'assigne' does not exist");
  });

  it("surfaces field level errors when errorMessages is empty", () => {
    expect(formatApiError(400, { errorMessages: [], errors: { jql: "Unable to parse query." } })).toContain(
      "Unable to parse query.",
    );
  });

  it("names rate limiting on 429", () => {
    expect(formatApiError(429, {})).toMatch(/too many requests|rate/i);
  });

  it("falls back to the status code when the body explains nothing", () => {
    expect(formatApiError(503, null)).toContain("503");
  });

  it("does not repeat the same message twice", () => {
    const message = formatApiError(400, {
      errorMessages: ["Bad query."],
      errors: { jql: "Bad query." },
    });
    expect(message.match(/Bad query\./g)).toHaveLength(1);
  });
});
