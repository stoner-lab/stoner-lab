#!/usr/bin/env node
/**
 * profile/fetch.mjs
 * ---------------------------------------------------------------------------
 * Reads the public numbers the cards need from the GitHub GraphQL API and
 * writes profile/data/github.json (which render.mjs picks up automatically).
 *
 *   GITHUB_TOKEN=ghp_xxx node profile/fetch.mjs
 *
 * No token -> prints a message, exits 0, touches nothing. A profile README
 * build must never fail just because a secret is missing.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.join(HERE, 'config.json');
const OUT_FILE = path.join(HERE, 'data', 'github.json');

const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();

const log = (...args) => console.log('fetch:', ...args);

async function readConfig() {
  try {
    return JSON.parse(await fs.readFile(CONFIG_FILE, 'utf8'));
  } catch (err) {
    throw new Error(`cannot read profile/config.json: ${err.message}`);
  }
}

const QUERY = `
query Profile($login: String!) {
  user(login: $login) {
    login
    name
    followers { totalCount }
    following { totalCount }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalRepositoryContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
    repositories(first: 100, ownerAffiliations: [OWNER], isFork: false, privacy: PUBLIC, orderBy: { field: STARGAZERS, direction: DESC }) {
      totalCount
      nodes {
        name
        stargazerCount
        languages(first: 12, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node { name }
          }
        }
      }
    }
  }
}`;

async function graphql(login) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-squares-fetch',
    },
    body: JSON.stringify({ query: QUERY, variables: { login } }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GraphQL HTTP ${res.status}: ${text.slice(0, 400)}`);
  }
  const json = JSON.parse(text);
  if (json.errors?.length) {
    throw new Error(`GraphQL errors: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  if (!json.data?.user) throw new Error(`no such user: ${login}`);
  return json.data.user;
}

/** current streak (ending today or yesterday) and the longest run of days */
function streaks(days) {
  let longest = 0;
  let longestEnd = 0;
  let run = 0;
  days.forEach((d, i) => {
    if (d.count > 0) {
      run += 1;
      if (run > longest) {
        longest = run;
        longestEnd = i;
      }
    } else {
      run = 0;
    }
  });

  let current = 0;
  let i = days.length - 1;
  // today may legitimately have no contributions yet
  if (i >= 0 && days[i].count === 0) i -= 1;
  for (; i >= 0 && days[i].count > 0; i--) current += 1;

  return {
    longest,
    longestStart: longest ? days[longestEnd - longest + 1].date : null,
    longestEnd: longest ? days[longestEnd].date : null,
    current,
  };
}

function languages(user) {
  const sizes = new Map();
  for (const repo of user.repositories.nodes || []) {
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node?.name;
      if (!name) continue;
      sizes.set(name, (sizes.get(name) || 0) + (edge.size || 0));
    }
  }
  const total = [...sizes.values()].reduce((a, b) => a + b, 0) || 1;
  return [...sizes.entries()]
    .map(([name, size]) => ({ name, bytes: size, percent: Math.round((size / total) * 1000) / 10 }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 10);
}

function normalise(days) {
  // GitHub returns whole weeks; keep a clean 7-per-column calendar ending today
  const flat = days
    .map((d) => ({ date: d.date, count: Number(d.contributionCount) || 0 }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const seen = new Set();
  return flat.filter((d) => (seen.has(d.date) ? false : seen.add(d.date)));
}

async function main() {
  if (!token) {
    log('no GITHUB_TOKEN set — skipping the real fetch, nothing written.');
    log('profile/render.mjs will use its bundled sample data and label those cards.');
    return; // exit code 0 on purpose
  }

  const cfg = await readConfig();
  const login = process.env.GITHUB_LOGIN || cfg.username;
  if (!login || login === 'your-username') {
    log('profile/config.json still has the placeholder username — nothing to fetch yet.');
    return;
  }

  log(`querying ${login} ...`);
  const user = await graphql(login);

  const calendar = user.contributionsCollection.contributionCalendar;
  const days = normalise(calendar.weeks.flatMap((w) => w.contributionDays));
  const s = streaks(days);

  const data = {
    source: 'github',
    generatedAt: new Date().toISOString(),
    username: user.login,
    stats: {
      commits: user.contributionsCollection.totalCommitContributions,
      pullRequests: user.contributionsCollection.totalPullRequestContributions,
      issues: user.contributionsCollection.totalIssueContributions,
      stars: (user.repositories.nodes || []).reduce((a, r) => a + (r.stargazerCount || 0), 0),
      repos: user.repositories.totalCount,
      followers: user.followers.totalCount,
      following: user.following.totalCount,
    },
    languages: languages(user),
    contributions: {
      total: calendar.totalContributions,
      current: s.current,
      longest: s.longest,
      longestStart: s.longestStart,
      longestEnd: s.longestEnd,
      days,
    },
  };

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(data, null, 2) + '\n');
  log(`wrote ${path.relative(process.cwd(), OUT_FILE)} — ${data.contributions.total} contributions, ${days.length} days`);
  log(`streaks: current ${s.current}, longest ${s.longest} (${s.longestStart} -> ${s.longestEnd})`);
}

main().catch((err) => {
  console.error(`fetch failed: ${err.message}`);
  process.exit(1);
});
