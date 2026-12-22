const API_BASE = "https://api.github.com/repos";

const state = {
  activeSide: "left",
  localStack: [],
  localEntries: [],
  localCursor: 0,
  localSelected: new Set(),
  ghBranch: "",
  ghPath: "",
  ghEntries: [],
  ghCursor: 0,
  ghSelected: new Set(),
  editorContext: null
};

chrome.storage.local.get(["ghToken", "ghRepo", "ghBranch"], (res) => {
  if (res.ghToken) document.getElementById("ghToken").value = res.ghToken;
  if (res.ghRepo) document.getElementById("ghRepo").value = res.ghRepo;
  if (res.ghBranch) document.getElementById("ghBranch").value = res.ghBranch;
});

function setStatus(text) {
  document.getElementById("msg").textContent = text;
}

function formatSize(bytes) {
  if (bytes === undefined || bytes === null) return "<DIR>";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function getGhConfig() {
  const token = document.getElementById("ghToken").value.trim();
  const repo = document.getElementById("ghRepo").value
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/$/, "");
  const branch = document.getElementById("ghBranch").value.trim();
  const commitMsg = document.getElementById("ghCommitMsg").value.trim();
  return { token, repo, branch, commitMsg };
}

function setActiveSide(side) {
  state.activeSide = side;
  document.getElementById("leftPane").classList.toggle("active", side === "left");
  document.getElementById("rightPane").classList.toggle("active", side === "right");
  const listEl = document.getElementById(side === "left" ? "localList" : "githubList");
  listEl.focus();
}

document.getElementById("leftPane").addEventListener("click", () => setActiveSide("left"));
document.getElementById("rightPane").addEventListener("click", () => setActiveSide("right"));

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

// --- LOKAL MAPPE ---
document.getElementById("btnLocal").addEventListener("click", async () => {
  try {
    const root = await window.showDirectoryPicker({ mode: "readwrite" });
    state.localStack = [root];
    state.localSelected.clear();
    state.localCursor = 0;
    await renderLocalFiles();
    setActiveSide("left");
  } catch {
    setStatus("Valg af lokal mappe annulleret");
  }
});

async function renderLocalFiles() {
  if (!state.localStack.length) return;
  const currentDir = state.localStack[state.localStack.length - 1];
  document.getElementById("leftPath").textContent =
    "Lokal: " + state.localStack.map((h) => h.name).join("/") + "/";

  const raw = [];
  for await (const entry of currentDir.values()) raw.push(entry);
  raw.sort((a, b) =>
    a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1
  );

  const entries = [];
  if (state.localStack.length > 1) {
    entries.push({ name: "..", isDir: true, isParent: true });
  }
  for (const entry of raw) {
    let size = undefined;
    let dateStr = "";
    if (entry.kind === "file") {
      const file = await entry.getFile();
      size = file.size;
      dateStr = new Date(file.lastModified).toLocaleDateString("da-DK");
    }
    entries.push({
      name: entry.name,
      isDir: entry.kind === "directory",
      isParent: false,
      handle: entry,
      size,
      dateStr
    });
  }

  state.localEntries = entries;
  state.localCursor = Math.min(state.localCursor, Math.max(0, entries.length - 1));
  drawPane("left");
}

// --- GITHUB MAPPE ---
document.getElementById("btnGithub").addEventListener("click", async () => {
  const { token, repo, branch } = getGhConfig();
  document.getElementById("ghRepo").value = repo;
  chrome.storage.local.set({ ghToken: token, ghRepo: repo, ghBranch: branch });
  state.ghBranch = branch;
  state.ghPath = "";
  state.ghSelected.clear();
  state.ghCursor = 0;
  await renderGithubFiles();
  setActiveSide("right");
});

async function ghFetch(path, options = {}) {
  const { token, repo, branch } = getGhConfig();
  if (!token || !repo) throw new Error("Mangler token eller repo");
  const refQuery = branch ? `?ref=${encodeURIComponent(branch)}` : "";
  const url = path.startsWith("http")
    ? path
    : `${API_BASE}/${repo}/contents/${path}${refQuery}`;
  return fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github.v3+json",
      ...(options.headers || {})
    }
  });
}

async function fetchGithubDir(dirPath) {
  const res = await ghFetch(dirPath);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`GitHub ${res.status}: ${err.message || "fejl"}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [data];
}

async function renderGithubFiles() {
  const { token, repo } = getGhConfig();
  if (!token || !repo) return setStatus("Mangler token eller repo!");
  setStatus("Henter fra GitHub...");
  document.getElementById("rightPath").textContent =
    `GitHub: /${state.ghPath}${state.ghBranch ? ` @${state.ghBranch}` : ""}`;

  try {
    const raw = await fetchGithubDir(state.ghPath);
    raw.sort((a, b) =>
      a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1
    );

    const entries = [];
    if (state.ghPath !== "") {
      entries.push({ name: "..", isDir: true, isParent: true });
    }
    for (const f of raw) {
      entries.push({
        name: f.name,
        isDir: f.type === "dir",
        isParent: false,
        size: f.type === "dir" ? undefined : f.size,
        meta: f.type === "dir" ? "Mappe" : "Fil",
        data: f
      });
    }

    state.ghEntries = entries;
    state.ghCursor = Math.min(state.ghCursor, Math.max(0, entries.length - 1));
    drawPane("right");
    setStatus("Klar");
  } catch (err) {
    setStatus(err.message);
  }
}

// --- TEGNING & SELEKTION ---
function drawPane(side) {
  const isLeft = side === "left";
  const entries = isLeft ? state.localEntries : state.ghEntries;
  const cursor = isLeft ? state.localCursor : state.ghCursor;
  const selected = isLeft ? state.localSelected : state.ghSelected;
  const listEl = document.getElementById(isLeft ? "localList" : "githubList");
  listEl.innerHTML = "";

  entries.forEach((entry, idx) => {
    const row = document.createElement("div");
    const isSel = selected.has(entry.name);
    row.className =
      "file-item" +
      (entry.isDir ? " dir" : "") +
      (idx === cursor ? " cursor" : "") +
      (isSel ? " selected" : "");

    const col1 = entry.isParent ? "[..]" : entry.isDir ? `[${entry.name}]` : entry.name;
    const col2 = entry.isParent ? "<DIR>" : formatSize(entry.size);
    const col3 = entry.isParent ? "" : isLeft ? entry.dateStr || "" : entry.meta || "";
    row.innerHTML = `<span>${col1}</span><span>${col2}</span><span>${col3}</span>`;

    row.addEventListener("click", (e) => {
      e.stopPropagation();
      setActiveSide(side);
      if (e.ctrlKey || e.metaKey) {
        if (!entry.isParent) toggleSelect(side, entry.name);
      } else if (e.shiftKey) {
        selectRange(side, idx);
      } else {
        selected.clear();
        if (!entry.isParent) selected.add(entry.name);
      }
      setCursor(side, idx);
    });

    row.addEventListener("dblclick", () => {
      setActiveSide(side);
      setCursor(side, idx);
      openEntry(side, entry);
    });

    listEl.appendChild(row);
  });

  const totalCount = entries.filter((e) => !e.isParent).length;
  document.getElementById(isLeft ? "leftStatus" : "rightStatus").textContent = `${totalCount} elementer`;
  document.getElementById(isLeft ? "leftSel" : "rightSel").textContent = `${selected.size} markeret`;
}

function setCursor(side, idx) {
  const entries = side === "left" ? state.localEntries : state.ghEntries;
  const clamped = Math.max(0, Math.min(entries.length - 1, idx));
  if (side === "left") state.localCursor = clamped;
  else state.ghCursor = clamped;
  drawPane(side);
}

function toggleSelect(side, name) {
  const sel = side === "left" ? state.localSelected : state.ghSelected;
  if (sel.has(name)) sel.delete(name);
  else sel.add(name);
}

function selectRange(side, targetIdx) {
  const entries = side === "left" ? state.localEntries : state.ghEntries;
  const cursor = side === "left" ? state.localCursor : state.ghCursor;
  const sel = side === "left" ? state.localSelected : state.ghSelected;
  const [from, to] = [Math.min(cursor, targetIdx), Math.max(cursor, targetIdx)];
  for (let i = from; i <= to; i++) {
    if (!entries[i].isParent) sel.add(entries[i].name);
  }
}

async function openEntry(side, entry) {
  if (side === "left") {
    if (entry.isParent) {
      state.localStack.pop();
      state.localSelected.clear();
      await renderLocalFiles();
    } else if (entry.isDir) {
      state.localStack.push(entry.handle);
      state.localSelected.clear();
      await renderLocalFiles();
    } else {
      await viewOrEditLocalFile(entry.handle, false);
    }
  } else {
    if (entry.isParent) {
      const parts = state.ghPath.split("/");
      parts.pop();
      state.ghPath = parts.join("/");
      state.ghSelected.clear();
      await renderGithubFiles();
    } else if (entry.isDir) {
      state.ghPath = state.ghPath ? `${state.ghPath}/${entry.name}` : entry.name;
      state.ghSelected.clear();
      await renderGithubFiles();
    } else {
      await viewOrEditGithubFile(entry.data, false);
    }
  }
}

// Cursor-baseret fallback så mappe eller fil under cursoren altid virker direkte med F5/F6/F8
function getTargets(side) {
  const entries = side === "left" ? state.localEntries : state.ghEntries;
  const sel = side === "left" ? state.localSelected : state.ghSelected;
  const cursorIdx = side === "left" ? state.localCursor : state.ghCursor;

  if (sel.size > 0) {
    return entries.filter((e) => !e.isParent && sel.has(e.name));
  }
  const cur = entries[cursorIdx];
  return cur && !cur.isParent ? [cur] : [];
}

// --- F3 / F4 VIS & REDIGÉR ---
async function viewOrEditLocalFile(fileHandle, editable) {
  const file = await fileHandle.getFile();
  const text = await file.text();
  openEditor(`Lokal: ${file.name}`, text, editable, async (newText) => {
    const writable = await fileHandle.createWritable();
    await writable.write(newText);
    await writable.close();
    await renderLocalFiles();
    setStatus(`Gemte ${file.name} lokalt`);
  });
}

async function downloadGithubBytes(fileData) {
  const res = await ghFetch(fileData.path, {
    headers: { Accept: "application/vnd.github.raw" }
  });
  if (res.ok) return new Uint8Array(await res.arrayBuffer());
  const blobRes = await fetch(fileData.download_url);
  return new Uint8Array(await blobRes.arrayBuffer());
}

async function viewOrEditGithubFile(fileData, editable) {
  const bytes = await downloadGithubBytes(fileData);
  const text = new TextDecoder("utf-8").decode(bytes);
  openEditor(`GitHub: ${fileData.path}`, text, editable, async (newText) => {
    const base64 = bytesToBase64(new TextEncoder().encode(newText));
    await putGithubFile(fileData.path, base64, fileData.sha, `Opdater ${fileData.path}`);
    await renderGithubFiles();
    setStatus(`Gemte ${fileData.path} på GitHub`);
  });
}

function openEditor(title, content, editable, onSave) {
  const dlg = document.getElementById("editorDialog");
  const area = document.getElementById("editorArea");
  document.getElementById("editorTitle").textContent = title;
  area.value = content;
  area.readOnly = !editable;
  document.getElementById("btnSaveEditor").style.display = editable ? "inline-block" : "none";
  state.editorContext = onSave;
  dlg.showModal();
}

document.getElementById("btnSaveEditor").addEventListener("click", async () => {
  if (state.editorContext) {
    await state.editorContext(document.getElementById("editorArea").value);
  }
  document.getElementById("editorDialog").close();
});
document.getElementById("btnCloseEditor").addEventListener("click", () => {
  document.getElementById("editorDialog").close();
});

// --- GITHUB API HJÆLPERE ---
async function putGithubFile(repoPath, base64Content, sha, defaultMsg) {
  const { token, repo, branch, commitMsg } = getGhConfig();
  const body = {
    message: commitMsg || defaultMsg,
    content: base64Content
  };
  if (branch) body.branch = branch;
  if (sha) body.sha = sha;

  const res = await fetch(`${API_BASE}/${repo}/contents/${repoPath}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/vnd.github.v3+json"
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`PUT ${repoPath} fejlede (${res.status}): ${err.message || ""}`);
  }
}

async function getGithubShaIfExists(repoPath) {
  const res = await ghFetch(repoPath);
  if (!res.ok) return null;
  const json = await res.json();
  return json && json.sha ? json.sha : null;
}

async function deleteGithubFilePath(repoPath, sha, defaultMsg) {
  const { token, repo, branch, commitMsg } = getGhConfig();
  const body = {
    message: commitMsg || defaultMsg,
    sha
  };
  if (branch) body.branch = branch;

  const res = await fetch(`${API_BASE}/${repo}/contents/${repoPath}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/vnd.github.v3+json"
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`DELETE ${repoPath} fejlede (${res.status}): ${err.message || ""}`);
  }
}

// --- REKURSIV KOPI / FLYT ---
async function copyLocalEntryToGithub(entry, destGhPath) {
  const targetPath = destGhPath ? `${destGhPath}/${entry.name}` : entry.name;
  if (entry.kind === "file") {
    const file = await entry.getFile();
    const b64 = bytesToBase64(await file.arrayBuffer());
    const sha = await getGithubShaIfExists(targetPath);
    await putGithubFile(targetPath, b64, sha, `Tilføj ${targetPath}`);
  } else if (entry.kind === "directory") {
    for await (const child of entry.values()) {
      await copyLocalEntryToGithub(child, targetPath);
    }
  }
}

async function copyGithubEntryToLocal(item, destDirHandle) {
  if (item.type === "file") {
    const bytes = await downloadGithubBytes(item);
    const fh = await destDirHandle.getFileHandle(item.name, { create: true });
    const w = await fh.createWritable();
    await w.write(bytes);
    await w.close();
  } else if (item.type === "dir") {
    const subDir = await destDirHandle.getDirectoryHandle(item.name, { create: true });
    const children = await fetchGithubDir(item.path);
    for (const child of children) {
      await copyGithubEntryToLocal(child, subDir);
    }
  }
}

async function handleTransfer(move) {
  const targets = getTargets(state.activeSide);
  if (!targets.length) return setStatus("Ingen elementer under cursor eller markeret");

  const dirNames = targets.filter((t) => t.isDir).map((t) => t.name);
  if (dirNames.length > 0) {
    const dirLabel = state.activeSide === "left" ? "Lokal → GitHub" : "GitHub → Lokal";
    const ok = confirm(
      `${move ? "Flyt" : "Kopier"} hele mappe(r) (${dirLabel}): ${dirNames.join(", ")}?`
    );
    if (!ok) return setStatus("Annulleret");
  }

  try {
    if (state.activeSide === "left") {
      const { token, repo } = getGhConfig();
      if (!token || !repo) return setStatus("Forbind GitHub først!");
      const parentDir = state.localStack[state.localStack.length - 1];

      for (const t of targets) {
        setStatus(`${move ? "Flytter" : "Kopierer"} ${t.name} → GitHub...`);
        await copyLocalEntryToGithub(t.handle, state.ghPath);
        if (move) await parentDir.removeEntry(t.name, { recursive: true });
      }
    } else {
      if (!state.localStack.length) return setStatus("Vælg lokal mappe først!");
      const destDir = state.localStack[state.localStack.length - 1];

      for (const t of targets) {
        setStatus(`${move ? "Flytter" : "Kopierer"} ${t.name} → Lokal...`);
        await copyGithubEntryToLocal(t.data, destDir);
        if (move) await deleteGithubEntryRecursive(t.data);
      }
    }

    state.localSelected.clear();
    state.ghSelected.clear();
    if (state.localStack.length) await renderLocalFiles();
    await renderGithubFiles();
    setStatus(move ? "Flytning fuldført" : "Kopiering fuldført");
  } catch (err) {
    setStatus(err.message);
  }
}

// --- F7 NY MAPPE ---
async function handleMkdir() {
  const name = prompt("Navn på ny mappe:");
  if (!name) return;

  try {
    if (state.activeSide === "left") {
      if (!state.localStack.length) return setStatus("Vælg lokal mappe først!");
      await state.localStack[state.localStack.length - 1].getDirectoryHandle(name, { create: true });
      await renderLocalFiles();
    } else {
      const keepPath = state.ghPath ? `${state.ghPath}/${name}/.gitkeep` : `${name}/.gitkeep`;
      await putGithubFile(keepPath, btoa(""), null, `Opret mappe ${name}`);
      await renderGithubFiles();
    }
    setStatus(`Oprettede mappe ${name}`);
  } catch (err) {
    setStatus(err.message);
  }
}

// --- F8 SLET ---
async function deleteGithubEntryRecursive(item) {
  if (item.type === "file") {
    await deleteGithubFilePath(item.path, item.sha, `Slet ${item.path}`);
  } else if (item.type === "dir") {
    const children = await fetchGithubDir(item.path);
    for (const child of children) {
      await deleteGithubEntryRecursive(child);
    }
  }
}

async function handleDelete() {
  const targets = getTargets(state.activeSide);
  if (!targets.length) return setStatus("Ingen elementer under cursor eller markeret");
  const names = targets.map((t) => t.name).join(", ");
  if (!confirm(`Slet permanent (${state.activeSide === "left" ? "LOKAL" : "GITHUB"}): ${names}?`)) return;

  try {
    if (state.activeSide === "left") {
      const parentDir = state.localStack[state.localStack.length - 1];
      for (const t of targets) {
        setStatus(`Sletter lokalt: ${t.name}...`);
        await parentDir.removeEntry(t.name, { recursive: true });
      }
      state.localSelected.clear();
      await renderLocalFiles();
    } else {
      for (const t of targets) {
        setStatus(`Sletter på GitHub: ${t.name}...`);
        await deleteGithubEntryRecursive(t.data);
      }
      state.ghSelected.clear();
      await renderGithubFiles();
    }
    setStatus("Sletning fuldført");
  } catch (err) {
    setStatus(err.message);
  }
}

// --- KNAPPER & TASTATUR ---
document.getElementById("keyTab").addEventListener("click", () =>
  setActiveSide(state.activeSide === "left" ? "right" : "left")
);
document.getElementById("keyF3").addEventListener("click", () => {
  const [t] = getTargets(state.activeSide);
  if (!t || t.isDir) return setStatus("Vælg en fil til F3");
  state.activeSide === "left" ? viewOrEditLocalFile(t.handle, false) : viewOrEditGithubFile(t.data, false);
});
document.getElementById("keyF4").addEventListener("click", () => {
  const [t] = getTargets(state.activeSide);
  if (!t || t.isDir) return setStatus("Vælg en fil til F4");
  state.activeSide === "left" ? viewOrEditLocalFile(t.handle, true) : viewOrEditGithubFile(t.data, true);
});
document.getElementById("keyF5").addEventListener("click", () => handleTransfer(false));
document.getElementById("keyF6").addEventListener("click", () => handleTransfer(true));
document.getElementById("keyF7").addEventListener("click", handleMkdir);
document.getElementById("keyF8").addEventListener("click", handleDelete);

window.addEventListener("keydown", async (e) => {
  if (document.getElementById("editorDialog").open) return;
  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;

  const side = state.activeSide;
  const entries = side === "left" ? state.localEntries : state.ghEntries;
  const cursor = side === "left" ? state.localCursor : state.ghCursor;

  if (e.key === "Tab") {
    e.preventDefault();
    setActiveSide(side === "left" ? "right" : "left");
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    setCursor(side, cursor + 1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    setCursor(side, cursor - 1);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (entries[cursor]) await openEntry(side, entries[cursor]);
  } else if (e.key === "Backspace") {
    e.preventDefault();
    const parent = entries.find((x) => x.isParent);
    if (parent) await openEntry(side, parent);
  } else if (e.key === " " || e.key === "Insert") {
    e.preventDefault();
    const entry = entries[cursor];
    if (entry && !entry.isParent) {
      toggleSelect(side, entry.name);
      setCursor(side, cursor + (e.key === "Insert" ? 1 : 0));
    }
  } else if (e.key === "F3") {
    e.preventDefault();
    document.getElementById("keyF3").click();
  } else if (e.key === "F4") {
    e.preventDefault();
    document.getElementById("keyF4").click();
  } else if (e.key === "F5") {
    e.preventDefault();
    await handleTransfer(false);
  } else if (e.key === "F6") {
    e.preventDefault();
    await handleTransfer(true);
  } else if (e.key === "F7") {
    e.preventDefault();
    await handleMkdir();
  } else if (e.key === "F8") {
    e.preventDefault();
    await handleDelete();
  }
});