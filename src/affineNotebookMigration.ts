import { db, save } from "./db";
import type { Kind } from "./model";
import { defaultSectionId, noteSection } from "./notebookSections";
import { originalMediaBytes, purgeMedia } from "./notebookMediaStore";
import { mediaKind, mediaTypes, type NotebookMedia, type NotebookOverlay } from "./notebookAssets";
import { inkPath } from "./ink";
import { cloud, synchronize } from "./sync";
import { plainText, validRichDocument } from "./richText";
import { flushTopicNote } from "./notebookStore";
import { orderedNotebooks, orderedPages, orderedSections } from "./reordering";
import type { Notebook, NotebookNote, NotebookSection } from "./researchTypes";
import type { InkStroke } from "./inkTypes";
import type { FolderTable } from "./AffineNotebookTree";

type DeltaRun = { insert?: string; attributes?: Record<string, unknown> };
type TextModel = { insert(text: string, offset: number, attributes?: Record<string, unknown>): void; length: number; toDelta?(): DeltaRun[] };
type NativeBlock = { id: string; props: { text?: TextModel; [key: string]: unknown } };
type NativeDoc = {
  waitForSyncReady(): Promise<void>;
  changeDocTitle(value: string): void;
  blockSuiteDoc: {
    getAllModels(): { id?: string; flavour?: string; props: { text?: { toDelta(): DeltaRun[] }; [key: string]: unknown } }[];
    getBlocksByFlavour(flavour: string): { id: string; model: NativeBlock }[];
    getModelById(id: string): NativeBlock | null;
    addBlock(flavour: string, props: Record<string, unknown>, parent: string, index?: number): string;
    deleteBlock(block: NativeBlock): void;
    transact(operation: () => void): void;
    blobSync: { set(blob: Blob): Promise<string> };
  };
};
type RootMap = { get(key: string): unknown; set(key: string, value: unknown): unknown };
export type MigrationWorkspace = {
  id: string;
  rootYDoc: { getMap(key: string): RootMap };
  docs: {
    docPropertiesStore: { dbService: { db: { folders: FolderTable } } };
    list: { docs$: { value: { id: string; trash$: { value: boolean } }[] }; doc$(id: string): { value?: unknown } };
    createDoc(options: { id?: string; title?: string }): unknown;
    open(id: string): { doc: NativeDoc; release(): void };
  };
  engine: { doc: { waitForUpdated(): Promise<void> } };
};

type NativeOperation = { flavour: string; props: Record<string, unknown>; runs?: { text: string; attributes: Record<string, unknown> }[] };
type MigrationState = { folderId: string; pageIds: string[]; verified: boolean; purged?: boolean };
const migrationKey = "leafmark-notebook-migration-v1";
const pageMapKey = "leafmark-migrated-page-map-v1";
const contentMapKey = "leafmark-migrated-page-content-v1";
const inkMapKey = "leafmark-migrated-ink-v1";
const importsKey = "leafmark-migrated-page-import-v1";
const legacyCopyId = /^trial-[0-9a-f]{32}$/;

async function stablePageId(sourceId: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("leafmark-main-notebook-v1/page/" + sourceId)));
  return "lm-" + Array.from(bytes.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function resolvePageId(workspace: MigrationWorkspace, page: NotebookNote) {
  const imported = workspace.rootYDoc.getMap(importsKey).get(page.id);
  const importedPage = typeof imported === "string" && workspace.docs.list.docs$.value.find(doc => doc.id === imported && !doc.trash$.value);
  if (importedPage) return imported as string;
  return stablePageId(page.id);
}
const escapeXml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);

function hrefFor(source: string, pages: Map<string, string>, workspaceId: string, assetBase: string) {
  try {
    const url = new URL(source, location.href);
    if (url.origin !== location.origin || !url.hash.startsWith("#/notebooks?")) return source;
    const params = new URLSearchParams(url.hash.slice(url.hash.indexOf("?") + 1));
    const target = pages.get(params.get("note") || "");
    return target ? location.origin + assetBase + "workspace/" + encodeURIComponent(workspaceId) + "/" + encodeURIComponent(target) : source;
  } catch { return source; }
}

function richRuns(node: any, pageIds: Map<string, string>, workspaceId: string, assetBase: string): { text: string; attributes: Record<string, unknown> }[] {
  if (node.type === "text") {
    const attributes: Record<string, unknown> = {};
    for (const mark of node.marks || []) {
      if (["bold", "italic", "underline", "strike", "code"].includes(mark.type)) attributes[mark.type] = true;
      if (mark.type === "highlight" && mark.attrs?.color) attributes.background = mark.attrs.color;
      if (mark.type === "textStyle" && mark.attrs?.color) attributes.color = mark.attrs.color;
      if (mark.type === "link" && typeof mark.attrs?.href === "string") attributes.link = hrefFor(mark.attrs.href, pageIds, workspaceId, assetBase);
    }
    return node.text ? [{ text: node.text, attributes }] : [];
  }
  if (node.type === "hardBreak") return [{ text: "\n", attributes: {} }];
  return (node.content || []).flatMap((child: any) => richRuns(child, pageIds, workspaceId, assetBase));
}

function citationText(node: any) {
  const source = node.attrs?.source;
  if (!source || typeof source.title !== "string") return plainText(node);
  const locator = source.locator?.type === "pdf" ? ` · page ${source.locator.page}` : "";
  const excerpt = typeof source.excerpt === "string" && source.excerpt.trim() ? `\n${source.excerpt.trim()}` : "";
  const url = typeof source.url === "string" ? `\n${source.url}` : "";
  return `Source: ${source.title}${locator}${excerpt}${url}`;
}

function drawingSvg(overlay: NotebookOverlay | undefined, strokes: InkStroke[]) {
  const scaleX = overlay?.scaleX ?? overlay?.scale ?? 1;
  const scaleY = overlay?.scaleY ?? overlay?.scale ?? 1;
  const x = (overlay?.x ?? 0) * 1000, y = (overlay?.y ?? 0) * 1000;
  const points = strokes.flatMap(stroke => stroke.points.map(point => [point[0] * scaleX + x, point[1] * scaleY + y, stroke.width]));
  if (!points.length) return undefined;
  const bounds = points.reduce((box, point) => ({ left: Math.min(box.left, point[0] - point[2]), top: Math.min(box.top, point[1] - point[2]), right: Math.max(box.right, point[0] + point[2]), bottom: Math.max(box.bottom, point[1] + point[2]) }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
  const { left, top, right, bottom } = bounds;
  const width = Math.max(1, right - left), height = Math.max(1, bottom - top);
  const paths = strokes.map(stroke => `<path d="${inkPath(stroke)}" fill="${escapeXml(stroke.color)}" opacity="${stroke.tool === "highlighter" ? ".3" : "1"}"/>`).join("");
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}"><g transform="translate(${x} ${y}) scale(${scaleX} ${scaleY})">${paths}</g></svg>`,
    width: 520,
    height: Math.max(120, Math.min(3000, Math.round(520 * height / width))),
  };
}

function listOperations(node: any, pageIds: Map<string, string>, workspaceId: string, assetBase: string): NativeOperation[] {
  const type = node.type === "orderedList" ? "numbered" : node.type === "taskList" ? "todo" : "bulleted";
  return (node.content || []).flatMap((item: any) => (item.content || []).flatMap((child: any) => {
    if (child.type === "paragraph" || child.type === "heading") return [{
      flavour: "affine:list", props: { type, checked: !!item.attrs?.checked }, runs: richRuns(child, pageIds, workspaceId, assetBase),
    }];
    if (["bulletList", "orderedList", "taskList"].includes(child.type)) return listOperations(child, pageIds, workspaceId, assetBase);
    return [];
  }));
}

function makeOperations(node: any, pageIds: Map<string, string>, workspaceId: string, assetBase: string): NativeOperation[] {
  if (node.type === "paragraph" || node.type === "heading") {
    const type = node.type === "heading" ? `h${Math.max(1, Math.min(3, Number(node.attrs?.level) || 2))}` : "text";
    return [{ flavour: "affine:paragraph", props: { type }, runs: richRuns(node, pageIds, workspaceId, assetBase) }];
  }
  if (["bulletList", "orderedList", "taskList"].includes(node.type)) return listOperations(node, pageIds, workspaceId, assetBase);
  if (node.type === "citation") {
    const href = node.attrs?.source?.url;
    return [{ flavour: "affine:paragraph", props: { type: "text" }, runs: [{ text: citationText(node), attributes: href ? { link: href } : {} }] }];
  }
  return [];
}

function blocksForTree(node: any): number {
  if (node.type === "paragraph" || node.type === "heading" || node.type === "citation") return 1;
  if (["bulletList", "orderedList", "taskList"].includes(node.type)) return (node.content || []).reduce((count: number, item: any) => count + (item.content || []).reduce((subtotal: number, child: any) => subtotal + (["paragraph", "heading"].includes(child.type) ? 1 : blocksForTree(child)), 0), 0);
  return 0;
}

function drawingVisualCount(page: NotebookNote, overlays: NotebookOverlay[], strokes: InkStroke[]) {
  const handled = new Set<string>();
  let count = 0;
  const drawings = (page.document.content || []).filter(node => node.type === "drawing");
  for (const drawing of drawings) {
    const blockId = drawing.attrs?.blockId;
    const local = strokes.filter(stroke => {
      if (stroke.target.type !== "notebook") return false;
      const target = stroke.target.blockId;
      return target === blockId || overlays.some(overlay => overlay.id === target && overlay.anchor === blockId);
    });
    if (local.length) { count++; local.forEach(stroke => handled.add(stroke.id)); }
  }
  for (const overlay of overlays) {
    const local = strokes.filter(stroke => stroke.target.type === "notebook" && stroke.target.blockId === overlay.id && !handled.has(stroke.id));
    if (local.length) { count++; local.forEach(stroke => handled.add(stroke.id)); }
  }
  const remaining = new Set(strokes.filter(stroke => stroke.target.type === "notebook" && !handled.has(stroke.id)).map(stroke => stroke.target.type === "notebook" ? stroke.target.blockId : ""));
  return count + remaining.size;
}

function orderKey(index: number) { return "a" + index.toString(36).padStart(8, "0"); }

function ensureDocLink(table: FolderTable, pageId: string, folderId: string, index: number) {
  const existing = table.find({ type: "doc", data: pageId, parentId: folderId })[0];
  if (existing) table.update(existing.id, { index: orderKey(index) });
  else table.create({ type: "doc", data: pageId, parentId: folderId, index: orderKey(index) });
}

async function ensureFolder(table: FolderTable, state: RootMapLike, key: string, title: string, parentId: string | null, index: number, reserved: Set<string>) {
  const saved = state.get(key);
  if (typeof saved === "string" && table.get(saved)?.type === "folder") return saved;
  if (saved === "pending") {
    const recovered = table.find({ type: "folder", data: title, parentId }).filter(row => !reserved.has(row.id)).at(-1);
    if (recovered) { state.set(key, recovered.id); return recovered.id; }
  }
  state.set(key, "pending");
  const row = table.create({ type: "folder", data: title, parentId, index: orderKey(index) });
  state.set(key, row.id);
  return row.id;
}
type RootMapLike = { get(key: string): unknown; set(key: string, value: unknown): unknown };

async function writePage(workspace: MigrationWorkspace, page: NotebookNote, pageId: string, attachments: NotebookMedia[], overlays: NotebookOverlay[], strokes: InkStroke[], pageIds: Map<string, string>, assetBase: string) {
  const pageImport = workspace.rootYDoc.getMap(importsKey);
  if (!workspace.docs.list.doc$(pageId).value) workspace.docs.createDoc({ id: pageId, title: page.title });
  const { doc, release } = workspace.docs.open(pageId);
  try {
    await doc.waitForSyncReady();
    const store = doc.blockSuiteDoc;
    if (pageImport.get(page.id) === pageId) { doc.changeDocTitle(page.title); return; }
    const note = store.getBlocksByFlavour("affine:note")[0];
    if (!note) throw new Error(`The page “${page.title}” is still loading. Retry in a moment.`);

    const operations: NativeOperation[] = [];
    const mediaByAnchor = new Map<string, NotebookMedia[]>();
    for (const item of attachments) {
      const key = item.placement?.after || "end";
      const group = mediaByAnchor.get(key) || [];
      group.push(item); mediaByAnchor.set(key, group);
    }
    for (const group of mediaByAnchor.values()) group.sort((a, b) => (a.placement?.order ?? 0) - (b.placement?.order ?? 0));
    const used = new Set<string>();
    const inkSaved = new Set<string>();
    const addInk = async (overlay: NotebookOverlay | undefined, localStrokes: InkStroke[]) => {
      const graphic = drawingSvg(overlay, localStrokes);
      if (!graphic) return;
      const sourceId = await store.blobSync.set(new Blob([graphic.svg], { type: "image/svg+xml" }));
      operations.push({ flavour: "affine:image", props: { sourceId, size: new Blob([graphic.svg]).size, width: graphic.width, height: graphic.height } });
      localStrokes.forEach(stroke => inkSaved.add(stroke.id));
    };
    const addMedia = async (item: NotebookMedia): Promise<void> => {
      if (used.has(item.id)) return;
      used.add(item.id);
      let bytes: ArrayBuffer;
      try { bytes = await originalMediaBytes(item); }
      catch { throw new Error(`Could not copy “${item.title}”. Restore or download its original file, then retry.`); }
      const type = mediaTypes[item.extension], sourceId = await store.blobSync.set(new Blob([bytes], { type }));
      operations.push(type.startsWith("image/")
        ? { flavour: "affine:image", props: { sourceId, size: item.size, width: 480 } }
        : { flavour: "affine:attachment", props: { sourceId, name: item.title, type, size: item.size, embed: true, ...(type.startsWith("video/") ? { style: "video" } : {}) } });
      for (const next of mediaByAnchor.get(item.id) || []) await addMedia(next);
    };
    const addAfter = async (key: string) => { for (const item of mediaByAnchor.get(key) || []) await addMedia(item); };

    await addAfter("start");
    for (const node of page.document.content || []) {
      operations.push(...makeOperations(node, pageIds, workspace.id, assetBase));
      if (node.type === "drawing") {
        const blockId = node.attrs?.blockId;
        const overlay = overlays.find(item => item.id === blockId) || overlays.find(item => item.anchor === blockId);
        const localStrokes = strokes.filter(stroke => {
          if (stroke.target.type !== "notebook") return false;
          const strokeBlockId = stroke.target.blockId;
          return strokeBlockId === blockId || overlays.some(item => item.id === strokeBlockId && item.anchor === blockId);
        });
        await addInk(overlay, localStrokes);
        await addAfter(blockId);
      }
      if (node.attrs?.inkAnchor) await addAfter(node.attrs.inkAnchor);
    }
    for (const overlay of overlays) {
      const localStrokes = strokes.filter(stroke => stroke.target.type === "notebook" && stroke.target.blockId === overlay.id && !inkSaved.has(stroke.id));
      if (localStrokes.length) await addInk(overlay, localStrokes);
    }
    const remainingInk = new Map<string, InkStroke[]>();
    for (const stroke of strokes) {
      if (stroke.target.type !== "notebook" || inkSaved.has(stroke.id)) continue;
      const group = remainingInk.get(stroke.target.blockId) || [];
      group.push(stroke); remainingInk.set(stroke.target.blockId, group);
    }
    for (const localStrokes of remainingInk.values()) await addInk(undefined, localStrokes);
    await addAfter("end");
    for (const item of attachments) await addMedia(item);
    if (!operations.length) operations.push({ flavour: "affine:paragraph", props: { type: "text" }, runs: [] });

    const existingContent = ["affine:paragraph", "affine:list", "affine:image", "affine:attachment", "affine:edgeless-attachment", "affine:edgeless-image"]
      .flatMap(flavour => store.getBlocksByFlavour(flavour));
    const createdIds: string[] = [];
    store.transact(() => {
      for (const block of existingContent) {
        const current = store.getModelById(block.id);
        if (current) store.deleteBlock(current);
      }
      operations.forEach((operation, index) => createdIds.push(store.addBlock(operation.flavour, operation.props, note.id, index)));
    });
    createdIds.forEach((id, index) => {
      const text = store.getModelById(id)?.props.text;
      const runs = operations[index].runs || [];
      if (runs.length && !text) throw new Error("AFFiNE did not create a text block while importing a notebook page.");
      let offset = 0;
      for (const run of runs) { text!.insert(run.text, offset, Object.keys(run.attributes).length ? run.attributes : undefined); offset += run.text.length; }
    });
    doc.changeDocTitle(page.title);

    const models = store.getAllModels();
    const expected = (page.document.content || []).reduce((count, node) => count + blocksForTree(node), 0) + attachments.length + (page.document.content || []).filter(node => node.type === "drawing" && strokes.some(stroke => stroke.target.type === "notebook" && stroke.target.noteId === page.id)).length;
    const actual = models.filter(model => model.id !== note.id && model.flavour !== "affine:surface").length;
    if (actual < expected) throw new Error(`Verification failed for “${page.title}”. Its original page remains available.`);
    const expectedText = plainText(page.document).replaceAll("[Drawing]", "").trim();
    const copiedText = models.flatMap(model => model.props.text?.toDelta().map(delta => typeof delta.insert === "string" ? delta.insert : "") || []).join(" ");
    if (expectedText && !copiedText.trim()) throw new Error(`Text verification failed for “${page.title}”. Its original page remains available.`);
    if (overlays.length || strokes.length) workspace.rootYDoc.getMap(inkMapKey).set(page.id, JSON.stringify({ overlays, strokes }));
    workspace.rootYDoc.getMap(contentMapKey).set(page.id, JSON.stringify({ id: page.id, notebookId: page.notebookId, sectionId: page.sectionId, order: page.order, title: page.title, tags: page.tags, createdAt: page.createdAt, updatedAt: page.updatedAt, document: page.document, media: attachments.map(({ id, title, extension, size, hash, placement, sheetLayout, displayWidth }) => ({ id, title, extension, size, hash, placement, sheetLayout, displayWidth })) }));
    pageImport.set(page.id, pageId);
  } finally { release(); }
}

async function purgeSource(books: Notebook[], sections: NotebookSection[], pages: NotebookNote[], media: NotebookMedia[], overlays: NotebookOverlay[], strokes: InkStroke[], remoteCleanup: boolean) {
  const rows = [
    ...pages.map(item => ({ kind: "notebook-note", item })),
    ...overlays.map(item => ({ kind: "notebook-overlay", item })),
    ...strokes.map(item => ({ kind: "ink-stroke", item })),
    ...sections.map(item => ({ kind: "notebook-section", item })),
    ...books.map(item => ({ kind: "notebook", item })),
    ...media.map(item => ({ kind: mediaKind(item), item })),
  ];
  for (const row of rows) {
    await save(row.kind as Kind, row.item as never, true);
  }
  if (remoteCleanup) {
    if (!navigator.onLine) throw new Error("The copied pages are safe, but original records need a connection before cleanup. Reconnect and retry.");
    await synchronize();
    for (const row of rows) {
      const key = `${row.kind}:${row.item.id}`;
      if (await db.rows.where("key").equals(key).filter(item => item.deleted).count() === 0 || await db.outbox.where("key").equals(key).count() || await db.conflicts.get(key))
        throw new Error("The pages are copied, but original record deletions are still waiting to sync. Retry when sync is clear.");
    }
  }
  if (remoteCleanup) {
    for (const item of media) await purgeMedia(item);
    const { error } = await cloud!.rpc("purge_migrated_notebooks", { p_notebook_ids: books.map(book => book.id) });
    if (error) throw new Error("The pages are copied, but permanent cloud cleanup is waiting for the latest database migration. Original records remain in Trash.");
    await synchronize();
  } else {
    for (const item of media) {
      const kind = mediaKind(item);
      await save(kind, { ...item, purgedAt: item.purgedAt || new Date().toISOString() } as never, true);
      await db.mediaFiles.delete(item.id);
    }
  }
  const keys = rows.map(row => `${row.kind}:${row.item.id}`);
  await db.transaction("rw", [db.rows, db.outbox, db.conflicts, db.mediaFiles, db.meta], async () => {
    for (const key of keys) {
      const row = await db.rows.get(key);
      if (remoteCleanup && row && JSON.stringify(row.value).length > 120) throw new Error("Permanent cleanup is still syncing. The verified AFFiNE copies are safe; retry cleanup later.");
      await db.rows.delete(key); await db.outbox.where("key").equals(key).delete(); await db.conflicts.delete(key);
    }
    for (const page of pages) {
      await db.meta.delete(`topic-draft:${page.id}`);
      const versions = await db.meta.where("key").startsWith(`note-version:${page.id}:`).toArray();
      await db.meta.bulkDelete(versions.map(item => item.key));
    }
    for (const attachment of media) await db.mediaFiles.delete(attachment.id);
  });
}

/** Copy, verify and then retire all legacy notebooks in the main AFFiNE workspace. */
export async function migrateLegacyNotebooks(workspace: MigrationWorkspace, assetBase: string, syncDestination: (() => Promise<void>) | undefined, onProgress: (message: string) => void = () => {}) {
  const state = workspace.rootYDoc.getMap(migrationKey);
  const [bookRows, sectionRows, pageRows, imageRows, mediaRows, overlayRows, strokeRows] = await Promise.all([
    db.rows.where("kind").equals("notebook").toArray(),
    db.rows.where("kind").equals("notebook-section").toArray(),
    db.rows.where("kind").equals("notebook-note").toArray(),
    db.rows.where("kind").equals("notebook-image").toArray(),
    db.rows.where("kind").equals("notebook-media").toArray(),
    db.rows.where("kind").equals("notebook-overlay").toArray(),
    db.rows.where("kind").equals("ink-stroke").toArray(),
  ]);
  const allBooks = bookRows.map(row => row.value as Notebook);
  const books = allBooks.filter(book => !legacyCopyId.test(book.id) && (
    !bookRows.find(row => row.id === book.id)?.deleted ||
    (typeof (book as any).title === "string" && typeof state.get(`verified:${book.id}`) === "string")
  )).sort(orderedNotebooks);
  if (!books.length) return { migrated: 0, purged: 0 };
  const owner = (await db.meta.get("owner"))?.value;
  const session = cloud ? (await cloud.auth.getSession()).data.session : null;
  const remoteCleanup = !!cloud && !!session;
  if (owner && (!session || owner !== session.user.id)) throw new Error("Sign in to the account that owns these notebooks before migrating them. The original records are unchanged.");
  const ids = new Set(books.map(book => book.id));
  const allSections = sectionRows.map(row => row.value as NotebookSection);
  const allPages = pageRows.map(row => row.value as NotebookNote);
  const sourceMediaRows = [...imageRows, ...mediaRows];
  const allMedia = sourceMediaRows.map(row => row.value as NotebookMedia);
  const allOverlays = overlayRows.map(row => row.value as NotebookOverlay);
  const allStrokes = strokeRows.map(row => row.value as InkStroke);
  const liveMedia = sourceMediaRows.filter(row => !row.deleted).map(row => row.value as NotebookMedia);
  const liveOverlays = overlayRows.filter(row => !row.deleted).map(row => row.value as NotebookOverlay);
  const liveStrokes = strokeRows.filter(row => !row.deleted).map(row => row.value as InkStroke);
  const sections = allSections.filter(section => ids.has(section.notebookId)).sort(orderedSections);
  let pages = allPages.filter(page => ids.has(page.notebookId));
  const deletedBookIds = new Set(books.filter(book => bookRows.find(row => row.id === book.id)?.deleted).map(book => book.id));
  const verifiedPagesByBook = new Map<string, Set<string>>();
  for (const bookId of deletedBookIds) {
    const raw = state.get(`verified:${bookId}`);
    const migration = typeof raw === "string" ? JSON.parse(raw) as MigrationState : undefined;
    verifiedPagesByBook.set(bookId, new Set(migration?.pageIds || []));
  }
  const copyPages = () => pages.filter(page => deletedBookIds.has(page.notebookId)
    ? verifiedPagesByBook.get(page.notebookId)?.has(page.id) === true
    : !pageRows.find(row => row.id === page.id)?.deleted);
  const copiedAssetsForPage = (page: NotebookNote) => {
    if (!deletedBookIds.has(page.notebookId)) return {
      media: liveMedia.filter(item => item.noteId === page.id),
      overlays: liveOverlays.filter(item => item.noteId === page.id),
      strokes: liveStrokes.filter(stroke => stroke.target.type === "notebook" && stroke.target.noteId === page.id),
    };
    try {
      const contentRaw = workspace.rootYDoc.getMap(contentMapKey).get(page.id);
      const inkRaw = workspace.rootYDoc.getMap(inkMapKey).get(page.id);
      const content = typeof contentRaw === "string" ? JSON.parse(contentRaw) : undefined;
      const ink = typeof inkRaw === "string" ? JSON.parse(inkRaw) : undefined;
      const mediaIds = new Set<string>((content?.media || []).map((item: NotebookMedia) => item.id));
      const overlayIds = new Set<string>((ink?.overlays || []).map((item: NotebookOverlay) => item.id));
      const strokeIds = new Set<string>((ink?.strokes || []).map((item: InkStroke) => item.id));
      return {
        media: allMedia.filter(item => mediaIds.has(item.id)),
        overlays: allOverlays.filter(item => overlayIds.has(item.id)),
        strokes: allStrokes.filter(item => strokeIds.has(item.id)),
      };
    } catch { return { media: [], overlays: [], strokes: [] }; }
  };
  for (const page of pages) {
    if (pageRows.find(row => row.id === page.id)?.deleted) continue;
    if (!(await flushTopicNote(page.id))) throw new Error(`Save “${page.title}” before migrating its notebook.`);
  }
  const refreshedPages = await db.rows.where("kind").equals("notebook-note").toArray();
  pages = await Promise.all(refreshedPages.filter(row => ids.has((row.value as NotebookNote).notebookId)).map(async row => {
    const page = row.value as NotebookNote;
    if (row.deleted) return page;
    const draftRow = await db.meta.get(`topic-draft:${page.id}`);
    if (!draftRow) return page;
    try {
      const draft = JSON.parse(draftRow.value) as NotebookNote;
      if (draft.id === page.id && draft.notebookId === page.notebookId && typeof draft.title === "string" && draft.title.trim() && Array.isArray(draft.tags) && validRichDocument(draft.document))
        return { ...page, title: draft.title, tags: draft.tags, document: draft.document };
    } catch { /* Keep the last saved source when a recovery draft is malformed. */ }
    return page;
  })).then(values => values.sort(orderedPages));
  const pagesByBook = (bookId: string) => copyPages().filter(page => page.notebookId === bookId).sort(orderedPages);
  const allPageIds = new Map<string, string>();
  for (const page of copyPages()) allPageIds.set(page.id, await resolvePageId(workspace, page));
  const pageMap = workspace.rootYDoc.getMap(pageMapKey);
  for (const [source, target] of allPageIds) pageMap.set(source, target);
  const folders = workspace.docs.docPropertiesStore.dbService.db.folders;

  const reservedRootFolders = new Set<string>();
  for (const [bookIndex, book] of books.entries()) {
    onProgress(`Copying “${book.title}” into the sidebar…`);
    const root = await ensureFolder(folders, state, `folder:book:${book.id}`, book.title, null, bookIndex, reservedRootFolders);
    reservedRootFolders.add(root);
    const groups = sections.filter(section => section.notebookId === book.id).sort(orderedSections);
    const fallbackId = defaultSectionId(book.id);
    const fallback = groups.find(section => section.id === fallbackId) || { id: fallbackId, notebookId: book.id, title: "Notes", order: 0, createdAt: book.createdAt } satisfies NotebookSection;
    if (!groups.some(section => section.id === fallbackId)) groups.unshift(fallback);
    const sectionFolders = new Map<string, string>();
    const reservedSectionFolders = new Set<string>();
    for (const [sectionIndex, group] of groups.entries()) {
      const folder = await ensureFolder(folders, state, `folder:section:${group.id}`, group.title, root, sectionIndex, reservedSectionFolders);
      sectionFolders.set(group.id, folder); reservedSectionFolders.add(folder);
    }
    const ownPages = pagesByBook(book.id);
    for (const [index, page] of ownPages.entries()) {
      onProgress(`Copying “${page.title}” (${index + 1} of ${ownPages.length})…`);
      const pageId = allPageIds.get(page.id)!;
      const { media: noteMedia, overlays: noteOverlays, strokes: noteStrokes } = copiedAssetsForPage(page);
      await writePage(workspace, page, pageId, noteMedia, noteOverlays, noteStrokes, allPageIds, assetBase);
      const sectionId = groups.some(group => group.id === noteSection(page)) ? noteSection(page) : fallbackId;
      const sectionPages = ownPages.filter(candidate => (groups.some(group => group.id === noteSection(candidate)) ? noteSection(candidate) : fallbackId) === sectionId).sort(orderedPages);
      ensureDocLink(folders, pageId, sectionFolders.get(sectionId) || root, sectionPages.findIndex(candidate => candidate.id === page.id));
    }
    const pageIds = ownPages.map(page => allPageIds.get(page.id)!);
    state.set(`verified:${book.id}`, JSON.stringify({ folderId: root, pageIds, verified: true } satisfies MigrationState));
  }

  await workspace.engine.doc.waitForUpdated();
  onProgress("Verifying page content and media before removing the old notebooks…");
  for (const book of books) {
    const raw = state.get(`verified:${book.id}`);
    if (typeof raw !== "string") throw new Error(`Could not verify “${book.title}”. Its original notebook is unchanged.`);
    const migration = JSON.parse(raw) as MigrationState;
    if (!migration.verified || !folders.get(migration.folderId)) throw new Error(`Could not verify “${book.title}”. Its original notebook is unchanged.`);
    for (const page of pagesByBook(book.id)) {
      const targetId = allPageIds.get(page.id)!;
      if (!folders.find({ type: "doc", data: targetId }).length || !workspace.docs.list.doc$(targetId).value)
        throw new Error(`“${page.title}” is missing from the new sidebar. Its original is unchanged.`);
      const { doc, release } = workspace.docs.open(targetId);
      try {
        await doc.waitForSyncReady();
        const store = doc.blockSuiteDoc;
        const note = store.getBlocksByFlavour("affine:note")[0];
        const actual = store.getAllModels().filter(model => model.id !== note?.id && model.flavour !== "affine:surface");
        const { media: noteMedia, overlays: noteOverlays, strokes: noteStrokes } = copiedAssetsForPage(page);
        const mediaCount = noteMedia.length;
        const inkCount = drawingVisualCount(page, noteOverlays, noteStrokes);
        const expected = (page.document.content || []).reduce((sum, node) => sum + blocksForTree(node), 0) + mediaCount + inkCount;
        if (!note || actual.length < Math.max(expected, page.document.content?.length ? 1 : 0))
          throw new Error(`Verification failed for “${page.title}”. Its original notebook is unchanged.`);
        const expectedText = plainText(page.document).replaceAll("[Drawing]", "").trim();
        const actualText = actual.flatMap(model => model.props.text?.toDelta().map(delta => typeof delta.insert === "string" ? delta.insert : "") || []).join(" ");
        const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
        if (expectedText && !normalize(actualText).includes(normalize(expectedText))) throw new Error(`Text verification failed for “${page.title}”. Its original notebook is unchanged.`);
        const expectedMedia = mediaCount + inkCount;
        const actualMedia = store.getBlocksByFlavour("affine:image").length + store.getBlocksByFlavour("affine:attachment").length;
        if (actualMedia < expectedMedia) throw new Error(`An image or video is missing from “${page.title}”. Its original notebook is unchanged.`);
      } finally { release(); }
    }
  }
  if (remoteCleanup) {
    if (!navigator.onLine) throw new Error("The copies are ready, but sync is needed before the original notebooks can be removed. Reconnect and retry.");
    if (!syncDestination) throw new Error("The copied pages could not be synchronized. Original notebooks remain untouched.");
    await workspace.engine.doc.waitForUpdated();
    await syncDestination();
  }
  onProgress("Removing verified originals and their stored attachment files…");
  const sourceMedia = allMedia.filter(item => ids.has(pages.find(page => page.id === item.noteId)?.notebookId || ""));
  const sourceOverlays = allOverlays.filter(item => ids.has(pages.find(page => page.id === item.noteId)?.notebookId || ""));
  const sourceStrokes = allStrokes.filter(item => {
    if (item.target.type !== "notebook") return false;
    const noteId = item.target.noteId;
    return ids.has(pages.find(page => page.id === noteId)?.notebookId || "");
  });
  await purgeSource(books, sections, pages, sourceMedia, sourceOverlays, sourceStrokes, remoteCleanup);
  for (const book of books) {
    const raw = state.get(`verified:${book.id}`);
    if (typeof raw === "string") state.set(`verified:${book.id}`, JSON.stringify({ ...(JSON.parse(raw) as MigrationState), purged: true }));
  }
  await workspace.engine.doc.waitForUpdated();
  onProgress("");
  return { migrated: books.length, purged: books.length };
}
