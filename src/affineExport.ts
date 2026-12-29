import JSZip from "jszip";
import type { FolderRow, FolderTable } from "./AffineNotebookTree";

type Delta = {
  insert?: string;
  attributes?: {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    code?: boolean;
    link?: string;
    color?: string;
    background?: string;
    reference?: { pageId?: string; type?: string };
  };
};

type BlockModel = {
  id: string;
  flavour: string;
  props: {
    type?: string;
    text?: { toDelta?: () => Delta[]; toString?: () => string };
    caption?: string;
    sourceId?: string;
    name?: string;
    size?: number;
    language?: string;
    checked?: boolean;
    url?: string;
    title?: string;
    description?: string;
    pageId?: string;
    xywh?: string;
    children?: unknown[];
    columns?: Record<string, unknown>;
    rows?: Record<string, unknown>;
    cells?: Record<string, { text?: { toDelta?: () => Delta[]; toString?: () => string } }>;
    elements?: { get?: (key: string) => unknown; value?: Iterable<unknown>; _map?: Map<string, unknown> };
  };
  children: BlockModel[];
};

type DocHandle = {
  doc: {
    waitForSyncReady(): Promise<void>;
    blockSuiteDoc: {
      root: BlockModel | null;
      getAllModels(): BlockModel[];
      getBlocksByFlavour(flavour: string): { id: string; model: BlockModel }[];
      blobSync?: { get(key: string): Promise<Blob | null> };
    };
  };
  release(): void;
};

export type ExportWorkspace = {
  docs: {
    open(id: string): DocHandle;
  };
};

type ExportPage = { id: string; title: string };

type TreeNode =
  | { kind: "folder"; id: string; name: string; children: TreeNode[] }
  | { kind: "page"; id: string; title: string };

type AssetCollector = {
  assets: Map<string, { filename: string; blob: Blob; isVideo: boolean; isBinary: boolean }>;
  blobSync?: { get(key: string): Promise<Blob | null> };
  mode: "zip" | "inline";
  totalInlineBytes: number;
};

const byIndex = (a: FolderRow, b: FolderRow) => a.index.localeCompare(b.index) || a.id.localeCompare(b.id);
const normParent = (id?: string | null) => id || null;

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeFileName(name: string, fallback = "export") {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

function safeHref(url: string) {
  const trimmed = url.trim();
  if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed;
  if (/^assets\//i.test(trimmed)) return trimmed;
  return "";
}

function extFromMime(mime: string, name = "") {
  const fromName = name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase();
  if (fromName) return fromName;
  const map: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/ogg": "ogg",
    "audio/mpeg": "mp3",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/webm": "webm",
    "application/pdf": "pdf",
  };
  return map[mime.split(";")[0].trim().toLowerCase()] || "bin";
}

function isVideoLike(type = "", name = "") {
  return type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)$/i.test(name);
}

function isAudioLike(type = "", name = "") {
  return type.startsWith("audio/") || /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(name);
}

function isImageLike(type = "", name = "") {
  return type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name);
}

function formatBytes(size?: number) {
  if (!size || size <= 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read media."));
    reader.readAsDataURL(blob);
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function resolveAssetUrl(
  collector: AssetCollector,
  sourceId: string | undefined,
  hintName: string,
  hintType: string,
): Promise<{ src: string; filename: string; mime: string; size: number } | null> {
  if (!sourceId || !collector.blobSync) return null;
  const existing = collector.assets.get(sourceId);
  if (existing) {
    const mime = existing.blob.type || hintType || "application/octet-stream";
    if (collector.mode === "inline" && !existing.isVideo && !existing.isBinary && isImageLike(mime, existing.filename)) {
      const dataUrl = await blobToDataUrl(existing.blob);
      return { src: dataUrl, filename: existing.filename, mime, size: existing.blob.size };
    }
    return { src: `assets/${existing.filename}`, filename: existing.filename, mime, size: existing.blob.size };
  }
  const blob = await collector.blobSync.get(sourceId);
  if (!blob) return null;
  const mime = blob.type || hintType || "application/octet-stream";
  const isVideo = isVideoLike(mime, hintName);
  const isImage = isImageLike(mime, hintName);
  const isAudio = isAudioLike(mime, hintName);
  const isBinary = !isImage;
  const ext = extFromMime(mime, hintName);
  const base = safeFileName(hintName.replace(/\.[^.]+$/, ""), `media-${collector.assets.size + 1}`);
  const used = new Set([...collector.assets.values()].map(a => a.filename.toLowerCase()));
  let filename = `${base}.${ext}`;
  let suffix = 2;
  while (used.has(filename.toLowerCase())) {
    filename = `${base}-${suffix++}.${ext}`;
  }
  collector.assets.set(sourceId, { filename, blob, isVideo, isBinary: isBinary || isAudio });
  if (collector.mode === "inline" && isImage && !isVideo) {
    collector.totalInlineBytes += blob.size;
    const dataUrl = await blobToDataUrl(blob);
    return { src: dataUrl, filename, mime, size: blob.size };
  }
  return { src: `assets/${filename}`, filename, mime, size: blob.size };
}

function renderDeltas(
  textObj: { toDelta?: () => Delta[]; toString?: () => string } | undefined,
  knownPages: Set<string>,
  pageTitles: Map<string, string>,
): string {
  if (!textObj) return "";
  const deltas = textObj.toDelta?.();
  if (!deltas) return escapeHtml(textObj.toString?.() ?? "");
  let html = "";
  for (const delta of deltas) {
    const attr = delta.attributes || {};
    if (attr.reference?.pageId) {
      const refId = attr.reference.pageId;
      const label = escapeHtml(pageTitles.get(refId) || delta.insert || "Linked page");
      if (knownPages.has(refId)) {
        html += `<a class="page-ref" href="#page-${encodeURIComponent(refId)}" data-page-link="${escapeHtml(refId)}">${label}</a>`;
      } else {
        html += `<span class="page-ref-external">${label}</span>`;
      }
      continue;
    }
    let chunk = escapeHtml(delta.insert ?? "");
    if (!chunk) continue;
    chunk = chunk.replaceAll("\n", "<br />");
    if (attr.code) chunk = `<code>${chunk}</code>`;
    if (attr.bold) chunk = `<strong>${chunk}</strong>`;
    if (attr.italic) chunk = `<em>${chunk}</em>`;
    if (attr.underline) chunk = `<u>${chunk}</u>`;
    if (attr.strike) chunk = `<s>${chunk}</s>`;
    if (attr.color || attr.background) {
      const style = [
        attr.color ? `color:${escapeHtml(attr.color)}` : "",
        attr.background ? `background:${escapeHtml(attr.background)}` : "",
      ].filter(Boolean).join(";");
      chunk = `<span style="${style}">${chunk}</span>`;
    }
    if (attr.link) {
      const href = safeHref(attr.link);
      if (href) chunk = `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${chunk}</a>`;
    }
    html += chunk;
  }
  return html;
}

async function renderBlock(
  block: BlockModel,
  collector: AssetCollector,
  knownPages: Set<string>,
  pageTitles: Map<string, string>,
): Promise<string> {
  const f = block.flavour;
  const p = block.props || {};
  const renderChildren = async () => {
    const parts: string[] = [];
    for (const child of block.children || []) {
      parts.push(await renderBlock(child, collector, knownPages, pageTitles));
    }
    return parts.join("");
  };

  if (f === "affine:page") return renderChildren();

  if (f === "affine:note" || f === "affine:edgeless-note") {
    const inner = await renderChildren();
    return inner ? `<section class="note-block">${inner}</section>` : "";
  }

  if (f === "affine:paragraph") {
    const content = renderDeltas(p.text, knownPages, pageTitles);
    const childrenHtml = await renderChildren();
    const type = p.type || "text";
    if (/^h[1-6]$/.test(type)) return `<${type}>${content}</${type}>${childrenHtml}`;
    if (type === "quote") return `<blockquote><p>${content}</p>${childrenHtml}</blockquote>`;
    if (!content && !childrenHtml) return `<p class="empty-line">&nbsp;</p>`;
    return `<p>${content}</p>${childrenHtml ? `<div class="nested">${childrenHtml}</div>` : ""}`;
  }

  if (f === "affine:list") {
    const content = renderDeltas(p.text, knownPages, pageTitles);
    const childrenHtml = await renderChildren();
    const type = p.type || "bulleted";
    if (type === "todo") {
      const checked = p.checked ? " checked disabled" : " disabled";
      return `<div class="list-item todo"><input type="checkbox"${checked} /><span>${content}</span></div>${childrenHtml ? `<div class="nested">${childrenHtml}</div>` : ""}`;
    }
    const marker = type === "numbered" ? "•" : type === "toggle" ? "▸" : "•";
    const cls = type === "numbered" ? "list-item numbered" : "list-item bulleted";
    return `<div class="${cls}"><span class="list-marker">${marker}</span><div>${content}${childrenHtml ? `<div class="nested">${childrenHtml}</div>` : ""}</div></div>`;
  }

  if (f === "affine:code") {
    const raw = p.text?.toString?.() ?? "";
    const lang = escapeHtml(p.language || "");
    const caption = p.caption ? `<figcaption>${escapeHtml(p.caption)}</figcaption>` : "";
    return `<figure class="code-block"><pre><code${lang ? ` data-lang="${lang}"` : ""}>${escapeHtml(raw)}</code></pre>${caption}</figure>`;
  }

  if (f === "affine:divider") return "<hr />";

  if (f === "affine:callout") {
    const inner = await renderChildren();
    return `<aside class="callout">${inner}</aside>`;
  }

  if (f === "affine:image") {
    const asset = await resolveAssetUrl(collector, p.sourceId, p.caption || "image", "image/png");
    const caption = p.caption ? `<figcaption>${escapeHtml(p.caption)}</figcaption>` : "";
    if (!asset) return `<figure class="media-missing"><span>[Image unavailable]</span>${caption}</figure>`;
    return `<figure class="media-block"><img src="${escapeHtml(asset.src)}" alt="${escapeHtml(p.caption || asset.filename)}" loading="lazy" />${caption}</figure>`;
  }

  if (f === "affine:attachment") {
    const name = p.name || "Attachment";
    const type = p.type || "";
    const asset = await resolveAssetUrl(collector, p.sourceId, name, type);
    const sizeLabel = formatBytes(p.size || asset?.size);
    if (!asset) {
      return `<div class="attachment-card missing"><span>${escapeHtml(name)}</span><small>Unavailable</small></div>`;
    }
    if (isVideoLike(asset.mime, name)) {
      return `<figure class="media-block video-block"><video controls playsinline preload="metadata" src="${escapeHtml(asset.src)}"></video><figcaption><span>${escapeHtml(name)}</span> <a href="${escapeHtml(asset.src)}" download="${escapeHtml(asset.filename)}">Download${sizeLabel ? ` (${sizeLabel})` : ""}</a></figcaption></figure>`;
    }
    if (isAudioLike(asset.mime, name)) {
      return `<figure class="media-block audio-block"><audio controls src="${escapeHtml(asset.src)}"></audio><figcaption><span>${escapeHtml(name)}</span> <a href="${escapeHtml(asset.src)}" download="${escapeHtml(asset.filename)}">Download${sizeLabel ? ` (${sizeLabel})` : ""}</a></figcaption></figure>`;
    }
    if (isImageLike(asset.mime, name)) {
      return `<figure class="media-block"><img src="${escapeHtml(asset.src)}" alt="${escapeHtml(name)}" loading="lazy" /><figcaption>${escapeHtml(name)}</figcaption></figure>`;
    }
    return `<a class="attachment-card" href="${escapeHtml(asset.src)}" download="${escapeHtml(asset.filename)}"><strong>${escapeHtml(name)}</strong>${sizeLabel ? `<small>${sizeLabel}</small>` : ""}</a>`;
  }

  if (f === "affine:bookmark") {
    const href = safeHref(p.url || "");
    const title = escapeHtml(p.title || p.url || "Bookmark");
    const desc = p.description ? `<small>${escapeHtml(p.description)}</small>` : "";
    return href
      ? `<a class="bookmark-card" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"><strong>${title}</strong>${desc}</a>`
      : `<div class="bookmark-card"><strong>${title}</strong>${desc}</div>`;
  }

  if (f === "affine:embed-linked-doc" || f === "affine:embed-synced-doc") {
    const refId = p.pageId || "";
    const label = escapeHtml(pageTitles.get(refId) || "Linked page");
    if (refId && knownPages.has(refId)) {
      return `<a class="linked-doc-card" href="#page-${encodeURIComponent(refId)}" data-page-link="${escapeHtml(refId)}">${label}</a>`;
    }
    return `<div class="linked-doc-card">${label}</div>`;
  }

  if (f === "affine:surface") {
    const entries: string[] = [];
    const elMap = p.elements?._map;
    const rawValues = elMap
      ? [...elMap.values()]
      : p.elements?.value
        ? [...p.elements.value]
        : [];
    for (const raw of rawValues) {
      if (!raw || typeof raw !== "object") continue;
      const el = raw as { type?: string; text?: { toString?: () => string }; title?: { toString?: () => string } };
      const text = (el.text?.toString?.() ?? el.title?.toString?.() ?? "").trim();
      if (text) entries.push(`<li><span class="canvas-tag">${escapeHtml(el.type || "item")}</span> ${escapeHtml(text)}</li>`);
    }
    const childrenHtml = await renderChildren();
    if (!entries.length && !childrenHtml) return "";
    return `<section class="canvas-section"><h3>Canvas content</h3>${entries.length ? `<ul class="canvas-items">${entries.join("")}</ul>` : ""}${childrenHtml}</section>`;
  }

  return renderChildren();
}

async function extractPageHtml(
  workspace: ExportWorkspace,
  pageId: string,
  collector: AssetCollector,
  knownPages: Set<string>,
  pageTitles: Map<string, string>,
): Promise<string> {
  const handle = workspace.docs.open(pageId);
  try {
    await handle.doc.waitForSyncReady();
    const store = handle.doc.blockSuiteDoc;
    const prevBlobSync = collector.blobSync;
    collector.blobSync = store.blobSync ?? prevBlobSync;
    const root = store.root;
    if (!root) return `<p class="empty-page">This page is empty.</p>`;
    const html = await renderBlock(root, collector, knownPages, pageTitles);
    return html || `<p class="empty-page">This page is empty.</p>`;
  } finally {
    handle.release();
  }
}

function buildTreeFromRows(
  allRows: FolderRow[],
  parentId: string | null,
  pageMap: Map<string, ExportPage>,
  ancestors: Set<string>,
): TreeNode[] {
  const target = normParent(parentId);
  const siblings = allRows
    .filter(r => normParent(r.parentId) === target && !ancestors.has(r.id))
    .sort(byIndex);
  const out: TreeNode[] = [];
  for (const row of siblings) {
    if (row.type === "doc") {
      const page = pageMap.get(row.data);
      if (page) out.push({ kind: "page", id: page.id, title: page.title });
    } else if (row.type === "folder") {
      out.push({
        kind: "folder",
        id: row.id,
        name: row.data || "Folder",
        children: buildTreeFromRows(allRows, row.id, pageMap, new Set([...ancestors, row.id])),
      });
    }
  }
  return out;
}

function collectPages(nodes: TreeNode[], seen = new Set<string>(), out: ExportPage[] = []): ExportPage[] {
  for (const node of nodes) {
    if (node.kind === "page") {
      if (!seen.has(node.id)) {
        seen.add(node.id);
        out.push({ id: node.id, title: node.title });
      }
    } else {
      collectPages(node.children, seen, out);
    }
  }
  return out;
}

const exportStyles = `
:root { color-scheme: light; --bg: #ffffff; --sidebar: #f6f8fa; --border: #dfe5ea; --text: #1f2933; --muted: #5a6a78; --accent: #2563eb; --accent-soft: #eff6ff; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: var(--text); background: var(--bg); line-height: 1.6; }
.layout { display: flex; min-height: 100vh; }
.sidebar { width: 290px; flex-shrink: 0; border-right: 1px solid var(--border); background: var(--sidebar); padding: 16px 12px; position: sticky; top: 0; height: 100vh; overflow-y: auto; }
.sidebar h1 { font-size: 16px; margin: 0 0 10px; padding: 0 6px; overflow-wrap: anywhere; }
.search { width: 100%; padding: 7px 10px; margin-bottom: 12px; border: 1px solid var(--border); border-radius: 6px; font: inherit; font-size: 13px; background: #fff; }
.tree { list-style: none; margin: 0; padding: 0; }
.tree ul { list-style: none; margin: 0; padding-left: 14px; border-left: 1px solid var(--border); }
.tree details > summary { cursor: pointer; padding: 5px 6px; border-radius: 5px; font-size: 14px; font-weight: 600; color: var(--text); user-select: none; }
.tree details > summary:hover { background: #e8eef3; }
.nav-page { display: block; width: 100%; text-align: left; padding: 5px 8px; border: 0; border-radius: 5px; background: transparent; color: var(--text); font: inherit; font-size: 13.5px; cursor: pointer; text-decoration: none; overflow-wrap: anywhere; }
.nav-page:hover { background: #e8eef3; }
.nav-page.active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.main { flex: 1; min-width: 0; padding: 36px clamp(20px, 5vw, 64px); max-width: 900px; }
.single-page { max-width: 820px; margin: 0 auto; padding: 40px clamp(20px, 5vw, 48px); }
.page-article { display: none; }
.page-article.active, .single-page .page-article { display: block; }
.page-title { font-size: 2rem; line-height: 1.2; margin: 0 0 24px; padding-bottom: 12px; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6 { margin: 1.4em 0 0.5em; line-height: 1.3; }
p { margin: 0.6em 0; }
.empty-line { margin: 0.25em 0; }
blockquote { margin: 1em 0; padding: 8px 16px; border-left: 3px solid var(--accent); background: #f8fafc; color: #334155; border-radius: 0 6px 6px 0; }
.nested { padding-left: 22px; }
.list-item { display: flex; gap: 8px; align-items: flex-start; margin: 4px 0; }
.list-marker { width: 18px; text-align: center; flex-shrink: 0; color: var(--muted); }
.list-item.todo input { margin-top: 5px; }
.code-block { margin: 1em 0; }
pre { background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 8px; overflow-x: auto; font-size: 13px; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 0.9em; }
pre code { background: transparent; padding: 0; }
hr { border: 0; border-top: 1px solid var(--border); margin: 20px 0; }
.callout { margin: 1em 0; padding: 12px 16px; border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 8px; }
.media-block { margin: 16px 0; }
.media-block img, .media-block video { display: block; max-width: 100%; height: auto; border-radius: 8px; border: 1px solid var(--border); background: #000; }
.media-block audio { width: 100%; }
.media-block figcaption { margin-top: 6px; font-size: 13px; color: var(--muted); display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.media-block figcaption a { color: var(--accent); text-decoration: none; }
.attachment-card, .bookmark-card, .linked-doc-card { display: flex; flex-direction: column; gap: 2px; margin: 10px 0; padding: 10px 14px; border: 1px solid var(--border); border-radius: 8px; background: #f8fafc; color: var(--text); text-decoration: none; }
.attachment-card:hover, .bookmark-card:hover, .linked-doc-card:hover { border-color: var(--accent); background: var(--accent-soft); }
.attachment-card small, .bookmark-card small { color: var(--muted); }
.page-ref { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }
.page-ref-external { color: var(--muted); }
.canvas-section { margin-top: 24px; padding-top: 16px; border-top: 1px dashed var(--border); }
.canvas-items { padding-left: 18px; }
.canvas-tag { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; background: #e2e8f0; color: #334155; padding: 1px 6px; border-radius: 4px; margin-right: 6px; }
.empty-page { color: var(--muted); font-style: italic; }
@media (max-width: 760px) {
  .layout { flex-direction: column; }
  .sidebar { width: 100%; height: auto; position: static; border-right: 0; border-bottom: 1px solid var(--border); }
  .main { padding: 24px 16px; }
}
`;

function renderSidebarTree(nodes: TreeNode[]): string {
  if (!nodes.length) return "";
  return `<ul class="tree">${nodes.map(node => {
    if (node.kind === "page") {
      return `<li><a class="nav-page" href="#page-${encodeURIComponent(node.id)}" data-page-nav="${escapeHtml(node.id)}">${escapeHtml(node.title)}</a></li>`;
    }
    return `<li><details open><summary>${escapeHtml(node.name)}</summary>${renderSidebarTree(node.children)}</details></li>`;
  }).join("")}</ul>`;
}

function buildMultiPageHtml(title: string, tree: TreeNode[], rendered: { id: string; title: string; html: string }[]) {
  const firstId = rendered[0]?.id || "";
  const articles = rendered.map((page, index) => `
    <article class="page-article${index === 0 ? " active" : ""}" id="page-${escapeHtml(page.id)}" data-page-id="${escapeHtml(page.id)}">
      <h1 class="page-title">${escapeHtml(page.title)}</h1>
      ${page.html}
    </article>`).join("\n");

  const viewerScript = `
(function(){
  var articles = Array.from(document.querySelectorAll('.page-article'));
  var navLinks = Array.from(document.querySelectorAll('[data-page-nav]'));
  function show(id) {
    if (!id) return;
    var found = articles.find(function(a){ return a.dataset.pageId === id; });
    if (!found) return;
    articles.forEach(function(a){ a.classList.toggle('active', a === found); });
    navLinks.forEach(function(l){ l.classList.toggle('active', l.dataset.pageNav === id); });
    window.scrollTo(0, 0);
  }
  function fromHash() {
    var h = location.hash || '';
    if (h.indexOf('#page-') === 0) show(decodeURIComponent(h.slice(6)));
    else if (${JSON.stringify(firstId)}) show(${JSON.stringify(firstId)});
  }
  window.addEventListener('hashchange', fromHash);
  document.addEventListener('click', function(e){
    var link = e.target.closest && e.target.closest('[data-page-link]');
    if (link) { e.preventDefault(); location.hash = '#page-' + encodeURIComponent(link.dataset.pageLink); }
  });
  var search = document.getElementById('page-search');
  if (search) {
    search.addEventListener('input', function(){
      var q = search.value.trim().toLowerCase();
      navLinks.forEach(function(l){
        var li = l.closest('li');
        var id = l.dataset.pageNav;
        var art = articles.find(function(a){ return a.dataset.pageId === id; });
        var hay = (l.textContent + ' ' + (art ? art.textContent : '')).toLowerCase();
        if (li) li.style.display = (!q || hay.indexOf(q) >= 0) ? '' : 'none';
      });
    });
  }
  fromHash();
})();`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${exportStyles}</style>
</head>
<body>
<div class="layout">
  <aside class="sidebar">
    <h1>${escapeHtml(title)}</h1>
    <input id="page-search" class="search" type="search" placeholder="Search pages…" aria-label="Search pages" />
    ${renderSidebarTree(tree)}
  </aside>
  <main class="main">${articles}</main>
</div>
<script>${viewerScript}</script>
</body>
</html>`;
}

function buildSinglePageHtml(title: string, bodyHtml: string) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${exportStyles}</style>
</head>
<body>
<main class="single-page">
  <article class="page-article active">
    <h1 class="page-title">${escapeHtml(title)}</h1>
    ${bodyHtml}
  </article>
</main>
</body>
</html>`;
}

async function downloadAsZip(title: string, indexHtml: string, collector: AssetCollector) {
  const zip = new JSZip();
  zip.file("index.html", indexHtml);
  const assetsFolder = zip.folder("assets");
  for (const asset of collector.assets.values()) {
    assetsFolder?.file(asset.filename, asset.blob);
  }
  const blob = await zip.generateAsync({ type: "blob" });
  triggerDownload(blob, `${safeFileName(title)}.zip`);
}

export async function exportAffinePage(
  workspace: ExportWorkspace,
  pageId: string,
  title: string,
  onStatus?: (msg: string) => void,
) {
  onStatus?.(`Exporting “${title}”…`);
  const pageTitles = new Map([[pageId, title]]);
  const knownPages = new Set([pageId]);

  // First try inline mode so pure text/image pages download as a single .html file.
  const collector: AssetCollector = { assets: new Map(), mode: "inline", totalInlineBytes: 0 };
  const html = await extractPageHtml(workspace, pageId, collector, knownPages, pageTitles);
  const hasHeavyMedia = [...collector.assets.values()].some(a => a.isVideo || a.isBinary) || collector.totalInlineBytes > 8 * 1024 * 1024;

  if (!hasHeavyMedia) {
    const docHtml = buildSinglePageHtml(title, html);
    triggerDownload(new Blob([docHtml], { type: "text/html;charset=utf-8" }), `${safeFileName(title)}.html`);
    onStatus?.(`Exported “${title}” as HTML.`);
    return;
  }

  // Re-render in zip mode when the page contains videos, audio, attachments, or large images.
  const zipCollector: AssetCollector = { assets: new Map(), mode: "zip", totalInlineBytes: 0 };
  const zipBody = await extractPageHtml(workspace, pageId, zipCollector, knownPages, pageTitles);
  const zipHtml = buildSinglePageHtml(title, zipBody);
  await downloadAsZip(title, zipHtml, zipCollector);
  onStatus?.(`Exported “${title}” as ZIP (with media).`);
}

async function exportTreeAsZip(
  workspace: ExportWorkspace,
  title: string,
  tree: TreeNode[],
  onStatus?: (msg: string) => void,
) {
  const orderedPages = collectPages(tree);
  if (!orderedPages.length) throw new Error("There are no pages to export.");
  const knownPages = new Set(orderedPages.map(p => p.id));
  const pageTitles = new Map(orderedPages.map(p => [p.id, p.title]));
  const collector: AssetCollector = { assets: new Map(), mode: "zip", totalInlineBytes: 0 };
  const rendered: { id: string; title: string; html: string }[] = [];

  for (let i = 0; i < orderedPages.length; i++) {
    const page = orderedPages[i];
    onStatus?.(`Exporting (${i + 1}/${orderedPages.length}): ${page.title}…`);
    const html = await extractPageHtml(workspace, page.id, collector, knownPages, pageTitles);
    rendered.push({ id: page.id, title: page.title, html });
  }

  onStatus?.("Building ZIP archive…");
  const indexHtml = buildMultiPageHtml(title, tree, rendered);
  await downloadAsZip(title, indexHtml, collector);
  onStatus?.(`Exported “${title}” (${orderedPages.length} pages, ${collector.assets.size} media files).`);
}

export async function exportAffineFolder(
  workspace: ExportWorkspace,
  table: FolderTable,
  folderId: string,
  folderName: string,
  pages: ExportPage[],
  onStatus?: (msg: string) => void,
) {
  const allRows = table.find({}).filter(r => r.type === "folder" || r.type === "doc");
  const pageMap = new Map(pages.map(p => [p.id, p]));
  const tree: TreeNode[] = [{
    kind: "folder",
    id: folderId,
    name: folderName,
    children: buildTreeFromRows(allRows, folderId, pageMap, new Set([folderId])),
  }];
  await exportTreeAsZip(workspace, folderName, tree, onStatus);
}

export async function exportAffineNotebook(
  workspace: ExportWorkspace,
  table: FolderTable,
  pages: ExportPage[],
  notebookName = "Notebook",
  onStatus?: (msg: string) => void,
) {
  const allRows = table.find({}).filter(r => r.type === "folder" || r.type === "doc");
  const pageMap = new Map(pages.map(p => [p.id, p]));
  const tree = buildTreeFromRows(allRows, null, pageMap, new Set());
  const linked = new Set(collectPages(tree).map(p => p.id));
  for (const page of pages) {
    if (!linked.has(page.id)) tree.push({ kind: "page", id: page.id, title: page.title });
  }
  await exportTreeAsZip(workspace, notebookName, tree, onStatus);
}
