// Release download counts across every public, non-fork repo.
// GitHub keeps these as lifetime totals per release asset, so they are read fresh every build.

const API = 'https://api.github.com';

async function releaseDownloads(owner, repo, token) {
  let total = 0;
  let url = `${API}/repos/${owner}/${repo}/releases?per_page=100`;
  while (url) {
    const res = await fetch(url, {
      headers: {
        authorization: `bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'profile-readme-build',
      },
    });
    if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
    for (const rel of await res.json()) for (const a of rel.assets ?? []) total += a.download_count ?? 0;
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1];
  }
  return total;
}

// Adds `downloads` to each entry of `repos` and returns the sum.
export async function addDownloads(owner, repos, token) {
  const counts = await Promise.all(Object.keys(repos).map((name) => releaseDownloads(owner, name, token)));
  let total = 0;
  Object.values(repos).forEach((r, i) => {
    r.downloads = counts[i];
    total += counts[i];
  });
  return total;
}
