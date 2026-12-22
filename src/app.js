import { GitHubClient, bytesToBase64 } from "./github-api.js";
import { collectLocalFilesRecursive, loadRootHandle, saveRootHandle, writeLocalFile } from "./local-fs.js";
import { computeLocalVsGithubDiff } from "./diff.js";

const state = {
  activeSide: "left",
  filter: "",
  sort: { left: { key: "name", dir: 1 }, right: { key: "name", dir: 1 } },
  localStack: [],
  localEntries: [],
  localCursor: 0,
  localSelected: new Set(),
  ghClient: null,
  ghPath: "",
  ghEntries: [],
  ghCursor: 0,
  ghSelected: new Set(),
  editorSaveFn: null,
  abortController: null,
  lastDiff: []
};

const els = {
  ghToken: document.getElementById("ghToken"),
  ghRepo: document.getElementById("ghRepo"),
  ghBranch: document.getElementById("ghBranch"),
  ghCommitMsg: document.getElementById("ghCommitMsg"),
  filterInput: document.getElementById("filterInput"),
  globalStatus: document.getElementById("globalStatus"),
  progressText: document.getElementById("progressText"),
  btnCancel: document.getElementById("btnCancel"),
  logList: document.getElementById("logList"),
  viewerDialog: document.getElementById("viewerDialog"),
  viewerTitle: document.getElementById("viewerTitle"),
  viewerArea: document.getElementById("viewerArea"),
  lineNumbers: document.getElementById("lineNumbers"),
  btnSaveFile: document.getElementById("btnSaveFile"),
  diffDialog: document.getElementById("diffDialog"),
  diffSummary: document.getElementById("diffSummary"),
  diffList: document.getElementById("diffList")
};

function log(text, level = "") {
  const line = document.createElement("div");
  line.className = `log-line ${level}`;
  line.textContent = `[${new Date().toLocaleTimeString("da-DK")}] ${text}`;
  els.logList.appendChild(line);
  els.logList.scrollTop = els.logList.scrollHeight;
}

function setStatus(text, progress = "") {
  els.globalStatus.textContent = text;
  els.progressText.textContent = progress;
}

function formatSize(bytes) {
  if (bytes === undefined || bytes === null) return "<DIR>";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function matchesFilter(name) {
  const raw = state.filter.trim();
  if (!raw) return true;
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  for (const p of parts) {
    if (p.startsWith("!")) {
      const rx = globToRegex(p.slice(1));
      if (rx.test(name)) return false;
    }
  }
  const positives = parts.filter((p) => !p.startsWith("!"));
  if (!positives.length) return true;
  return positives.some((p) => globToRegex(p).test(name));
}

function globToRegex(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

function runWithAbort(fn) {
  state.abortController = new AbortController();
  els.btnCancel.disabled = false;
  return fn(state.abortController.signal).finally(() => {
    state.abortController = null;
    els.btnCancel.disabled = true;
    setStatus("Klar", "");
  });
}

els.btnCancel.addEventListener("click", () => {
  if (state.abortController) {
    state.abortController.abort();
    log("Operation afbrudt af bruger.", "err");
  }
});

// --- INIT ---
chrome.storage.local.get(["ghToken", "ghRepo", "ghBranch"], async (res) => {
  if (res.ghToken) els.ghToken.value = res.ghToken;
  if (res.ghRepo) els.ghRepo.value = res.ghRepo;
  if (res.ghBranch) els.ghBranch.value = res.ghBranch;

  const root = await loadRootHandle();
  if (root && (await root.queryPermission({ mode: "readwrite" })) === "granted") {
    state.localStack = [root];
    await renderLocal();
  }
  if (res.ghToken && res.ghRepo) {
    await connectGithub(false);
  }
});

// --- LOKAL ---
document.getElementById("btnLocal").addEventListener("click", async () => {
  try {
    const root = await window.showDirectoryPicker({ mode: "readwrite" });
    state.localStack = [root];
    state.localSelected.clear();
    state.localCursor = 0;
    await saveRootHandle(root);
    await renderLocal();
    setActiveSide("left");
  } catch {
    setStatus("Mappevalg annulleret");
  }
});

async function renderLocal() {
  if (!state.localStack.length) return;
  const dir = state.localStack[state.localStack.length - 1];
  document.getElementById("leftPath").textContent = "Lokal: " + state.localStack.map((h) => h.name).join("/") + "/";

  const entries = [];
  if (state.localStack.length > 1) entries.push({ name: "..", isDir: true, isParent: true });

  for await (const entry of dir.values()) {
    if (entry.kind === "file") {
      const file = await entry.getFile();
      entries.push({ name: entry.name, isDir: false, isParent: false, handle: entry, size: file.size, date: file.lastModified });
    } else {
      entries.push({ name: entry.name, isDir: true, isParent: false, handle: entry, size: undefined, date: 0 });
    }
  }

  state.localEntries = sortEntries(entries, state.sort.left);
  drawPane("left");
}

// --- GITHUB ---
document.getElementById("btnConnect").addEventListener("click", () => connectGithub(true));

async function connectGithub(saveCreds) {
  const token = els.ghToken.value.trim();
  const repo = els.ghRepo.value.trim();
  const branch = els.ghBranch.value.trim();
  if (!token || !repo) return setStatus("Mangler token eller repo");

  if (saveCreds) chrome.storage.local.set({ ghToken: token, ghRepo: repo, ghBranch: branch });
  state.ghClient = new GitHubClient(token, repo, branch);
  state.ghPath = "";
  state.ghSelected.clear();
  state.ghCursor = 0;
  await renderGithub();
  setActiveSide("right");
}

async function renderGithub() {
  if (!state.ghClient) return;
  setStatus("Henter GitHub...");
  try {
    const raw = await runWithAbort((sig) => state.ghClient.listContents(state.ghPath, sig));
    const entries = [];
    if (state.ghPath) entries.push({ name: "..", isDir: true, isParent: true });
    for (const f of raw) {
      entries.push({
        name: f.name,
        isDir: f.type === "dir",
        isParent: false,
        size: f.type === "dir" ? undefined : f.size,
        typeLabel: f.type === "dir" ? "Mappe" : "Fil",
        data: f
      });
    }
    state.ghEntries = sortEntries(entries, state.sort.right);
    document.getElementById("rightPath").textContent =
      `GitHub: /${state.ghPath}${state.ghClient.branch ? ` @${state.ghClient.branch}` : ""}`;
    drawPane("right");
    log(`Indlæste GitHub /${state.ghPath}`);
  } catch (err) {
    if (err.name !== "AbortError") {
      setStatus("GitHub-fejl");
      log(err.message, "err");
    }
  }
}

function sortEntries(entries, sortSpec) {
  const parent = entries.filter((e) => e.isParent);
  const rest = entries.filter((e) => !e.isParent && (e.isDir || matchesFilter(e.name)));
  rest.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    let cmp = 0;
    if (sortSpec.key === "size") cmp = (a.size ?? -1) - (b.size ?? -1);
    else if (sortSpec.key === "date") cmp = (a.date ?? 0) - (b.date ?? 0);
    else cmp = a.name.localeCompare(b.name);
    return cmp * sortSpec.dir;
  });
  return [...parent, ...rest];
}

// --- RENDERING ---
function drawPane(side) {
  const isLeft = side === "left";
  const entries = isLeft ? state.localEntries : state.ghEntries;
  const cursor = isLeft ? (state.localCursor = clamp(state.localCursor, 0, entries.length - 1)) : (state.ghCursor = clamp(state.ghCursor, 0, entries.length - 1));
  const selected = isLeft ? state.localSelected : state.ghSelected;
  const listEl = document.getElementById(isLeft ? "localList" : "githubList");
  listEl.innerHTML = "";

  entries.forEach((entry, idx) => {
    const row = document.createElement("div");
    row.className = "row" + (entry.isDir ? " dir" : "") + (idx === cursor ? " cursor" : "") + (selected.has(entry.name) ? " selected" : "");

    const nameSpan = document.createElement("span");
    nameSpan.className = "name";
    nameSpan.textContent = entry.isParent ? "[..]" : entry.isDir ? `[${entry.name}]` : entry.name;

    const sizeSpan = document.createElement("span");
    sizeSpan.textContent = entry.isParent ? "<DIR>" : formatSize(entry.size);

    const metaSpan = document.createElement("span");
    metaSpan.textContent = entry.isParent ? "" : isLeft ? (entry.date ? new Date(entry.date).toLocaleDateString("da-DK") : "") : entry.typeLabel;

    row.append(nameSpan, sizeSpan, metaSpan);
    row.addEventListener("click", (e) => {
      e.stopPropagation();
      setActiveSide(side);
      if ((e.ctrlKey || e.metaKey) && !entry.isParent) toggleSelect(side, entry.name);
      else if (e.shiftKey) selectRange(side, idx);
      else {
        selected.clear();
        if (!entry.isParent) selected.add(entry.name);
      }
      setCursor(side, idx);
    });
    row.addEventListener("dblclick", () => {
      setActiveSide(side);
      openEntry(side, entry);
    });
    listEl.appendChild(row);
  });

  const nonParent = entries.filter((e) => !e.isParent).length;
  document.getElementById(isLeft ? "leftCount" : "rightCount").textContent = `${nonParent} elementer`;
  document.getElementById(isLeft ? "leftSelected" : "rightSelected").textContent = `${selected.size} markeret`;
}

function clamp(v, min, max) { return max < min ? 0 : Math.max(min, Math.min(max, v)); }

function setActiveSide(side) {
  state.activeSide = side;
  document.getElementById("leftPane").classList.toggle("active", side === "left");
  document.getElementById("rightPane").classList.toggle("active", side === "right");
  document.getElementById(side === "left" ? "localList" : "githubList").focus();
}

function setCursor(side, idx) {
  const entries = side === "left" ? state.localEntries : state.ghEntries;
  const clamped = clamp(idx, 0, entries.length - 1);
  if (side === "left") state.localCursor = clamped;
  else state.ghCursor = clamped;
  drawPane(side);
}

function toggleSelect(side, name) {
  const sel = side === "left" ? state.localSelected : state.ghSelected;
  sel.has(name) ? sel.delete(name) : sel.add(name);
}

function selectRange(side, targetIdx) {
  const entries = side === "left" ? state.localEntries : state.ghEntries;
  const sel = side === "left" ? state.localSelected : state.ghSelected;
  const cur = side === "left" ? state.localCursor : state.ghCursor;
  const [from, to] = [Math.min(cur, targetIdx), Math.max(cur, targetIdx)];
  for (let i = from; i <= to; i++) if (!entries[i].isParent) sel.add(entries[i].name);
}

function getTargets(side) {
  const entries = side === "left" ? state.localEntries : state.ghEntries;
  const sel = side === "left" ? state.localSelected : state.ghSelected;
  const curIdx = side === "left" ? state.localCursor : state.ghCursor;
  if (sel.size > 0) return entries.filter((e) => !e.isParent && sel.has(e.name));
  const cur = entries[curIdx];
  return cur && !cur.isParent ? [cur] : [];
}

// --- NAVIGATION & F3/F4 ---
async function openEntry(side, entry) {
  if (side === "left") {
    if (entry.isParent) { state.localStack.pop(); state.localSelected.clear(); await renderLocal(); }
    else if (entry.isDir) { state.localStack.push(entry.handle); state.localSelected.clear(); await renderLocal(); }
    else await openViewerLocal(entry.handle, false);
  } else {
    if (entry.isParent) { const p = state.ghPath.split("/"); p.pop(); state.ghPath = p.join("/"); state.ghSelected.clear(); await renderGithub(); }
    else if (entry.isDir) { state.ghPath = state.ghPath ? `${state.ghPath}/${entry.name}` : entry.name; state.ghSelected.clear(); await renderGithub(); }
    else await openViewerGithub(entry.data, false);
  }
}

async function openViewerLocal(handle, editable) {
  const file = await handle.getFile();
  const text = await file.text();
  showViewer(`Lokal: ${file.name}`, text, editable, async (newText) => {
    const w = await handle.createWritable();
    await w.write(newText);
    await w.close();
    await renderLocal();
    log(`Gemte lokalt: ${file.name}`, "ok");
  });
}

async function openViewerGithub(fileData, editable) {
  const bytes = await runWithAbort((sig) => state.ghClient.getFileBytes(fileData.path, sig));
  const text = new TextDecoder().decode(bytes);
  showViewer(`GitHub: ${fileData.path}`, text, editable, async (newText) => {
    const b64 = bytesToBase64(new TextEncoder().encode(newText));
    const msg = els.ghCommitMsg.value.trim() || `Opdater ${fileData.path}`;
    await runWithAbort((sig) => state.ghClient.commitTree([{ path: fileData.path, base64: b64 }], msg, sig));
    await renderGithub();
    log(`Commit: ${msg}`, "ok");
  });
}

function showViewer(title, text, editable, onSave) {
  els.viewerTitle.textContent = title;
  els.viewerArea.value = text;
  els.viewerArea.readOnly = !editable;
  els.btnSaveFile.style.display = editable ? "inline-block" : "none";
  state.editorSaveFn = onSave;
  updateLineNumbers();
  els.viewerDialog.showModal();
}

function updateLineNumbers() {
  const count = els.viewerArea.value.split("\n").length;
  els.lineNumbers.textContent = Array.from({ length: count }, (_, i) => i + 1).join("\n");
}
els.viewerArea.addEventListener("input", updateLineNumbers);
els.viewerArea.addEventListener("scroll", () => { els.lineNumbers.scrollTop = els.viewerArea.scrollTop; });
document.getElementById("btnCloseViewer").addEventListener("click", () => els.viewerDialog.close());
els.btnSaveFile.addEventListener("click", async () => {
  if (state.editorSaveFn) await state.editorSaveFn(els.viewerArea.value);
  els.viewerDialog.close();
});

// --- F5 / F6 ATOMISK OVERFØRSEL ---
async function transfer(move) {
  const targets = getTargets(state.activeSide);
  if (!targets.length) return setStatus("Ingen fil eller mappe under cursor");

  const label = targets.map((t) => (t.isDir ? `[${t.name}]` : t.name)).join(", ");
  if (!confirm(`${move ? "Flyt" : "Kopier"} ${label}?`)) return;

  try {
    await runWithAbort(async (sig) => {
      if (state.activeSide === "left") {
        if (!state.ghClient) throw new Error("Forbind GitHub først.");
        const parentDir = state.localStack[state.localStack.length - 1];
        const payload = [];

        for (const t of targets) {
          const destPrefix = state.ghPath ? `${state.ghPath}/${t.name}` : t.name;
          if (t.isDir) {
            const files = await collectLocalFilesRecursive(t.handle, destPrefix);
            for (const f of files) payload.push({ path: f.path, base64: bytesToBase64(f.bytes) });
          } else {
            const file = await t.handle.getFile();
            const bytes = new Uint8Array(await file.arrayBuffer());
            payload.push({ path: destPrefix, base64: bytesToBase64(bytes) });
          }
        }

        setStatus(`Uploader ${payload.length} filer i 1 commit...`, `0/${payload.length}`);
        const msg = els.ghCommitMsg.value.trim() || `${move ? "Flyt" : "Kopier"} ${label} via GitHub Commander Pro`;
        await state.ghClient.commitTree(payload, msg, sig);
        log(`Commit fuldført (${payload.length} filer): ${msg}`, "ok");

        if (move) {
          for (const t of targets) await parentDir.removeEntry(t.name, { recursive: true });
          log(`Slettede lokalt efter flyt: ${label}`, "ok");
        }
      } else {
        const destRoot = state.localStack[state.localStack.length - 1];
        if (!destRoot) throw new Error("Vælg en lokal mappe først.");

        const tree = await state.ghClient.getTreeRecursive("HEAD", sig);
        const downloads = [];
        for (const t of targets) {
          if (t.isDir) {
            const prefix = `${t.data.path}/`;
            for (const node of tree) {
              if (node.type === "blob" && node.path.startsWith(prefix)) {
                downloads.push({ repoPath: node.path, relPath: node.path.slice(state.ghPath ? state.ghPath.length + 1 : 0) });
              }
            }
          } else {
            downloads.push({ repoPath: t.data.path, relPath: t.data.name });
          }
        }

        for (let i = 0; i < downloads.length; i++) {
          sig.throwIfAborted();
          setStatus(`Downloader ${downloads[i].relPath}`, `${i + 1}/${downloads.length}`);
          const bytes = await state.ghClient.getFileBytes(downloads[i].repoPath, sig);
          await writeLocalFile(destRoot, downloads[i].relPath, bytes);
        }

        if (move) {
          const deletes = downloads.map((d) => ({ path: d.repoPath, delete: true }));
          const msg = els.ghCommitMsg.value.trim() || `Flyt fra GitHub: ${label}`;
          await state.ghClient.commitTree(deletes, msg, sig);
        }
        log(`Downloadet ${downloads.length} filer til lokal mappe.`, "ok");
      }
    });

    state.localSelected.clear();
    state.ghSelected.clear();
    await renderLocal();
    await renderGithub();
  } catch (err) {
    if (err.name !== "AbortError") log(err.message, "err");
  }
}

// --- F7 NY MAPPE ---
async function mkdir() {
  const name = prompt("Navn på ny mappe:");
  if (!name) return;
  try {
    if (state.activeSide === "left") {
      await state.localStack[state.localStack.length - 1].getDirectoryHandle(name, { create: true });
      await renderLocal();
    } else {
      const keepPath = state.ghPath ? `${state.ghPath}/${name}/.gitkeep` : `${name}/.gitkeep`;
      await runWithAbort((sig) => state.ghClient.commitTree([{ path: keepPath, base64: "" }], `Opret mappe ${name}`, sig));
      await renderGithub();
    }
    log(`Oprettede mappe: ${name}`, "ok");
  } catch (err) {
    log(err.message, "err");
  }
}

// --- F8 SLET ---
async function deleteTargets() {
  const targets = getTargets(state.activeSide);
  if (!targets.length) return;
  const label = targets.map((t) => t.name).join(", ");
  if (!confirm(`Slet permanent (${state.activeSide === "left" ? "LOKAL" : "GITHUB"}): ${label}?`)) return;

  try {
    await runWithAbort(async (sig) => {
      if (state.activeSide === "left") {
        const parentDir = state.localStack[state.localStack.length - 1];
        for (const t of targets) await parentDir.removeEntry(t.name, { recursive: true });
        state.localSelected.clear();
        await renderLocal();
      } else {
        const tree = await state.ghClient.getTreeRecursive("HEAD", sig);
        const deletes = [];
        for (const t of targets) {
          if (t.isDir) {
            const prefix = `${t.data.path}/`;
            for (const node of tree) if (node.type === "blob" && node.path.startsWith(prefix)) deletes.push({ path: node.path, delete: true });
          } else {
            deletes.push({ path: t.data.path, delete: true });
          }
        }
        const msg = els.ghCommitMsg.value.trim() || `Slet ${label}`;
        await state.ghClient.commitTree(deletes, msg, sig);
        state.ghSelected.clear();
        await renderGithub();
      }
      log(`Slettede: ${label}`, "ok");
    });
  } catch (err) {
    if (err.name !== "AbortError") log(err.message, "err");
  }
}

// --- SYNC / DIFF ---
document.getElementById("btnCompare").addEventListener("click", async () => {
  if (!state.localStack.length || !state.ghClient) return setStatus("Vælg både lokal mappe og GitHub");
  try {
    const rows = await runWithAbort((sig) =>
      computeLocalVsGithubDiff(state.localStack[state.localStack.length - 1], state.ghPath, state.ghClient, sig)
    );
    state.lastDiff = rows;
    const added = rows.filter((r) => r.status === "added").length;
    const mod = rows.filter((r) => r.status === "modified").length;
    const del = rows.filter((r) => r.status === "deleted_local").length;
    els.diffSummary.innerHTML = `<span class="tag-add">Ny: ${added}</span><span class="tag-mod">Ændret: ${mod}</span><span class="tag-del">Kun på GitHub: ${del}</span>`;
    els.diffList.innerHTML = rows
      .filter((r) => r.status !== "unchanged")
      .map((r) => `<div class="diff-row"><span class="tag-${r.status === "added" ? "add" : r.status === "modified" ? "mod" : "del"}">${r.status.toUpperCase()}</span><span>${r.path}</span></div>`)
      .join("");
    els.diffDialog.showModal();
  } catch (err) {
    if (err.name !== "AbortError") log(err.message, "err");
  }
});

document.getElementById("btnCloseDiff").addEventListener("click", () => els.diffDialog.close());
document.getElementById("btnPushDiff").addEventListener("click", async () => {
  const changes = state.lastDiff.filter((r) => r.status === "added" || r.status === "modified");
  if (!changes.length) return;
  const prefix = state.ghPath ? `${state.ghPath}/` : "";
  const payload = changes.map((c) => ({ path: `${prefix}${c.path}`, base64: bytesToBase64(c.local.bytes) }));
  await runWithAbort((sig) => state.ghClient.commitTree(payload, els.ghCommitMsg.value.trim() || `Sync ${payload.length} filer`, sig));
  els.diffDialog.close();
  await renderGithub();
  log(`Synced ${payload.length} filer til GitHub i 1 commit.`, "ok");
});

// --- EVENTS & TASTATUR ---
document.getElementById("leftPane").addEventListener("click", () => setActiveSide("left"));
document.getElementById("rightPane").addEventListener("click", () => setActiveSide("right"));
document.getElementById("btnRefresh").addEventListener("click", () => { renderLocal(); renderGithub(); });
document.getElementById("btnClearLog").addEventListener("click", () => { els.logList.innerHTML = ""; });

els.filterInput.addEventListener("input", () => {
  state.filter = els.filterInput.value;
  drawPane("left");
  drawPane("right");
});

document.querySelectorAll(".col-headers button").forEach((btn) => {
  btn.addEventListener("click", () => {
    const side = btn.parentElement.dataset.side;
    const key = btn.dataset.sort;
    const spec = state.sort[side];
    spec.dir = spec.key === key ? -spec.dir : 1;
    spec.key = key;
    side === "left" ? renderLocal() : renderGithub();
  });
});

document.querySelectorAll(".fkey-bar button").forEach((btn) => {
  btn.addEventListener("click", () => triggerKey(btn.dataset.key));
});

window.addEventListener("keydown", async (e) => {
  if (els.viewerDialog.open || els.diffDialog.open) return;
  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;

  const side = state.activeSide;
  const entries = side === "left" ? state.localEntries : state.ghEntries;
  const cursor = side === "left" ? state.localCursor : state.ghCursor;

  if (e.key === "ArrowDown") { e.preventDefault(); setCursor(side, cursor + 1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); setCursor(side, cursor - 1); }
  else if (e.key === "Enter") { e.preventDefault(); if (entries[cursor]) await openEntry(side, entries[cursor]); }
  else if (e.key === "Backspace") { e.preventDefault(); const p = entries.find((x) => x.isParent); if (p) await openEntry(side, p); }
  else if (e.key === " " || e.key === "Insert") {
    e.preventDefault();
    const entry = entries[cursor];
    if (entry && !entry.isParent) { toggleSelect(side, entry.name); setCursor(side, cursor + (e.key === "Insert" ? 1 : 0)); }
  } else if (["Tab", "F3", "F4", "F5", "F6", "F7", "F8"].includes(e.key)) {
    e.preventDefault();
    await triggerKey(e.key);
  }
});

async function triggerKey(key) {
  const side = state.activeSide;
  const [target] = getTargets(side);
  if (key === "Tab") setActiveSide(side === "left" ? "right" : "left");
  else if (key === "F3" && target && !target.isDir) side === "left" ? await openViewerLocal(target.handle, false) : await openViewerGithub(target.data, false);
  else if (key === "F4" && target && !target.isDir) side === "left" ? await openViewerLocal(target.handle, true) : await openViewerGithub(target.data, true);
  else if (key === "F5") await transfer(false);
  else if (key === "F6") await transfer(true);
  else if (key === "F7") await mkdir();
  else if (key === "F8") await deleteTargets();
}