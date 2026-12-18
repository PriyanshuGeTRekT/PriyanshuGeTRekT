// Reach numbers across every public, non-fork repo: release downloads and traffic (views, clones).
//
// Release download counts are lifetime totals, so they are read fresh every build.
// GitHub only keeps the last 14 days of traffic, so each build merges those days into
// data/traffic.json and the totals are summed from that file. Run the build at least
// once every 14 days (the daily workflow does) and no day is ever lost.
//
// Traffic needs push access to each repo. The workflow's own GITHUB_TOKEN only covers
// this repo, so set a TRAFFIC_TOKEN secret (see .github/workflows/refresh.yml). Without one,
// the stored history is kept as is and only today's fetch is skipped.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const API = 'https://api.github.com';

async function get(path, token) {
  const res = await fetch(`${API}${path}`, {
    headers: {
      authorization: `bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'profile-readme-build',
    },
  });
  if (!res.ok) {
    const err = new Error(`GET ${path} -> ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return { json: await res.json(), next: /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1] };
}

async function downloads(owner, repo, token) {
  let total = 0;
  let path = `/repos/${owner}/${repo}/releases?per_page=100`;
  while (path) {
    const { json, next } = await get(path, token);
    for (const rel of json) for (const a of rel.assets ?? []) total += a.download_count ?? 0;
    path = next ? next.replace(API, '') : null;
  }
  return total;
}

export async function reach({ owner, repos, token, trafficToken, file }) {
  const history = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { since: null, repos: {} };
  let trafficOk = 0;
  let trafficDenied = 0;
  let totalDownloads = 0;
  const perRepoDownloads = {};

  for (const repo of repos) {
    const dl = await downloads(owner, repo, token);
    perRepoDownloads[repo] = dl;
    totalDownloads += dl;

    try {
      const [{ json: views }, { json: clones }] = await Promise.all([
        get(`/repos/${owner}/${repo}/traffic/views`, trafficToken),
        get(`/repos/${owner}/${repo}/traffic/clones`, trafficToken),
      ]);
      const days = (history.repos[repo] ??= {});
      const merge = (list, key) => {
        for (const d of list) {
          const day = d.timestamp.slice(0, 10);
          const cur = (days[day] ??= { views: 0, clones: 0 });
          // Today's count is still growing, so keep whichever reading is higher.
          cur[key] = Math.max(cur[key], d.count);
        }
      };
      merge(views.views ?? [], 'views');
      merge(clones.clones ?? [], 'clones');
      trafficOk++;
    } catch (e) {
      if (e.status !== 403 && e.status !== 404) throw e;
      trafficDenied++;
    }
  }

  let totalViews = 0;
  let totalClones = 0;
  let first = null;
  for (const days of Object.values(history.repos)) {
    for (const [day, v] of Object.entries(days)) {
      totalViews += v.views;
      totalClones += v.clones;
      if (v.views + v.clones > 0 && (!first || day < first)) first = day;
    }
  }
  history.since = first ?? history.since;

  // Sorted keys so the daily commit diff only shows real changes.
  const sorted = { since: history.since, repos: {} };
  for (const repo of Object.keys(history.repos).sort()) {
    sorted.repos[repo] = Object.fromEntries(Object.entries(history.repos[repo]).sort(([a], [b]) => a.localeCompare(b)));
  }
  mkdirSync(dirname(file), { recursive: true });
  // One line per repo-day keeps the file readable and the daily diffs small.
  const lines = Object.entries(sorted.repos).map(
    ([repo, days]) =>
      `  ${JSON.stringify(repo)}: {\n${Object.entries(days).map(([d, v]) => `    ${JSON.stringify(d)}: ${JSON.stringify(v)}`).join(',\n')}\n  }`,
  );
  writeFileSync(file, `{\n "since": ${JSON.stringify(sorted.since)},\n "repos": {\n${lines.join(',\n')}\n }\n}\n`);

  return {
    downloads: totalDownloads,
    perRepoDownloads,
    views: totalViews,
    clones: totalClones,
    since: history.since,
    trafficOk,
    trafficDenied,
  };
}
