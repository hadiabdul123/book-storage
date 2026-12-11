import JSZip from "jszip";
import { db, get, list } from "./db";
import { isMediaKind, mediaKind, validMedia, type NotebookMedia } from "./notebookAssets";
import { originalMediaBytes } from "./notebookMediaStore";
import { researchBackup, restoreResearchBackup } from "./researchBackup";
import { flushTopicNote } from "./notebookStore";

function attachments(backup: Awaited<ReturnType<typeof researchBackup>>) {
  return backup.records.filter(r => isMediaKind(r.kind)).map(r => r.value as NotebookMedia);
}
async function verify(media: NotebookMedia, bytes: ArrayBuffer) {
  if (!validMedia(media) || bytes.byteLength !== media.size) throw new Error("Invalid attachment: " + media.title);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") !== media.hash) {
    throw new Error("Attachment checksum mismatch: " + media.title);
  }
}
export async function notebookFileBackup() {
  for (const page of await list("notebook-note")) if (!(await flushTopicNote(page.id))) throw new Error("Save “" + page.title + "” before backing up.");
  const backup = await researchBackup();
  const zip = new JSZip();
  zip.file("notebooks.json", JSON.stringify(backup));
  for (const media of attachments(backup)) {
    const bytes = await originalMediaBytes(media);
    await verify(media, bytes);
    zip.file("media/" + media.id, bytes);
  }
  return zip.generateAsync({ type: "blob" });
}
export async function restoreNotebookFiles(file: Blob) {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const manifest = await zip.file("notebooks.json")?.async("string");
  if (!manifest) throw new Error("This archive is missing its Leafmark notebook manifest.");
  const backup = JSON.parse(manifest) as Awaited<ReturnType<typeof researchBackup>>;
  if (!Array.isArray(backup?.records)) throw new Error("Invalid notebook manifest.");
  const blobs = new Map<string, ArrayBuffer>();
  for (const media of attachments(backup)) {
    if (!validMedia(media)) throw new Error("Invalid media record in this backup.");
    const bytes = await zip.file("media/" + media.id)?.async("arraybuffer");
    if (!bytes) throw new Error("Missing original file: " + media.title);
    await verify(media, bytes); blobs.set(media.id, bytes);
  }
  return db.transaction("rw", [db.rows, db.outbox, db.meta, db.conflicts, db.mediaFiles], async () => {
    const result = await restoreResearchBackup(backup);
    for (const media of attachments(backup)) {
      const current = await get(mediaKind(media), media.id);
      if (current && current.hash === media.hash && !(await db.mediaFiles.get(media.id))) {
        await db.mediaFiles.add({ id: media.id, bytes: blobs.get(media.id)!, uploaded: false });
      }
    }
    return result;
  });
}
