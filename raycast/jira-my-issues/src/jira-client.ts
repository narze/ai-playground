import {
  MAX_RESULTS,
  basicAuthHeader,
  buildSearchRequestBody,
  buildSearchUrl,
  formatApiError,
  parseSearchResponse,
  type Issue,
} from "./lib/jira";

export interface JiraCredentials {
  siteUrl: string;
  email: string;
  apiToken: string;
}

/**
 * One request, one page. The command exists to find an issue you already know
 * you have, and 100 open issues is far past the point where scrolling beats
 * typing in the search bar.
 */
export async function fetchIssues(
  credentials: JiraCredentials,
  jql: string,
  signal?: AbortSignal,
): Promise<Issue[]> {
  const response = await fetch(buildSearchUrl(credentials.siteUrl), {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(credentials.email, credentials.apiToken),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(buildSearchRequestBody(jql, MAX_RESULTS)),
    signal,
  });

  if (!response.ok) {
    throw new Error(formatApiError(response.status, await readJson(response)));
  }

  return parseSearchResponse(await response.json());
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
