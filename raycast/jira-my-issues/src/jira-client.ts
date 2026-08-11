import { Cache } from "@raycast/api";
import {
  MAX_RESULTS,
  basicAuthHeader,
  buildSearchRequestBody,
  buildSearchUrl,
  findSprintFieldId,
  formatApiError,
  normalizeSiteUrl,
  overrideOrderByRank,
  parseSearchResponse,
  type GroupBy,
  type Issue,
} from "./lib/jira";

export interface JiraCredentials {
  siteUrl: string;
  email: string;
  apiToken: string;
}

/** `customfield_XXXXX` for the Sprint field is stable for the life of a site, so a plain file cache is fine. */
const sprintFieldCache = new Cache({ namespace: "jira-my-issues" });

/**
 * One request, one page. The command exists to find an issue you already know
 * you have, and 100 open issues is far past the point where scrolling beats
 * typing in the search bar.
 */
export async function fetchIssues(
  credentials: JiraCredentials,
  jql: string,
  groupBy: GroupBy,
  signal?: AbortSignal,
): Promise<Issue[]> {
  const sprintFieldId = groupBy === "sprint" ? await resolveSprintFieldId(credentials, signal) : undefined;
  // Backlog/board position is Rank, not whatever the JQL preference sorts
  // by for status grouping - see overrideOrderByRank.
  const jqlForFetch = sprintFieldId ? overrideOrderByRank(jql) : jql;

  const response = await fetch(buildSearchUrl(credentials.siteUrl), {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(credentials.email, credentials.apiToken),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(
      buildSearchRequestBody(jqlForFetch, MAX_RESULTS, sprintFieldId ? [sprintFieldId] : []),
    ),
    signal,
  });

  if (!response.ok) {
    throw new Error(formatApiError(response.status, await readJson(response)));
  }

  return parseSearchResponse(await response.json(), sprintFieldId);
}

/**
 * The Sprint field's numeric ID is assigned per site and is not predictable,
 * so it has to be looked up via `GET /rest/api/3/field` and cached - paying
 * for that lookup on every fetch would double the requests sprint mode makes.
 */
async function resolveSprintFieldId(credentials: JiraCredentials, signal?: AbortSignal): Promise<string> {
  const cacheKey = `sprintFieldId:${normalizeSiteUrl(credentials.siteUrl)}`;
  const cached = sprintFieldCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const response = await fetch(`${normalizeSiteUrl(credentials.siteUrl)}/rest/api/3/field`, {
    headers: {
      Authorization: basicAuthHeader(credentials.email, credentials.apiToken),
      Accept: "application/json",
    },
    signal,
  });
  if (!response.ok) {
    throw new Error(formatApiError(response.status, await readJson(response)));
  }

  const fieldId = findSprintFieldId(await response.json());
  if (fieldId === undefined) {
    throw new Error(
      "Could not find a Sprint field on this Jira site. Sprint grouping needs a Scrum board - try Status grouping instead.",
    );
  }

  sprintFieldCache.set(cacheKey, fieldId);
  return fieldId;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    // Jira answers some failures with HTML or an empty body. The status code
    // alone still explains enough.
    return undefined;
  }
}
