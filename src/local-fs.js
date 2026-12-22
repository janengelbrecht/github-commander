const DB_NAME = "gh_commander_fs";
const STORE = "handles";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRootHandle(handle) {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(handle, "root");
  } catch {
    // Ignorer hvis IndexedDB ikke tillader handle-lagring
  }
}

export async function loadRootHandle() {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get("root");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function collectLocalFilesRecursive(dirHandle, prefix = "", onFile) {
  const out = [];
  for await (const entry of dirHandle.values()) {
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === "file") {
      const file = await entry.getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const item = { path: relPath, name: entry.name, bytes, size: file.size, handle: entry };
      out.push(item);
      if (onFile) onFile(item);
    } else if (entry.kind === "directory") {
      out.push(...(await collectLocalFilesRecursive(entry, relPath, onFile)));
    }
  }
  return out;
}

export async function writeLocalFile(rootDirHandle, relPath, bytes) {
  const parts = relPath.split("/").filter(Boolean);
  const fileName = parts.pop();
  let dir = rootDirHandle;
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create: true });
  }
  const fh = await dir.getFileHandle(fileName, { create: true });
  const w = await fh.createWritable();
  await w.write(bytes);
  await w.close();
}