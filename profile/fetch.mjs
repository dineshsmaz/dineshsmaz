import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log("GITHUB_TOKEN is not set; skipping GitHub data fetch.");
  process.exit(0);
}

const config = JSON.parse(await readFile(resolve(here, "config.json"), "utf8"));
const today = new Date();
const from = new Date(today);
from.setUTCDate(from.getUTCDate() - 365);

const query = `
  query ProfileData($from: DateTime!, $to: DateTime!, $login: String!, $cursor: String, $pullRequestQuery: String!, $issueQuery: String!) {
    user(login: $login) {
      login
      followers { totalCount }
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays { date contributionCount weekday }
          }
        }
      }
      repositories(
        first: 100
        after: $cursor
        ownerAffiliations: OWNER
        privacy: PUBLIC
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        totalCount
        nodes {
          stargazerCount
          languages(first: 10, orderBy: SIZE) {
            edges { size node { name color } }
          }
          defaultBranchRef {
            target {
              ... on Commit {
                history(first: 1, author: $login) { totalCount }
              }
            }
          }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
    pullRequests: search(query: $pullRequestQuery, type: ISSUE, first: 1) {
      issueCount
    }
    issues: search(query: $issueQuery, type: ISSUE, first: 1) {
      issueCount
    }
  }
`;

const repositories = [];
let cursor = null;
let viewer;
let payload;
let hasNextPage;

do {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28"
    },
    body: JSON.stringify({
      query,
      variables: {
        from: from.toISOString(),
        to: today.toISOString(),
        login: config.githubUsername,
        cursor,
        pullRequestQuery: `author:${config.githubUsername} type:pr`,
        issueQuery: `author:${config.githubUsername} type:issue`
      }
    })
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL request failed (${response.status}): ${await response.text()}`);
  }

  payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(`GitHub GraphQL returned errors: ${payload.errors.map((error) => error.message).join("; ")}`);
  }

  viewer = payload.data.user;
  if (!viewer) {
    throw new Error(`GitHub user "${config.githubUsername}" was not found or is not publicly accessible.`);
  }

  repositories.push(...viewer.repositories.nodes);
  hasNextPage = viewer.repositories.pageInfo.hasNextPage;
  cursor = viewer.repositories.pageInfo.endCursor;
} while (hasNextPage);

const languageSizes = new Map();
let stars = 0;
let commits = 0;

for (const repository of repositories) {
  stars += repository.stargazerCount;
  commits += repository.defaultBranchRef?.target?.history?.totalCount ?? 0;

  for (const { size, node } of repository.languages.edges) {
    const current = languageSizes.get(node.name) ?? { size: 0, color: node.color };
    current.size += size;
    languageSizes.set(node.name, current);
  }
}

const calendar = viewer.contributionsCollection.contributionCalendar;
const days = calendar.weeks.flatMap((week) => week.contributionDays);
const data = {
  fetchedAt: new Date().toISOString(),
  login: viewer.login,
  followers: viewer.followers.totalCount,
  commits,
  pullRequests: payload.data.pullRequests.issueCount,
  issues: payload.data.issues.issueCount,
  stars,
  repositories: viewer.repositories.totalCount,
  totalContributions: calendar.totalContributions,
  days,
  languages: [...languageSizes.entries()]
    .map(([name, value]) => ({ name, size: value.size, color: value.color }))
    .sort((a, b) => b.size - a.size)
};

const output = resolve(root, "profile/data/github.json");
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(data, null, 2)}\n`);
console.log(`Saved public GitHub data for ${viewer.login} to profile/data/github.json.`);
