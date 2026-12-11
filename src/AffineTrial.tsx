import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowLeft, PanelsTopLeft, Plus, X } from "lucide-react";
import { db, get, list } from "./db";
import { trialSync, type AffineStorage } from "./affineTrialSync";
import { cloud } from "./sync";
import { orderedNotebooks, orderedPages, orderedSections } from "./reordering";
import { defaultSectionId, noteSection } from "./notebookSections";
import { plainText } from "./richText";
import type { NotebookNote } from "./researchTypes";
import { notebookMediaList } from "./notebookMediaStore";
import { type RichNode } from "./model";
import { activeEditor, bindTransfers, insertMedia, mediaDestination, prepareCanvasVideos } from "./affineCanvasMedia";
import {NotebookTree,type FolderRow,type FolderTable} from "./AffineNotebookTree";
import { bindDocumentMedia } from "./affineDocumentMedia";
import mediaStyles from "./affineDocumentMedia.css?inline";
import "./research.css";
import "./affineTrial.css";

const assetBase = new URL(import.meta.env.BASE_URL + "affine-trial/", location.origin).pathname;
const revision = "b4c8548c09da21b2898443559a5b846f0ccf5dd8";
type TrialDoc = {
  waitForSyncReady(): Promise<void>;
  changeDocTitle(value: string): void;
  blockSuiteDoc: {
    getAllModels(): {props:{pageId?:string; text?:{toDelta():{attributes?:{reference?:{pageId?:string}}}[]}}}[];
    getBlocksByFlavour(flavour: string): { id: string; model: { props: { text?: { insert(text: string, offset: number, attributes?: Record<string, unknown>): void; length: number; toDelta(): {attributes?:{reference?:{pageId?:string}}}[] } } } }[];
    addBlock(flavour: string, props: Record<string, unknown>, parent: string): string;
  };
};
type PageRecord = { id: string; title$: { value:string }; trash$: {value:boolean}; properties$: {value:{journal?:string; isTemplate?:boolean}} };
type Workspace = {
  id: string;
  flavour: string;
  setName(name: string): void;
  docCollection: { meta: { initialize(): void } };
  rootYDoc: { once(event: "update", cb: (bin: Uint8Array) => void): void; getMap(key: string): Map<string, boolean> };
  engine: AffineStorage;
  docs: {
    docPropertiesStore:{dbService:{db:{folders:FolderTable}}};
    list: { docs$: {value:PageRecord[]}; doc$(id: string): { value?: PageRecord } };
    changeDocTitle(id:string,title:string):Promise<void>;
    createDoc(options: { id?: string; title?: string }): PageRecord;
    open(id: string): { doc: TrialDoc; release(): void };
    addLinkedDoc(parent: string, child: string): Promise<void>;
  };
};
type Frame = Window & typeof globalThis & { currentWorkspace?: Workspace; workbench?: { openDoc(id: string | {docId:string;mode:"edgeless" | "page"}): void; openAll():void } };

async function boot(frame: Frame, workspaceId: string) {
  const entry = await fetch(assetBase + "entry.json").then(r => r.json());
  if (entry.revision !== revision || entry.adapterVersion !== 7) throw new Error("The installed notebook frontend does not match the pinned release.");
  const doc = frame.document;
  const addMeta = (name: string, content: string) => {
    const tag = doc.createElement("meta"); tag.name = name; tag.content = content; doc.head.append(tag);
  };
  const policy = doc.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  const assets = location.origin + assetBase;
  policy.content = "default-src 'none'; script-src " + assets + " 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' data:; connect-src " + assets + " blob: data:; worker-src 'self' blob:; frame-src 'none'; form-action 'none'; base-uri 'self'";
  doc.head.append(policy);
  const trialStyle = doc.createElement("style");
  trialStyle.textContent = '[data-testid="local-demo-tips"], [data-testid="open-in-app-card"], [data-testid="app-sidebar-wrapper"], [data-testid^="app-sidebar-arrow-button"], [data-testid="app-sidebar-float-mask"], [data-testid="journal-week-picker"], [data-testid="starter-bar"] { display:none !important } .affine-attachment-embed-container video { object-fit:contain !important }';
  trialStyle.textContent += mediaStyles;
  doc.head.append(trialStyle);
  addMeta("env:isSelfHosted", "true"); addMeta("env:publicPath", assetBase); addMeta("env:subPath", assetBase);
  frame.localStorage.setItem("affine-local-workspace", JSON.stringify([workspaceId]));
  frame.localStorage.setItem("global-state:open-link-mode", JSON.stringify("open-in-web"));
  const settingsKey = "global-state:editor-setting";
  const savedSettings = JSON.parse(frame.localStorage.getItem(settingsKey) || "{}");
  frame.localStorage.setItem(settingsKey, JSON.stringify({
    fullWidthLayout:"true", displayDocInfo:"false", displayBiDirectionalLink:"false",
    displayAddIconOption:"false", ...savedSettings,
  }));
  frame.history.replaceState(null, "", assetBase + "workspace/" + encodeURIComponent(workspaceId) + "/all");
  for (const file of entry.styles) {
    const link = doc.createElement("link"); link.rel = "stylesheet"; link.href = assetBase + file; doc.head.append(link);
  }
  for (const file of entry.scripts) {
    await new Promise<void>((resolve, reject) => {
      const script = doc.createElement("script");
      script.src = assetBase + file; script.onload = () => resolve(); script.onerror = () => reject(new Error("Unable to load notebook asset " + file));
      doc.body.append(script);
    });
  }
}

const isCopy = (id: string) => /^trial-[0-9a-f]{32}$/.test(id);

async function savedNotebooks() {
  const [books, sections, pages, media, overlays, ink] = await Promise.all([
    list("notebook"), list("notebook-section"), list("notebook-note"),
    notebookMediaList(), list("notebook-overlay"), list("ink-stroke"),
  ]);
  const paper = new Set([...media, ...overlays].map(item => item.noteId));
  for (const stroke of ink) if (stroke.target.type === "notebook") paper.add(stroke.target.noteId);
  for (const page of pages) {
    if (page.document.content?.some(node => node.type !== "paragraph" ||
      Object.entries(node.attrs ?? {}).some(([key, value]) => key !== "inkAnchor" && value != null) ||
      node.content?.some(child => child.type !== "text" || child.marks?.length))) paper.add(page.id);
  }
  return { books: books.sort(orderedNotebooks), sections: sections.sort(orderedSections), pages: pages.sort(orderedPages), paper };
}

// Keep the Leafmark record intact. The existing native document is authoritative
// after the first import, including when the user clears all of its paragraphs.
async function openSavedText(workspace: Workspace, page: NotebookNote) {
  const imports = workspace.rootYDoc.getMap("leafmark-import");
  if (imports.get(page.id)) return;
  if (!workspace.docs.list.doc$(page.id).value) workspace.docs.createDoc({id:page.id,title:page.title});
  const {doc,release} = workspace.docs.open(page.id);
  try {
    await doc.waitForSyncReady();
    if (imports.get(page.id)) return;
    const store = doc.blockSuiteDoc;
    const first = store.getBlocksByFlavour("affine:paragraph")[0]?.model.props.text;
    const note = store.getBlocksByFlavour("affine:note")[0];
    if (!first || !note) throw new Error("The page is still loading. Open it again in a moment.");
    doc.changeDocTitle(page.title);
    if (!first.length) {
      for (const [index, node] of (page.document.content ?? []).entries()) {
        const text = plainText(node);
        if (!index) { if (text) first.insert(text, 0); }
        else {
          const block = store.addBlock("affine:paragraph", {}, note.id);
          if (text) store.getBlocksByFlavour("affine:paragraph").find(p => p.id === block)?.model.props.text?.insert(text, 0);
        }
      }
    }
    imports.set(page.id,true);
  } finally {release();}
}

export function AffineTrial() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const requested = params.get("copy");
  const lastCopy = useLiveQuery(() => db.meta.get("affine-last-copy").then(value => value?.value ?? ""), []);
  const resume = params.has("resume");
  const id = requested ?? (resume ? lastCopy : "") ?? "";
  const saved = useLiveQuery(savedNotebooks, []);
  const importing = useRef(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false), [error, setError] = useState(""), [activePage, setActivePage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [paperPage, setPaperPage] = useState("");
  const [pagesOpen, setPagesOpen] = useState(()=>window.innerWidth>=760);
  const [canInsert,setCanInsert] = useState(false);
  const [folders,setFolders] = useState<FolderRow[]>([]);
  const picker = useRef<{root:NonNullable<ReturnType<typeof activeEditor>>; dest:ReturnType<typeof mediaDestination>}|null>(null);
  const [showLinks,setShowLinks]=useState(false);
  const [links,setLinks]=useState<{incoming:string[];outgoing:string[];error?:string}>();
  const [pages, setPages] = useState<{id:string;title:string}[]>([]);
  const [syncStatus, setSyncStatus] = useState("");
  const [notice, setNotice] = useState("");
  const upload = useRef<HTMLInputElement>(null);
  const pendingPage = useRef("");
  const selected = useRef("");
  const pagesButton = useRef<HTMLButtonElement>(null);
  const settle = useRef<() => Promise<void>>(async () => {});
  function frame() { return frameRef.current?.contentWindow as Frame | undefined; }
  function openPage(page: string) {
    setShowLinks(false);
    const f = frame(), workspace = f?.currentWorkspace;
    if (!f?.workbench || !workspace) return;
    pendingPage.current = page;
    selected.current = page;
    if(window.innerWidth<760)setPagesOpen(false);
    setCanInsert(false); setActivePage(page);
    setPaperPage(workspace.rootYDoc.getMap("leafmark-paper").get(page) ? page : "");
    const key="leafmark-view:"+workspace.id+":"+page;
    f.workbench.openDoc({docId:page,mode:f.localStorage.getItem(key)==="edgeless"?"edgeless":"page"});
    if (!workspace.docs.list.doc$(page).value?.properties$.value.journal && !page.startsWith("section-"))
      void db.meta.put({key:"affine-last-page:" + workspace.id,value:page}).catch(e=>setNotice(e.message));
  }
  useEffect(() => {
    if (!pagesOpen) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") {setPagesOpen(false); pagesButton.current?.focus();} };
    window.addEventListener("keydown",close);
    return () => window.removeEventListener("keydown",close);
  }, [pagesOpen]);
  const workspaceId = useLiveQuery(async () => {
    if (resume && !requested && lastCopy === undefined) return undefined;
    const owner = (await db.meta.get("owner"))?.value || "local";
    if (id && (!isCopy(id) || !(await get("notebook", id)))) return null;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(owner + "/" + (id || "scratch")));
    return "leafmark-" + Array.from(new Uint8Array(hash).slice(0, 16), b => b.toString(16).padStart(2, "0")).join("");
  }, [id, requested, resume, lastCopy]);
  useEffect(()=>{
    if(!pagesOpen || !showLinks || !activePage)return;
    const workspace=frame()?.currentWorkspace;
    if(!workspace)return;
    let cancelled=false;
    setLinks(undefined);
    const read=async()=>{
      const incoming=new Set<string>(), outgoing=new Set<string>();
      const available=new Set(workspace.docs.list.docs$.value.filter(p=>!p.trash$.value).map(p=>p.id));
      for(const from of available){
        if(cancelled)return;
        const refs=new Set<string>();
        const handle=workspace.docs.open(from);
        try{
          await handle.doc.waitForSyncReady();
          if(cancelled)return;
          for(const model of handle.doc.blockSuiteDoc.getAllModels()){
            if(model.props.pageId)refs.add(model.props.pageId);
            for(const delta of model.props.text?.toDelta?.() || []){
              const id=delta.attributes?.reference?.pageId;if(id)refs.add(id);
            }
          }
        }finally{handle.release();}
        if(workspace.rootYDoc.getMap("leafmark-paper").get(from)){
          const paper=await get("notebook-note",from);
          const walk=(node:RichNode)=>{
            const source=node.attrs?.source;
            if(source?.kind==="note" && typeof source.noteId==="string")refs.add(source.noteId);
            for(const mark of node.marks||[]){
              if(mark.type!=="link" || typeof mark.attrs?.href!=="string")continue;
              try{const url=new URL(mark.attrs.href,location.href);if(url.origin===location.origin && url.hash.startsWith("#/notebooks?")){
                const note=new URLSearchParams(url.hash.split("?")[1]).get("note");if(note)refs.add(note);
              }}catch{ /* An external or malformed link is not a page reference. */ }
            }
            node.content?.forEach(walk);
          };
          if(paper)walk(paper.document);
        }
        if(refs.has(activePage))incoming.add(from);
        if(from===activePage)for(const to of refs)if(available.has(to))outgoing.add(to);
      }
      if(!cancelled)setLinks({incoming:[...incoming],outgoing:[...outgoing]});
    };
    void read().catch(e=>{if(!cancelled)setLinks({incoming:[],outgoing:[],error:String(e)});});
    return ()=>{cancelled=true;};
  },[workspaceId,activePage,pagesOpen,showLinks]);
  useEffect(() => {
    const frameElement = frameRef.current;
    if (!workspaceId || !frameElement) return;
    let stopped = false, started = false;
    const controller = new AbortController();
    let unbind: (()=>void)|undefined;
    let syncTimer: number | undefined;
    let unsubscribe: (() => void) | undefined;
    let syncNow: (() => Promise<void>) | undefined;
    const dirtyKey = "affine-pending:" + workspaceId;
    let generation = 0;
    const sync = async () => {
      if (!syncNow || stopped) return;
      const before = generation;
      try {
        await syncNow();
        if (!stopped && navigator.onLine && before === generation) await db.meta.delete(dirtyKey);
        if (!stopped) setSyncStatus(navigator.onLine && before === generation ? "Synced" : "Saved on this device");
      }
      catch (e) { if (!stopped) setSyncStatus("Saved locally. Sync unavailable: " + (e instanceof Error ? e.message : String(e))); }
    };
    let timer: number | undefined;
    const failure = (e: unknown) => { if (!stopped) setError(e instanceof Error ? e.message : String(e)); };
    setReady(false); setError(""); setActivePage("");
    const start = () => {
      if (started) return;
      started = true;
      const frame = frameElement.contentWindow as Frame;
      const deadline = Date.now() + 90000;
      let initialized = false;
      const check = async () => {
        if (stopped) return;
        const workspace = frame.currentWorkspace;
        if (workspace?.id === workspaceId && !initialized) {
          initialized = true;
          const storage = workspace.engine.doc.storage;
          if (cloud) {
            unsubscribe = storage.subscribeDocUpdate((_update, origin) => {
              if (stopped || origin === "leafmark-sync") return;
              generation++;
              void db.meta.put({key:dirtyKey,value:id || "scratch"}).catch(failure);
              setSyncStatus("Saved on this device");
            });
            syncNow = trialSync(workspaceId, workspace.engine, controller.signal); await sync();
          }
          if (stopped) return;
          if (!(await storage.getDoc(workspaceId))) {
            const update = new Promise<Uint8Array>(resolve => workspace.rootYDoc.once("update", resolve));
            workspace.setName((id && (await get("notebook", id))?.title) || "Leafmark notebooks");
            await storage.pushDocUpdate({ docId: workspaceId, bin: await update }, "leafmark-bootstrap");
          }
          await workspace.engine.doc.waitForDocLoaded(workspaceId,controller.signal);
          if (stopped) return;
          workspace.docCollection.meta.initialize();
        }
        if (!workspace || workspace.id !== workspaceId || workspace.flavour !== "local" || !frame.workbench) {
          if (Date.now() > deadline) throw new Error("The local AFFiNE workspace could not open.");
          timer = window.setTimeout(() => void check().catch(failure), 150); return;
        }
        if (id) {
          if (!stopped) await db.meta.put({ key: "affine-last-copy", value: id });
        }
        if (stopped) return;
        settle.current = async () => { await workspace.engine.doc.waitForUpdated(); await sync(); };

        const unbindTransfers = bindTransfers(frame.document, setNotice);
        const unbindMedia = bindDocumentMedia(frame.document, frameElement, () => selected.current);
        const table = workspace.docs.docPropertiesStore.dbService.db.folders;
        const refreshFolders = () => setFolders([...table.find({type:"folder"}), ...table.find({type:"doc"})]
          .map(row => ({...row, parentId:row.parentId ?? null})));
        const folderUpdates = ["folder", "doc"].map(type => table.find$({type}).subscribe(refreshFolders));
        let switchingView: {page:string;mode:string}|undefined;
        const rememberSwitch = (event:MouseEvent) => {
          const element = (event.target as Element)?.closest?.('[data-testid^="switch-"][data-testid$="-mode-button"]');
          const page = activeEditor(frame.document)?.store.id;
          if (!element || !page || page !== selected.current) return;
          const mode = element.getAttribute("data-testid") === "switch-edgeless-mode-button" ? "edgeless" : "page";
          switchingView={page,mode};
          frame.localStorage.setItem("leafmark-view:"+workspaceId+":"+page, mode);
        };
        frame.document.addEventListener("click", rememberSwitch, true);
        unbind = () => {
          unbindTransfers();
          unbindMedia();
          folderUpdates.forEach(update => update.unsubscribe());
          frame.document.removeEventListener("click", rememberSwitch, true);
        };
        const available = () => workspace.docs.list.docs$.value.filter(p => !p.trash$.value && !p.properties$.value.isTemplate);
        const catalog = await savedNotebooks();
        const managed = workspace.rootYDoc.getMap("leafmark-import");
        const visibleSaved = new Set(catalog.pages.filter(p=>id ? p.notebookId===id : !isCopy(p.notebookId) && catalog.books.some(b=>b.id===p.notebookId)).map(p=>p.id));
        const requestedPage = new URLSearchParams(location.hash.split("?")[1]).get("paper");
        if (requestedPage && visibleSaved.has(requestedPage) && catalog.paper.has(requestedPage)) {
          navigate("/notebooks?note=" + encodeURIComponent(requestedPage), { replace: true });
          return;
        }
        const requestedText = catalog.pages.find(p=>p.id===requestedPage && visibleSaved.has(p.id));
        if(requestedText) await openSavedText(workspace,requestedText);
        const last = (await db.meta.get("affine-last-page:" + workspaceId))?.value;
        if (stopped) return;
        const records = available();
        const regular = records.filter(p => !p.properties$.value.journal && !p.id.startsWith("section-") && !catalog.paper.has(p.id) && (!managed.get(p.id) || visibleSaved.has(p.id)));
        const initial = regular.find(p=>p.id === requestedPage)?.id ?? regular.find(p=>p.id === last)?.id ?? regular[0]?.id;
        // A deterministic first page also handles simultaneous initial opens on two devices.
        const firstId = "first-" + workspaceId;
        openPage(initial ?? workspace.docs.createDoc({id:workspace.docs.list.doc$(firstId).value ? undefined : firstId}).id);
        if (syncNow) { void sync(); syncTimer = window.setInterval(sync, 15000); window.addEventListener("online", sync); }
        let lastList = "";
        const follow = () => {
          if (stopped) return;
          const nextPages = available().map(p => ({id:p.id,title:p.title$.value || p.properties$.value.journal || "Untitled page"}));
          const signature = JSON.stringify(nextPages);
          if (lastList !== signature) { lastList=signature; setPages(nextPages); }
          const page = decodeURIComponent(frame.location.pathname.split("/").pop() || "");
          if (page === pendingPage.current) pendingPage.current = "";
          const editor=activeEditor(frame.document);
          if (!pendingPage.current && page !== selected.current && available().some(p=>p.id===page)) openPage(page);
          if (editor && !pendingPage.current && editor.store.id===selected.current) {
            setReady(true);
            const mode=editor.matches("affine-edgeless-root") ? "edgeless" : "page";
            if(switchingView?.page!==page || switchingView.mode===mode) {
              switchingView=undefined;
              frame.localStorage.setItem("leafmark-view:"+workspaceId+":"+page,mode);
            }
            prepareCanvasVideos(frame.document);
            for(const [value,label] of [["page","Document"],["edgeless","Canvas"]]){
              frame.document.querySelector('[data-testid="switch-'+value+'-mode-button"]')?.setAttribute("aria-label",label);
            }
          }
          setCanInsert(!!editor && !pendingPage.current && editor.store.id===selected.current);
          timer = window.setTimeout(follow, 180);
        };
        follow();
      };
      void db.meta.put({ key: "affine-workspace:" + workspaceId, value: workspaceId })
        .then(() => { if (!stopped) return boot(frame, workspaceId); }).then(check).catch(failure);
    };
    frameElement.addEventListener("load", start);
    frameElement.src = assetBase + "frame.html";
    return () => { stopped = true; unbind?.(); controller.abort(); unsubscribe?.(); settle.current = async () => {}; clearTimeout(timer); clearInterval(syncTimer); window.removeEventListener("online", sync); frameElement.removeEventListener("load", start); };
  }, [workspaceId, id, attempt]);
  function leave(path: string) {
    void settle.current().then(() => navigate(path)).catch(e => setNotice(e.message));
  }
  async function openSavedPage(page: NotebookNote, target: string) {
    if (saved?.paper.has(page.id)) {
      const params = new URLSearchParams({note:page.id, workspace:target || "main"});
      leave("/notebooks?" + params);
      return;
    }
    if (id !== target) {
      const params = new URLSearchParams({paper:page.id});
      if (target) params.set("copy",target);
      leave("/notebooks?" + params);
      return;
    }
    const workspace = frame()?.currentWorkspace;
    if (!ready || !workspace || importing.current) return;
    importing.current = true;
    try {
      await openSavedText(workspace,page);
      if (frame()?.currentWorkspace === workspace) openPage(page.id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally { importing.current = false; }
  }
  return <main className="affine-trial">
    <nav aria-label="Notebook workspace">
      <a href="#/" onClick={e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        leave("/");
      }}><ArrowLeft size={16}/>Back to Library</a>
      <button ref={pagesButton} aria-expanded={pagesOpen} aria-controls="trial-sidebar" onClick={()=>setPagesOpen(!pagesOpen)}><PanelsTopLeft size={16}/>Sidebar</button>
      {ready && <>
        <button disabled={!canInsert} onMouseDown={e=>e.preventDefault()} onClick={() => {
          const doc=frame()?.document;
          const root=doc && activeEditor(doc);
          if(!root || root.store.id!==selected.current)return;
          picker.current={root,dest:mediaDestination(root)};
          upload.current?.click();
        }}><Plus size={16}/>Insert media</button>
        <input type="file" hidden multiple ref={upload} aria-label="Insert image or video" accept="image/*,video/*" onChange={e => {
          const files = Array.from(e.currentTarget.files || []);
          e.currentTarget.value = "";
          const doc=frame()?.document, root=doc && activeEditor(doc), saved=picker.current;
          picker.current=null;
          if(!root || root.store.id!==selected.current || (saved && saved.root!==root))return;
          void insertMedia(root,files,saved?.dest??mediaDestination(root)).catch(err=>setNotice(err.message));
        }}/>
      </>}
      {paperPage && <a href={"#/notebooks?note=" + encodeURIComponent(paperPage)} onClick={e => {
        e.preventDefault();
        leave("/notebooks?note=" + encodeURIComponent(paperPage));
      }}>Open saved Leafmark note</a>}
    </nav>
    <div className="notebook-layout-native">
    {pagesOpen && <aside id="trial-sidebar" className="sheet-pages" aria-label="Notebook sidebar">
      <header><strong>Notebook</strong><button aria-label="Close sidebar" onClick={()=>{setPagesOpen(false);pagesButton.current?.focus();}}><X size={16}/></button></header>
      {saved?.books.map(book => {
        const copy = isCopy(book.id);
        const target = copy ? book.id : "";
        const notes = saved.pages.filter(p=>p.notebookId===book.id);
        const groups = saved.sections.filter(s=>s.notebookId===book.id);
        const fallback = defaultSectionId(book.id);
        if (!groups.some(s=>s.id===fallback)) groups.unshift({id:fallback,title:"Notes",notebookId:book.id,createdAt:book.createdAt,order:0});
        return <details key={book.id} className="saved-notebook" open={true}><summary>{book.title}</summary>
          {groups.map(group=><details key={group.id} open={true}><summary>{group.title}</summary>
            {notes.filter(p=>noteSection(p)===group.id || (group.id===fallback && !groups.some(s=>s.id===noteSection(p)))).map(p=>
              <button key={p.id} aria-current={p.id===activePage?"page":undefined} onClick={()=>void openSavedPage(p,target)} disabled={!ready && id===target && !saved.paper.has(p.id)}>{(id===target && pages.find(doc=>doc.id===p.id)?.title) || p.title}</button>)}
          </details>)}
          {copy && id!==target && <a href={"#/notebooks?copy="+encodeURIComponent(target)} onClick={e=>{e.preventDefault();leave("/notebooks?copy="+encodeURIComponent(target));}}>Open copy workspace</a>}
        </details>;
      })}
      {id && <a href="#/notebooks" onClick={e=>{e.preventDefault();leave("/notebooks");}}>All workspace pages</a>}
      {ready && frame()?.currentWorkspace && <NotebookTree table={frame()!.currentWorkspace!.docs.docPropertiesStore.dbService.db.folders}
        rows={folders} pages={pages.filter(p=>!p.id.startsWith("section-") && !frame()?.currentWorkspace?.rootYDoc.getMap("leafmark-import").get(p.id))} active={activePage} open={openPage}
        create={()=>frame()!.currentWorkspace!.docs.createDoc({}).id}
        rename={(id,name)=>void frame()!.currentWorkspace!.docs.changeDocTitle(id,name).catch(e=>setNotice(e.message))}/>}
      <button disabled={!activePage} aria-expanded={showLinks} onClick={()=>setShowLinks(!showLinks)}>Page links</button>
      {showLinks && <section aria-label="Page links" className="sheet-links">{!links ? <p role="status">Loading links…</p> : links.error ? <p role="alert">{links.error}</p> :
        (["incoming","outgoing"] as const).map(key=><div key={key}><strong>{key==="incoming"?"Links to this page":"Links from this page"}</strong>
          {links[key].length ? links[key].map(id=><button key={id} onClick={()=>openPage(id)}>{pages.find(p=>p.id===id)?.title||"Untitled page"}</button>) : <p>No linked pages.</p>}
        </div>)}</section>}
      <a href="#/notebooks?view=notes" onClick={e=>{e.preventDefault();leave("/notebooks?view=notes");}}>Manage saved notebooks</a>
      {cloud && syncStatus && <small role="status">{syncStatus}</small>}
    </aside>}
    <div className="notebook-stage">
    {workspaceId === null ? <div role="alert">This copy is unavailable. Choose another notebook in the sidebar.</div> : error ? <div role="alert">{error} <button onClick={() => setAttempt(n => n + 1)}>Retry</button></div> : !ready && <div role="status">Opening notebook…</div>}
    {notice && <div className="sheet-notice" role="status">{notice} <button aria-label="Dismiss" onClick={()=>setNotice("")}><X size={14}/></button></div>}
    <iframe allow="clipboard-read; clipboard-write" allowFullScreen style={{visibility:ready?"visible":"hidden"}} key={id + attempt} ref={frameRef} title="AFFiNE notebook workspace" />
    </div></div>
  </main>;
}
