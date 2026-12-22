const API = "https://api.github.com";

export class GitHubClient {
  constructor(token, repo, branch = "") {
    this.token = token.trim();
    this.repo = repo.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/$/, "");
    this.branch = branch.trim();
  }

  headers(extra = {}) {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...extra
    };
  }

  async request(path, options = {}, signal) {
    const res = await fetch(`${API}${path}`, {
      ...options,
      signal,
      headers: this.headers(options.headers)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`GitHub ${res.status} (${path}): ${err.message || res.statusText}`);
    }
    return res;
  }

  async resolveBranchRef(signal) {
    if (this.branch) {
      const res = await this.request(`/repos/${this.repo}/git/ref/heads/${encodeURIComponent(this.branch)}`, {}, signal);
      const data = await res.json();
      return { ref: `heads/${this.branch}`, branch: this.branch, sha: data.object.sha };
    }
    const repoRes = await this.request(`/repos/${this.repo}`, {}, signal);
    const repoData = await repoRes.json();
    const defBranch = repoData.default_branch;
    const refRes = await this.request(`/repos/${this.repo}/git/ref/heads/${encodeURIComponent(defBranch)}`, {}, signal);
    const refData = await refRes.json();
    return { ref: `heads/${defBranch}`, branch: defBranch, sha: refData.object.sha };
  }

  async listContents(dirPath = "", signal) {
    const clean = dirPath.replace(/^\/+|\/+$/g, "");
    const refQuery = this.branch ? `?ref=${encodeURIComponent(this.branch)}` : "";
    const res = await this.request(`/repos/${this.repo}/contents/${clean}${refQuery}`, {}, signal);
    const data = await res.json();
    return Array.isArray(data) ? data : [data];
  }

  async getTreeRecursive(treeSha = "HEAD", signal) {
    const ref = treeSha === "HEAD" ? (await this.resolveBranchRef(signal)).sha : treeSha;
    const res = await this.request(`/repos/${this.repo}/git/trees/${ref}?recursive=1`, {}, signal);
    const data = await res.json();
    return data.tree || [];
  }

  async getFileBytes(filePath, signal) {
    const clean = filePath.replace(/^\/+|\/+$/g, "");
    const refQuery = this.branch ? `?ref=${encodeURIComponent(this.branch)}` : "";
    const res = await this.request(
      `/repos/${this.repo}/contents/${clean}${refQuery}`,
      { headers: { Accept: "application/vnd.github.raw" } },
      signal
    );
    return new Uint8Array(await res.arrayBuffer());
  }

  async createBlobBase64(base64Content, signal) {
    const res = await this.request(
      `/repos/${this.repo}/git/blobs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: base64Content, encoding: "base64" })
      },
      signal
    );
    return (await res.json()).sha;
  }

  /**
   * Atomisk commit via Git Trees API:
   * files: Array<{ path: string, base64?: string, delete?: boolean }>
   */
  async commitTree(files, message, signal) {
    const branchInfo = await this.resolveBranchRef(signal);
    const commitRes = await this.request(`/repos/${this.repo}/git/commits/${branchInfo.sha}`, {}, signal);
    const latestCommit = await commitRes.json();

    const treeEntries = [];
    for (const item of files) {
      if (item.delete) {
        treeEntries.push({ path: item.path, mode: "100644", type: "blob", sha: null });
      } else {
        const blobSha = await this.createBlobBase64(item.base64, signal);
        treeEntries.push({ path: item.path, mode: "100644", type: "blob", sha: blobSha });
      }
    }

    const treeRes = await this.request(
      `/repos/${this.repo}/git/trees`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base_tree: latestCommit.tree.sha, tree: treeEntries })
      },
      signal
    );
    const newTree = await treeRes.json();

    const newCommitRes = await this.request(
      `/repos/${this.repo}/git/commits`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          tree: newTree.sha,
          parents: [branchInfo.sha]
        })
      },
      signal
    );
    const newCommit = await newCommitRes.json();

    await this.request(
      `/repos/${this.repo}/git/refs/${branchInfo.ref}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sha: newCommit.sha, force: false })
      },
      signal
    );

    return newCommit;
  }
}

export function bytesToBase64(bytes) {
  const chunk = 0x8000;
  let bin = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function gitBlobSha1(bytes) {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const combined = new Uint8Array(header.length + bytes.length);
  combined.set(header, 0);
  combined.set(bytes, header.length);
  const digest = await crypto.subtle.digest("SHA-1", combined);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}