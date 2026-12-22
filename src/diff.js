import { gitBlobSha1 } from "./github-api.js";
import { collectLocalFilesRecursive } from "./local-fs.js";

export async function computeLocalVsGithubDiff(localDir, ghPrefix, ghClient, signal) {
  const localFiles = await collectLocalFilesRecursive(localDir);
  const tree = await ghClient.getTreeRecursive("HEAD", signal);

  const prefix = ghPrefix ? `${ghPrefix.replace(/^\/+|\/+$/g, "")}/` : "";
  const ghMap = new Map();
  for (const node of tree) {
    if (node.type !== "blob") continue;
    if (prefix && !node.path.startsWith(prefix)) continue;
    const rel = prefix ? node.path.slice(prefix.length) : node.path;
    ghMap.set(rel, node.sha);
  }

  const localMap = new Map();
  for (const lf of localFiles) {
    const sha = await gitBlobSha1(lf.bytes);
    localMap.set(lf.path, { ...lf, sha });
  }

  const rows = [];
  for (const [rel, lf] of localMap.entries()) {
    const ghSha = ghMap.get(rel);
    if (!ghSha) rows.push({ status: "added", path: rel, local: lf });
    else if (ghSha !== lf.sha) rows.push({ status: "modified", path: rel, local: lf, ghSha });
    else rows.push({ status: "unchanged", path: rel, local: lf, ghSha });
  }
  for (const [rel, ghSha] of ghMap.entries()) {
    if (!localMap.has(rel)) rows.push({ status: "deleted_local", path: rel, ghSha });
  }

  rows.sort((a, b) => a.path.localeCompare(b.path));
  return rows;
}