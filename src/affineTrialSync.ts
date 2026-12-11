import { db } from "./db";
import { cloud } from "./sync";

type BinaryDoc = { docId: string; bin: Uint8Array };
type BinaryBlob = { key: string; mime: string; data: Uint8Array };
export type AffineStorage = {
  doc: { storage: {
    getDoc(id: string): Promise<BinaryDoc | null>;
    getDocTimestamps(): Promise<Record<string, Date>>;
    pushDocUpdate(update: BinaryDoc, origin: string): Promise<unknown>;
    subscribeDocUpdate(callback: (update: BinaryDoc, origin?: string) => void): () => void;
  }; waitForDocLoaded(id:string, signal?:AbortSignal): Promise<void>; waitForUpdated(): Promise<void> };
  blob: { storage: {
    list(): Promise<{ key: string }[]>;
    get(key: string): Promise<BinaryBlob | null>;
    set(value: BinaryBlob): Promise<void>;
  } };
};
const encode = (id: string) => btoa(String.fromCharCode(...new TextEncoder().encode(id))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const decode = (id: string) => new TextDecoder().decode(Uint8Array.from(atob(id.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0)));
async function hash(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
}

/** Content-addressed Yjs states merge on download, including concurrent offline edits. */
export function trialSync(workspaceId: string, engine: AffineStorage, signal: AbortSignal) {
  const seen = new Set<string>();
  const uploadedClocks = new Map<string, number>();
  let active: Promise<void> | undefined;
  async function run() {
    if (!cloud || !navigator.onLine) return;
    const session = (await cloud.auth.getSession()).data.session;
    if (!session || (await db.meta.get("owner"))?.value !== session.user.id) throw new Error("Sign in to sync this notebook workspace.");
    const bucket = cloud.storage.from("affine-trial"), folder = session.user.id + "/" + workspaceId;
    const remote = new Set<string>();
    for (let offset = 0; ; offset += 100) {
      signal.throwIfAborted();
      const { data, error } = await bucket.list(folder, { offset, limit: 100, sortBy: { column: "name", order: "asc" } });
      if (error) throw error;
      for (const object of data) remote.add(object.name);
      if (data.length < 100) break;
    }
    for (const name of remote) {
      signal.throwIfAborted();
      if (seen.has(name)) continue;
      const match = /^([db])\.([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(name);
      if (!match) continue;
      const id = decode(match[2]);
      if (match[1] === "b" && await engine.blob.storage.get(id)) { seen.add(name); continue; }
      const { data, error } = await bucket.download(folder + "/" + name);
      if (error) throw error;
      const bytes = await data.arrayBuffer();
      if (await hash(bytes) !== match[3]) throw new Error("Notebook download checksum mismatch.");
      signal.throwIfAborted();
      if (match[1] === "d") await engine.doc.storage.pushDocUpdate({ docId: id, bin: new Uint8Array(bytes) }, "leafmark-sync");
      else await engine.blob.storage.set({ key: id, data: new Uint8Array(bytes), mime: data.type });
      seen.add(name);
    }
    async function upload(kind: string, key: string, bin: Uint8Array, mime: string) {
      const bytes = Uint8Array.from(bin).buffer;
      const name = kind + "." + encode(key) + "." + await hash(bytes);
      if (!remote.has(name)) {
        signal.throwIfAborted();
        const { error } = await bucket.upload(folder + "/" + name, new Blob([bytes], { type: mime }), { contentType: mime, upsert: false });
        if (error && !["409", "Duplicate", "ResourceAlreadyExists"].includes(String(error.statusCode ?? error.name))) {
          // A second device may already have uploaded this immutable object.
          if (!/already exists|duplicate/i.test(error.message)) throw error;
        }
      }
      seen.add(name);
    }
    await engine.doc.waitForUpdated();
    for (const [id, timestamp] of Object.entries(await engine.doc.storage.getDocTimestamps())) {
      const time = Number(timestamp);
      if (uploadedClocks.get(id) === time) continue;
      const doc = await engine.doc.storage.getDoc(id);
      if (doc) await upload("d", id, doc.bin, "application/octet-stream");
      uploadedClocks.set(id, time);
    }
    for (const { key } of await engine.blob.storage.list()) {
      const prefix = "b." + encode(key) + ".";
      if ([...seen].some(name => name.startsWith(prefix))) continue;
      const blob = await engine.blob.storage.get(key);
      if (blob) await upload("b", key, blob.data, blob.mime);
    }
  }
  return () => active ??= run().finally(() => { active = undefined; });
}
