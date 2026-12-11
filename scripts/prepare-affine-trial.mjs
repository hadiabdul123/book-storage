import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { execFileSync } from "node:child_process";

// Web distribution from ghcr.io/toeverything/affine:0.27.4, linux/amd64.
const digest = "c942366fd78536c81047ad5e4e5add4c7680f051e0089861e2fd86a4203141c1";
const revision = "b4c8548c09da21b2898443559a5b846f0ccf5dd8";
const archive = resolve(".local/affine-web-layer.tgz");
const output = resolve(".local/affine-public/affine-trial");
const adapterVersion = 7;
async function download(url, headers) {
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error("AFFiNE download failed: HTTP " + response.status);
  return response;
}
async function verify() {
  const hash = createHash("sha256");
  for await (const part of createReadStream(archive)) hash.update(part);
  if (hash.digest("hex") !== digest) throw new Error("Unexpected AFFiNE archive checksum.");
}
async function patchEditor(app) {
  const entryFile = join(output, "js/index.b2a3c2ab.js");
  const hover = "this.setHovering=e=>{this.hovering$.next(e)}";
  if (!app.includes(hover)) throw new Error("Review the sidebar hover setting for this AFFiNE build.");
  let editor = app.replace(hover, "this.setHovering=()=>{this.hovering$.next(false)}");
  // Keep upstream ID remapping, connector geometry and insertion. Use the
  // actual release point as the center of a dragged multi-object template.
  function replaceEditorPart(before, after) {
    if (editor.split(before).length !== 2) throw new Error("Review the pinned AFFiNE template adapter.");
    editor = editor.replace(before, after);
  }
  replaceEditorPart('_onDragEnd(){let{overlay:e,info:t,options:i}', '_onDragEnd(release){let{overlay:e,info:t,options:i}');
  for (const move of ['mousemove', 'touchmove']) {
    replaceEditorPart(`this._onDragEnd()&&(r.host.removeEventListener("${move}"`,
      `this._onDragEnd(i)&&(r.host.removeEventListener("${move}"`);
  }
  replaceEditorPart('i?.onDrop?.(o,l),this.reset()', 'i?.onDrop?.(o,l,release),this.reset()');
  replaceEditorPart('onDrop:(e,t)=>{this._insertTemplate(e.data,t)',
    `onDrop:(e,t,release)=>{const pointer=release.changedTouches?.[0]||release;
      const [x,y]=this.gfx.viewport.toModelCoordFromClientCoord([pointer.clientX,pointer.clientY]);
      t.x=x-t.w/2;t.y=y-t.h/2;this._insertTemplate(e.data,t)`);
  replaceEditorPart('if("template"===t){let e,t=[...y,...b].map(e=>n.z.deserialize(e.xywh)),i=(0,a.ql)(t);i&&(i.x+=i.w+20/v.zoom,',
    'const drop=i||v.center;if("template"===t){let e,i=drop;i&&(');
  replaceEditorPart('t={x:i.x-r.x,y:i.y-r.y},r.x=i.x,r.y=i.y','t={x:i.x-r.w/2-r.x,y:i.y-r.h/2-r.y},r.x+=t.x,r.y+=t.y');
  // Collect this job's remapped block and surface IDs during its synchronous commit.
  // Avoid selecting items created concurrently by another client.
  replaceEditorPart('let i=await a.insertTemplate(e.content);if(i&&"template"===e.type){let e=20/this.gfx.viewport.zoom;this.gfx.viewport.setViewportByBound(i,[e,e,e,e],!0)}',
    `const ids=[],commit=a._insertToDoc.bind(a);a._insertToDoc=rows=>{
      for(const row of rows){if(row.modelData)ids.push(row.modelData.id);
        if(row.flavour==="affine:surface")ids.push(...Object.keys(row.json.props.elements||{}));}
      commit(rows);
    };this.edgeless.store.captureSync();await a.insertTemplate(e.content);this.edgeless.store.captureSync();
    requestAnimationFrame(()=>{if(this.edgeless.isConnected)this.gfx.selection.set({elements:ids.filter(id=>{const m=this.gfx.getElementById(id);return m&&m.xywh&&!m.group}),editing:false})});`);
  await writeFile(entryFile, editor);
}
async function prepare() {
  await mkdir(".local", { recursive: true });
  try { await verify(); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    const { token } = await (await download("https://ghcr.io/token?scope=repository:toeverything/affine:pull")).json();
    const layer = await download("https://ghcr.io/v2/toeverything/affine/blobs/sha256:" + digest, { Authorization: "Bearer " + token });
    await pipeline(layer.body, createWriteStream(archive + ".part"));
    await rename(archive + ".part", archive);
    await verify();
  }
  // This adapter update changes only the main editor bundle. On an existing
  // verified installation, read its original directly from the pinned layer.
  if (installed.revision === revision && installed.adapterVersion === 6) {
    const app = execFileSync("tar", ["-xOf", archive, "app/static/js/index.b2a3c2ab.js"],
      { encoding:"utf8", maxBuffer:20 * 1024 * 1024 });
    await patchEditor(app);
    await writeFile(join(output,"entry.json"), JSON.stringify({...installed,adapterVersion}));
    return;
  }
  const staging = await mkdtemp(resolve(".local/affine-extract-"));
  try {
    // Extract all static siblings because the official archive hard-links shared assets.
    execFileSync("tar", ["-xf", archive, "-C", staging, "app/static"], { stdio: "inherit" });
    const web = join(staging, "app/static");
    await mkdir(output, { recursive: true });
    await cp(web, output, { recursive: true, filter: path => !["admin", "mobile", "index.html", "selfhost.html"].some(s => path === join(web, s)) });
    // Lottie's SVG renderer can requeue the same unresolved parent forever when
    // animation expressions are unavailable. Retry on the next render frame.
    const vendor = join(output, "js/vendor.568867a4.js");
    const js = await readFile(vendor, "utf8");
    const before = "SVGRendererBase.prototype.checkPendingElements=function(){for(;this.pendingElements.length;)";
    if (!js.includes(before)) throw new Error("The pinned Lottie compatibility patch needs review.");
    await writeFile(vendor, js.replace(before, "SVGRendererBase.prototype.checkPendingElements=function(){for(var remaining=this.pendingElements.length;remaining-->0&&this.pendingElements.length;)"));
    await patchEditor(await readFile(join(web, "js/index.b2a3c2ab.js"), "utf8"));
    for (const name of (await readdir(output)).filter(name => name.endsWith(".css"))) {
      const path = join(output, name);
      await writeFile(path, (await readFile(path, "utf8")).replaceAll('url(/assets/', 'url(./assets/').replaceAll('url("/assets/', 'url("./assets/'));
    }
    for (const file of ["LICENSE", "LICENSE-MIT"]) {
      let contents;
      try { contents = await readFile(resolve(".local/affine-v0.27.4", file)); }
      catch { contents = await (await download("https://raw.githubusercontent.com/toeverything/AFFiNE/" + revision + "/" + file)).text(); }
      await writeFile(join(output, file + ".txt"), contents);
    }
    const upstream = await readFile(join(web, "selfhost.html"), "utf8");
    const scripts = [...upstream.matchAll(/<script src="\/([^"]+)"/g)].map(m => m[1]);
    const styles = [...upstream.matchAll(/<link href="\/([^"]+\.css)" rel="stylesheet"/g)].map(m => m[1]);
    if (!scripts.length || !styles.length) throw new Error("AFFiNE entry files missing");
    await writeFile(join(output, "frame.html"), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="emotion-insertion-point" content=""><title>Leafmark notebooks</title></head><body><div id="app"></div></body></html>');
    await writeFile(join(output, "entry.json"), JSON.stringify({ revision, adapterVersion, scripts, styles }));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
const installed = JSON.parse(await readFile(join(output, "entry.json"), "utf8").catch(() => "{}"));
if (installed.revision !== revision || installed.adapterVersion !== adapterVersion) await prepare();
