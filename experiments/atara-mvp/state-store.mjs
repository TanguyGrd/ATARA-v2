import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";

// Single process, one queue per data file. Readers see only committed snapshots.
export async function openLabStore(dataFile) {
  let committed = { version: 1, agents: [], requests: [] };
  try {
    committed = JSON.parse(await readFile(dataFile, "utf8"));
    if (committed.version !== 1 || !Array.isArray(committed.agents) || !Array.isArray(committed.requests)) {
      throw new Error("Incompatible or corrupted persistence format");
    }
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }

  async function commit(draft) {
    await mkdir(dirname(dataFile), { recursive: true });
    const temporary = dataFile + "." + randomUUID() + ".tmp";
    const handle = await open(temporary, "wx", 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify(draft));
      } finally {
        await handle.close();
      }
      await rename(temporary, dataFile);
    } catch (error) {
      await unlink(temporary).catch(err => {
        if (err.code !== "ENOENT") console.error("[ATARA Lab] Temporary file cleanup failed");
      });
      throw error;
    }
    committed = draft;
  }

  let queue = Promise.resolve();
  function writeTransaction(mutate) {
    const operation = queue.then(async () => {
      const draft = structuredClone(committed);
      const result = await mutate(draft);
      await commit(draft);
      return result;
    });
    // Report failure to this caller while letting the next writer proceed.
    queue = operation.then(() => {}, () => {});
    return operation;
  }
  return { get state() { return committed; }, writeTransaction };
}
