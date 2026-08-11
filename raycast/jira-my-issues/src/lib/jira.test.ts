import { describe, expect, it } from "vitest";
import manifest from "../../package.json";
import {
  DEFAULT_JQL,
  PREFERENCE_NAMES,
  basicAuthHeader,
  buildBrowseUrl,
  buildSearchRequestBody,
  buildSearchUrl,
  findSprintFieldId,
  formatApiError,
  formatIssueForClipboard,
  groupIssuesByStatusCategory,
  groupIssuesBySprint,
  normalizeSiteUrl,
  overrideOrderByRank,
  parseSearchResponse,
  parseSprintField,
  pickCurrentSprint,
  type Issue,
  type Sprint,
} from "./jira";

const issue = (over: Partial<Issue> = {}): Issue => ({
  key: "ABC-123",
  summary: "Fix login redirect loop",
  statusName: "In Progress",
  statusCategoryKey: "indeterminate",
  updatedAt: new Date("2026-08-10T04:23:11.000Z"),
  ...over,
});

const sprint = (over: Partial<Sprint> = {}): Sprint => ({
  id: 1,
  name: "EVP 26.15",
  state: "active",
  startDate: new Date("2026-08-03T09:00:00.000Z"),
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

  it("appends extra field ids for sprint mode without disturbing the base set", () => {
    expect(buildSearchRequestBody("assignee = currentUser()", 100, ["customfield_10020"]).fields).toEqual([
      "summary",
      "status",
      "updated",
      "customfield_10020",
    ]);
  });

  it("does not request the same field twice", () => {
    expect(buildSearchRequestBody("assignee = currentUser()", 100, ["status"]).fields).toEqual([
      "summary",
      "status",
      "updated",
    ]);
  });
});

describe("overrideOrderByRank", () => {
  it("replaces an existing order by clause", () => {
    expect(overrideOrderByRank("assignee = currentUser() ORDER BY updated DESC")).toBe(
      "assignee = currentUser() ORDER BY Rank ASC",
    );
  });

  it("is case insensitive about the clause it replaces", () => {
    expect(overrideOrderByRank("assignee = currentUser() order by updated desc")).toBe(
      "assignee = currentUser() ORDER BY Rank ASC",
    );
  });

  it("appends the clause when the jql has none", () => {
    expect(overrideOrderByRank("assignee = currentUser()")).toBe(
      "assignee = currentUser() ORDER BY Rank ASC",
    );
  });

  it("handles an empty jql without producing a stray leading space", () => {
    expect(overrideOrderByRank("")).toBe("ORDER BY Rank ASC");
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

  it("leaves sprint undefined when no sprint field id is given", () => {
    const [only] = parseSearchResponse({
      issues: [{ key: "ABC-5", fields: { customfield_10020: [{ id: 1, name: "S1", state: "active" }] } }],
    });
    expect(only.sprint).toBeUndefined();
  });

  it("populates sprint from the named field when a sprint field id is given", () => {
    const [only] = parseSearchResponse(
      {
        issues: [
          {
            key: "ABC-6",
            fields: {
              customfield_10020: [
                { id: 42, name: "EVP 26.15", state: "active", startDate: "2026-08-03T09:00:00.000Z" },
              ],
            },
          },
        ],
      },
      "customfield_10020",
    );
    expect(only.sprint).toEqual({
      id: 42,
      name: "EVP 26.15",
      state: "active",
      startDate: new Date("2026-08-03T09:00:00.000Z"),
    });
  });
});

describe("findSprintFieldId", () => {
  it("matches by the sprint field's stable schema type", () => {
    const fields = [
      {
        id: "customfield_10001",
        name: "Story Points",
        schema: { custom: "com.pyxis.greenhopper.jira:gh-points" },
      },
      { id: "customfield_10020", name: "Sprint", schema: { custom: "com.pyxis.greenhopper.jira:gh-sprint" } },
    ];
    expect(findSprintFieldId(fields)).toBe("customfield_10020");
  });

  it("falls back to matching the display name when the schema is missing", () => {
    expect(findSprintFieldId([{ id: "customfield_10099", name: "sprint" }])).toBe("customfield_10099");
  });

  it("returns undefined when nothing matches", () => {
    expect(findSprintFieldId([{ id: "customfield_10001", name: "Story Points" }])).toBeUndefined();
  });

  it("returns undefined for a payload that is not a field list", () => {
    expect(findSprintFieldId(null)).toBeUndefined();
    expect(findSprintFieldId({})).toBeUndefined();
  });
});

describe("parseSprintField", () => {
  it("parses a well formed sprint entry", () => {
    expect(
      parseSprintField([
        { id: 1, name: "EVP 26.15", state: "active", startDate: "2026-08-03T09:00:00.000Z" },
      ]),
    ).toEqual([sprint()]);
  });

  it("parses a sprint with no start date", () => {
    expect(parseSprintField([{ id: 2, name: "Backlog-ish", state: "future" }])).toEqual([
      { id: 2, name: "Backlog-ish", state: "future", startDate: undefined },
    ]);
  });

  it("skips an entry with an unrecognised state", () => {
    expect(parseSprintField([{ id: 3, name: "Weird", state: "archived" }])).toEqual([]);
  });

  it("skips an entry missing an id or a name", () => {
    expect(
      parseSprintField([
        { name: "No id", state: "active" },
        { id: 4, state: "active" },
      ]),
    ).toEqual([]);
  });

  it("returns nothing for a non-array value", () => {
    expect(parseSprintField(undefined)).toEqual([]);
    expect(parseSprintField("not an array")).toEqual([]);
  });
});

describe("pickCurrentSprint", () => {
  it("prefers the active sprint over future or closed ones", () => {
    const active = sprint({ state: "active" });
    expect(
      pickCurrentSprint([sprint({ id: 2, state: "closed" }), active, sprint({ id: 3, state: "future" })]),
    ).toEqual(active);
  });

  it("falls back to the soonest future sprint when nothing is active", () => {
    const soon = sprint({ id: 2, state: "future", startDate: new Date("2026-08-17T00:00:00.000Z") });
    const later = sprint({ id: 3, state: "future", startDate: new Date("2026-08-31T00:00:00.000Z") });
    expect(pickCurrentSprint([later, soon])).toEqual(soon);
  });

  it("falls back to the most recently closed sprint when nothing is active or future", () => {
    const older = sprint({ id: 2, state: "closed", startDate: new Date("2026-07-06T00:00:00.000Z") });
    const recent = sprint({ id: 3, state: "closed", startDate: new Date("2026-07-20T00:00:00.000Z") });
    expect(pickCurrentSprint([older, recent])).toEqual(recent);
  });

  it("returns undefined for an issue with no sprint", () => {
    expect(pickCurrentSprint([])).toBeUndefined();
  });
});

describe("groupIssuesBySprint", () => {
  it("orders active before future before backlog, like the real backlog view", () => {
    const active = sprint({ id: 1, name: "EVP 26.15", state: "active" });
    const future = sprint({ id: 2, name: "EVP 26.16", state: "future", startDate: new Date("2026-08-17") });
    const sections = groupIssuesBySprint([
      issue({ key: "B-1", sprint: undefined }),
      issue({ key: "F-1", sprint: future }),
      issue({ key: "A-1", sprint: active }),
    ]);
    expect(sections.map((s) => s.title)).toEqual(["EVP 26.15", "EVP 26.16", "Backlog"]);
  });

  it("orders multiple future sprints by start date", () => {
    const soon = sprint({ id: 2, name: "EVP 26.16", state: "future", startDate: new Date("2026-08-17") });
    const later = sprint({ id: 3, name: "EVP 26.17", state: "future", startDate: new Date("2026-08-31") });
    const sections = groupIssuesBySprint([issue({ sprint: later }), issue({ key: "X", sprint: soon })]);
    expect(sections.map((s) => s.title)).toEqual(["EVP 26.16", "EVP 26.17"]);
  });

  it("keeps rank order within a sprint section", () => {
    const active = sprint();
    const sections = groupIssuesBySprint([
      issue({ key: "R-1", sprint: active }),
      issue({ key: "R-2", sprint: active }),
      issue({ key: "R-3", sprint: active }),
    ]);
    expect(sections[0].issues.map((i) => i.key)).toEqual(["R-1", "R-2", "R-3"]);
  });

  it("uses a stable key derived from the sprint id", () => {
    const sections = groupIssuesBySprint([issue({ sprint: sprint({ id: 99 }) })]);
    expect(sections[0].key).toBe("sprint-99");
  });

  it("buckets issues with no sprint under Backlog", () => {
    const sections = groupIssuesBySprint([issue({ sprint: undefined })]);
    expect(sections).toEqual([{ key: "backlog", title: "Backlog", issues: [issue({ sprint: undefined })] }]);
  });

  it("returns nothing for an empty list", () => {
    expect(groupIssuesBySprint([])).toEqual([]);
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
