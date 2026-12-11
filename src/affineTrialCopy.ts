import { db, get, list, save } from "./db";
import { type RichNode } from "./model";
import { defaultSectionId, noteSection } from "./notebookSections";
import { notebookMediaList, originalMediaBytes } from "./notebookMediaStore";
import { mediaKind } from "./notebookAssets";
import { flushTopicNote } from "./notebookStore";
import { validSourceRef } from "./sourceReferences";

async function stableId(key: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("leafmark-affine-v1/" + key)));
  return "trial-" + Array.from(bytes.slice(0, 16), b => b.toString(16).padStart(2, "0")).join("");
}
export const trialNotebookId = (sourceId: string) => stableId(sourceId);
async function mappedIds(namespace: string, records: { id: string }[]) {
  return new Map(await Promise.all(records.map(async r => [r.id, await stableId(namespace + "/" + r.id)] as const)));
}

function copyContent(node: RichNode, pageIds: Map<string, string>, mediaIds: Map<string, string>): RichNode {
  const attrs = node.attrs && { ...node.attrs };
  if (attrs?.inkAnchor && mediaIds.has(attrs.inkAnchor)) attrs.inkAnchor = mediaIds.get(attrs.inkAnchor);
  if (node.type === "citation" && validSourceRef(attrs?.source) && attrs!.source.kind === "note") {
    const source = attrs!.source;
    attrs!.source = { ...source, noteId: pageIds.get(source.noteId!) ?? source.noteId };
  }
  const marks = node.marks?.map(mark => {
    if (mark.type !== "link" || typeof mark.attrs?.href !== "string") return mark;
    let url: URL;
    try { url = new URL(mark.attrs.href, location.href); } catch { return mark; }
    if (url.origin !== location.origin || !url.hash.startsWith("#/notebooks?")) return mark;
    const params = new URLSearchParams(url.hash.split("?")[1]);
    const noteId = pageIds.get(params.get("note") ?? "");
    if (!noteId) return mark;
    params.set("note", noteId);
    const mediaId = mediaIds.get(params.get("media") ?? "");
    if (mediaId) params.set("media", mediaId);
    url.hash = "/notebooks?" + params;
    return { ...mark, attrs: { ...mark.attrs, href: url.href } };
  });
  return { ...node, ...(attrs && { attrs }), ...(marks && { marks }), ...(node.content && { content: node.content.map(n => copyContent(n, pageIds, mediaIds)) }) };
}

/** Fetch original bytes before the atomic write. An interrupted copy can be retried. */
export async function copyForAffine(sourceId: string) {
  const notebookId = await trialNotebookId(sourceId);
  if (await get("notebook", notebookId)) return notebookId;
  if (await db.rows.get("notebook:" + notebookId)) throw new Error("Restore the trial copy from Trash to reopen it.");
  const source = await get("notebook", sourceId);
  if (!source) throw new Error("This notebook is unavailable.");
  const initialPages = (await list("notebook-note")).filter(n => n.notebookId === sourceId);
  for (const page of initialPages) if (!(await flushTopicNote(page.id))) throw new Error("Save “" + page.title + "” before copying it.");
  const pages = (await list("notebook-note")).filter(n => n.notebookId === sourceId);
  const pageIds = await mappedIds(notebookId + "/page", pages);
  const sections = (await list("notebook-section")).filter(s => s.notebookId === sourceId);
  const sectionIds = await mappedIds(notebookId + "/section", sections);
  sectionIds.set(defaultSectionId(sourceId), defaultSectionId(notebookId));
  const media = (await notebookMediaList()).filter(m => pageIds.has(m.noteId));
  const mediaIds = await mappedIds(notebookId + "/media", media);
  const overlays = (await list("notebook-overlay")).filter(o => pageIds.has(o.noteId));
  const overlayIds = await mappedIds(notebookId + "/overlay", overlays);
  const strokes = (await list("ink-stroke")).filter(s => s.target.type === "notebook" && pageIds.has(s.target.noteId));
  const strokeIds = await mappedIds(notebookId + "/stroke", strokes);
  const files = new Map<string, ArrayBuffer>();
  for (const attachment of media) {
    try { files.set(attachment.id, await originalMediaBytes(attachment)); }
    catch { throw new Error("Could not copy “" + attachment.title + "”. Download or restore its original file and retry."); }
  }
  await db.transaction("rw", [db.rows, db.outbox, db.meta, db.conflicts, db.mediaFiles], async () => {
    if (await get("notebook", notebookId)) return;
    if (await db.rows.get("notebook:" + notebookId)) throw new Error("Restore the trial copy from Trash to reopen it.");
    await save("notebook", { ...source, id: notebookId, title: source.title.slice(0, 187) + " (trial copy)" });
    for (const section of sections) await save("notebook-section", { ...section, id: sectionIds.get(section.id)!, notebookId });
    if (!sections.some(s => s.id === defaultSectionId(sourceId))) {
      await save("notebook-section", { id: defaultSectionId(notebookId), notebookId, title: "Notes", order: 0, createdAt: source.createdAt });
    }
    for (const page of pages) {
      const sectionId = sectionIds.get(noteSection(page));
      if (!sectionId) throw new Error("Missing section for “" + page.title + "”.");
      await save("notebook-note", { ...page, notebookId, id: pageIds.get(page.id)!, sectionId, document: copyContent(page.document, pageIds, mediaIds) });
    }
    for (const m of media) {
      const id = mediaIds.get(m.id)!;
      await db.mediaFiles.add({ id, bytes: files.get(m.id)!, uploaded: false });
      await save(mediaKind(m), { ...m, id, noteId: pageIds.get(m.noteId)!, placement: m.placement && { ...m.placement, after: mediaIds.get(m.placement.after) ?? m.placement.after } });
    }
    for (const overlay of overlays) await save("notebook-overlay", { ...overlay, id: overlayIds.get(overlay.id)!, noteId: pageIds.get(overlay.noteId)!, anchor: mediaIds.get(overlay.anchor) ?? overlay.anchor });
    for (const stroke of strokes) if (stroke.target.type === "notebook") {
      await save("ink-stroke", { ...stroke, id: strokeIds.get(stroke.id)!, target: { ...stroke.target, noteId: pageIds.get(stroke.target.noteId)!, blockId: overlayIds.get(stroke.target.blockId) ?? stroke.target.blockId } });
    }
  });
  return notebookId;
}
