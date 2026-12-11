import { activeEditor, type Block, type EditorRoot } from "./affineCanvasMedia";
import { clearWrapping, wrapParagraphs } from "./affineTextWrap";

type Layout = { width?:number; anchor?:string; x?:number; y?:number; floating?:boolean };
type MediaBlock = HTMLElement & {model:Block & {
  yBlock:{get(key:string):unknown; set(key:string,value:string):void; observe(cb:()=>void):void; unobserve(cb:()=>void):void};
}};
type Gesture = {id:number; action:string; left:number; top:number; startX:number; startY:number;
  width:number; ratio:number; moved:boolean; original:Layout; draft:Layout};
const layoutKey="leafmark:document-media";
const mediaSelector="affine-image, affine-attachment";
const clamp=(n:number, max:number)=>Math.max(0,Math.min(n,max));

function readLayout(block:MediaBlock):Layout {
  const raw=block.model.yBlock.get(layoutKey);
  if(typeof raw!=="string") return {};
  try { return JSON.parse(raw) || {}; } catch { return {}; }
}

function picture(block:Element) {
  return block.querySelector<HTMLImageElement|HTMLVideoElement>("video,img.drag-target");
}

function anchors(block:MediaBlock) {
  return Array.from(block.parentElement!.children).filter((sibling):sibling is HTMLElement =>
    sibling.matches("affine-paragraph,affine-list"));
}

function nearestAnchor(block:MediaBlock, top:number) {
  let best:HTMLElement|undefined, distance=Infinity;
  for(const paragraph of anchors(block)) {
    const box=paragraph.getBoundingClientRect();
    const delta=Math.max(0,box.top-top,top-box.bottom);
    if(delta<distance) {best=paragraph;distance=delta;}
  }
  return best;
}

function atPoint(block:MediaBlock, left:number, top:number, width:number):Layout {
  const box=block.parentElement!.getBoundingClientRect();
  const anchor=nearestAnchor(block,top);
  return {floating:true, width, anchor:anchor?.dataset.blockId,
    x:clamp(left-box.left,box.width-width)/Math.max(1,box.width-width),
    y:top-(anchor?.getBoundingClientRect().top ?? box.top)};
}

function bindHistory(doc:Document, iframe:HTMLIFrameElement, current:()=>string) {
  const parent=iframe.ownerDocument;
  function key(event:KeyboardEvent) {
    if(event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const k=event.key.toLowerCase();
    if(k!=="z" && !(k==="y" && !event.shiftKey)) return;
    const target=event.target as HTMLElement;
    if(target.closest?.('input,textarea,[role="textbox"]') || target.isContentEditable) return;
    const editor=activeEditor(doc);
    if(!editor || editor.store.id!==current() || editor.store.readonly) return;
    if(target.ownerDocument===doc && editor.contains(target) && !target.closest("video")) return;
    if(target.ownerDocument===parent && target!==parent.body && !target.closest(".affine-trial")) return;
    const redo=k==="y" || event.shiftKey;
    if(redo ? !editor.store.canRedo : !editor.store.canUndo) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(redo) editor.store.redo(); else editor.store.undo();
  }
  parent.addEventListener("keydown",key,true);
  doc.addEventListener("keydown",key,true);
  return ()=>{parent.removeEventListener("keydown",key,true);doc.removeEventListener("keydown",key,true);};
}

export function bindDocumentMedia(doc:Document, iframe:HTMLIFrameElement, current:()=>string) {
  const removeHistory=bindHistory(doc,iframe,current);
  const win=doc.defaultView!;
  const frame=doc.createElement("div");
  frame.className="lm-media-frame";
  frame.hidden=true;
  const bar=doc.createElement("div");
  bar.className="lm-media-bar";
  const menu=doc.createElement("div");
  menu.className="lm-media-menu";
  menu.setAttribute("role","menu");
  menu.setAttribute("aria-label","Media layout");
  menu.hidden=true;
  function button(parent:HTMLElement,label:string,text:string) {
    const b=doc.createElement("button");
    b.type="button"; b.textContent=text; b.setAttribute("aria-label",label); b.title=label;
    parent.append(b);
    return b;
  }
  const move=button(bar,"Move media","Move");
  move.dataset.move="";
  const options=button(bar,"Media layout options","\u22ef");
  options.setAttribute("aria-haspopup","menu");
  bar.append(menu);
  const normal=button(menu,"Normal","Normal");
  const wrap=button(menu,"Move freely with square text wrapping","Move freely \u00b7 Wrap text");
  const remove=button(menu,"Delete media","Delete");
  remove.setAttribute("role","menuitem");
  for(const b of [normal,wrap]) b.setAttribute("role","menuitemradio");
  frame.append(bar);
  for(const edge of ["top","right","bottom","left"]) {
    const grip=doc.createElement("span");
    grip.dataset.move="";grip.dataset.edge=edge;
    frame.append(grip);
  }
  for(const [corner,name] of [["nw","top left"],["ne","top right"],["sw","bottom left"],["se","bottom right"]]) {
    button(frame,"Resize "+name,"").dataset.corner=corner;
  }
  doc.body.append(frame);
  let selected:MediaBlock|null=null, editor:EditorRoot|null=null, gesture:Gesture|null=null;
  let rendering=0;
  let subscription:{unsubscribe():void}|undefined;
  const containers=new Set<HTMLElement>();
  const observedBlocks=new Map<MediaBlock,MediaBlock["model"]["yBlock"]>();
  function closeMenu() { menu.hidden=true;options.setAttribute("aria-expanded","false"); }
  function select(block:MediaBlock|null) {
    if(block!==selected) closeMenu();
    selected=block;
    schedule();
  }
  function save(block:MediaBlock,value:Layout) {
    if(editor?.store.readonly!==false || activeEditor(doc)!==editor || !block.isConnected) return;
    const store=editor.store;
    store.captureSync();
    store.transact(()=>{
      if(!value.floating) {
        const old=readLayout(block);
        const anchor=old.floating && old.anchor && store.getModelById(old.anchor);
        const parent=block.model.parent;
        if(anchor && parent && anchor.parent?.id===parent.id &&
          parent.children[parent.children.findIndex(child=>child.id===anchor.id)+1]?.id!==block.model.id) {
          store.moveBlocks([block.model],parent,anchor,false);
        }
      }
      block.model.yBlock.set(layoutKey,JSON.stringify(value));
    });
    store.captureSync();
    schedule();
  }
  function render() {
    rendering=0;
    const active=activeEditor(doc);
    const root=active?.matches("affine-page-root") ? active : null;
    if(root!==editor) {
      subscription?.unsubscribe();
      if(editor) clearWrapping(editor);
      containers.clear();
      selected=null;gesture=null;closeMenu();
      editor=root;
      subscription=root?.store.slots.yBlockUpdated.subscribe(schedule);
    }
    for(const [block,map] of observedBlocks) if(!root?.contains(block)) {
      map.unobserve(schedule);observedBlocks.delete(block);
    }
    if(!root) { frame.hidden=true;return; }
    const boxes=new Map<HTMLElement,DOMRect[]>();
    for(const block of root.querySelectorAll<MediaBlock>(mediaSelector)) {
      const player=picture(block);
      if(!player || !block.model) continue;
      if(!observedBlocks.has(block)) {
        block.model.yBlock.observe(schedule);
        observedBlocks.set(block,block.model.yBlock);
      }
      const value=block===selected && gesture ? gesture.draft : readLayout(block);
      const parent=block.parentElement!;
      block.classList.toggle("lm-doc-media",!!value.width);
      if(value.width) block.style.setProperty("--lm-width",Math.max(1,value.width)+"px");
      block.toggleAttribute("data-floating",!!value.floating);
      if(!value.floating) continue;
      parent.classList.add("lm-wrap-container");
      const area=parent.getBoundingClientRect();
      const width=Math.min(area.width,value.width || 360);
      const anchor=anchors(block).find(el=>el.dataset.blockId===value.anchor);
      const top=Math.max(0,(anchor?.getBoundingClientRect().top ?? area.top)-area.top+(value.y || 0));
      block.style.setProperty("--lm-left",(clamp(value.x || 0,1)*(area.width-width))+"px");
      block.style.setProperty("--lm-top",top+"px");
      const list=boxes.get(parent) ?? [];
      list.push(player.getBoundingClientRect());boxes.set(parent,list);
    }
    for(const parent of containers) if(!boxes.has(parent)) {
      clearWrapping(parent); parent.classList.remove("lm-wrap-container"); parent.style.minHeight=""; containers.delete(parent);
    }
    for(const [parent,rects] of boxes) {
      containers.add(parent);
      parent.style.minHeight=Math.ceil(Math.max(...rects.map(r=>r.bottom))-parent.getBoundingClientRect().top)+"px";
      wrapParagraphs(parent,rects);
    }
    if(selected && !root.contains(selected)) {
      selected=Array.from(root.querySelectorAll<MediaBlock>(mediaSelector)).find(block=>block.model?.id===selected?.model.id) ?? null;
    }
    if(selected && !doc.fullscreenElement && root.contains(selected) && !root.store.readonly) {
      const player=picture(selected);
      if(player) {
        const b=player.getBoundingClientRect(),floating=(gesture?.draft ?? readLayout(selected)).floating;
        frame.hidden=!gesture && (b.bottom<48 || b.top>win.innerHeight || b.right<0 || b.left>win.innerWidth);
        bar.style.top=b.top<76 ? Math.max(4,56-b.top)+"px" : "";
        bar.style.bottom=b.top<76 ? "auto" : "";
        Object.assign(frame.style,{left:b.left+"px",top:b.top+"px",width:b.width+"px",height:b.height+"px"});
        frame.toggleAttribute("data-floating",!!floating);
        move.hidden=!floating;
        normal.setAttribute("aria-checked",String(!floating));wrap.setAttribute("aria-checked",String(!!floating));
      }
    } else {if(!doc.fullscreenElement) selected=null;frame.hidden=true;}
    // A wrapped paragraph can move the anchor of a later object on the page.
    for(const block of root.querySelectorAll<MediaBlock>(".lm-doc-media[data-floating]")) {
      const value=block===selected && gesture ? gesture.draft : readLayout(block);
      const anchor=anchors(block).find(el=>el.dataset.blockId===value.anchor);
      const area=block.parentElement!.getBoundingClientRect();
      const expected=Math.max(0,(anchor?.getBoundingClientRect().top ?? area.top)-area.top+(value.y || 0));
      if(Math.abs(expected-parseFloat(block.style.getPropertyValue("--lm-top")))>1) schedule();
    }
    observer.takeRecords();
  }
  function schedule() { if(!rendering) rendering=win.requestAnimationFrame(render); }
  options.onclick=()=>{menu.hidden=!menu.hidden;options.setAttribute("aria-expanded",String(!menu.hidden));if(!menu.hidden)normal.focus();};
  normal.onclick=()=>{if(selected && readLayout(selected).floating)save(selected,{width:picture(selected)?.getBoundingClientRect().width});closeMenu();options.focus();};
  remove.onclick=()=>{
    if(!selected || !editor || activeEditor(doc)!==editor || editor.store.readonly) return;
    editor.store.captureSync();
    editor.store.deleteBlock(selected.model);
    editor.store.captureSync();
    select(null);
    closeMenu();
    win.focus();
  };
  wrap.onclick=()=>{
    if(!selected) return;
    const b=picture(selected)!.getBoundingClientRect(), area=selected.parentElement!.getBoundingClientRect();
    if(!readLayout(selected).floating) {
      const w=Math.min(b.width,area.width*.48);
      const anchor=nearestAnchor(selected,b.top);
      save(selected,atPoint(selected,area.left+(area.width-w)/2,anchor?.getBoundingClientRect().top ?? b.top,w));
    }
    closeMenu();options.focus();
  };
  function down(event:PointerEvent) {
    const el=event.target as Element;
    if(!el.closest || event.button!==0 || !event.isPrimary || gesture) return;
    let control=el.closest<HTMLElement>("[data-corner],[data-move]");
    if(!frame.contains(el)) {
      const block=el.closest<MediaBlock>(mediaSelector);
      select(block && editor?.contains(block) && picture(block) ? block : null);
      // The video picture overlay targets its container. The playback strip
      // targets the video itself and keeps receiving native player input.
      if(!selected?.hasAttribute("data-floating") ||
        !(el.closest(".resizable-img") || el.matches(".affine-attachment-embed-container:has(> video)"))) return;
      control=el as HTMLElement;
    }
    if(!control || !selected || !editor || editor.store.readonly) return;
    const player=picture(selected)!;
    const rect=player.getBoundingClientRect();
    const original=readLayout(selected);
    const ratio="videoWidth" in player && player.videoWidth ? player.videoHeight/player.videoWidth :
      "naturalWidth" in player && player.naturalWidth ? player.naturalHeight/player.naturalWidth : rect.height/rect.width;
    gesture={id:event.pointerId,action:control.dataset.corner || "move",left:rect.left,top:rect.top,
      startX:event.clientX,startY:event.clientY,width:rect.width,ratio,moved:false,original,draft:original};
    closeMenu();
    frame.setPointerCapture(event.pointerId);
    event.preventDefault();event.stopImmediatePropagation();
  }
  function selectVideo(event: MouseEvent) {
    const target = event.target as Element;
    const block = target.closest?.<MediaBlock>("affine-attachment");
    if (block && editor?.contains(block) && block.querySelector("video")) select(block);
  }
  function drag(event:PointerEvent) {
    if(!selected || !gesture || event.pointerId!==gesture.id) return;
    const g=gesture,dx=event.clientX-g.startX,dy=event.clientY-g.startY;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(!g.moved && Math.hypot(dx,dy)<4) return;
    g.moved=true;
    const moving=g.action==="move", west=g.action.endsWith("w"), north=g.action.startsWith("n");
    const dw=(dx*(west?-1:1)+dy*(north?-1:1)*g.ratio)/(1+g.ratio*g.ratio);
    const width=moving ? g.width : Math.max(32,Math.min(selected.parentElement!.clientWidth,g.width+dw));
    const left=g.left+(moving?dx:west?g.width-width:0),top=g.top+(moving?dy:north?(g.width-width)*g.ratio:0);
    g.draft=g.original.floating ? atPoint(selected,left,top,width) : {width};
    schedule();
  }
  function cancelGesture() {
    if(!gesture) return;
    const id=gesture.id;
    gesture=null;
    if(frame.hasPointerCapture(id)) frame.releasePointerCapture(id);
    schedule();
  }
  function finish(event:PointerEvent) {
    const g=gesture;
    if(!g || g.id!==event.pointerId) return;
    event.stopImmediatePropagation();
    if(event.type==="pointerup" && selected) {
      drag(event);
      if(g.moved && (event.clientX!==g.startX || event.clientY!==g.startY)) save(selected,g.draft);
    }
    cancelGesture();
  }
  function preventBlockDrag(event:DragEvent) {
    if(!gesture) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function menuKey(e:KeyboardEvent) {
    if(e.key==="Escape" && gesture) {
      e.preventDefault();e.stopImmediatePropagation();cancelGesture();return;
    }
    if(e.key==="Escape" && !menu.hidden){closeMenu();options.focus();e.stopPropagation();}
  }
  const observer=new MutationObserver(records=>{
    if(records.some(r=>!frame.contains(r.target))) schedule();
  });
  observer.observe(doc.body,{subtree:true,childList:true,characterData:true});
  const resize=new ResizeObserver(schedule);resize.observe(doc.documentElement);
  doc.addEventListener("click",selectVideo,true);
  win.addEventListener("pointerdown",down,true);
  win.addEventListener("pointermove",drag,true);
  win.addEventListener("pointerup",finish,true);
  win.addEventListener("pointercancel",finish,true);
  doc.addEventListener("scroll",schedule,true);
  doc.addEventListener("loadedmetadata",schedule,true);
  doc.addEventListener("fullscreenchange",schedule);
  win.addEventListener("dragstart",preventBlockDrag,true);
  win.addEventListener("lostpointercapture",finish,true);
  win.addEventListener("blur",cancelGesture);
  win.addEventListener("keydown",menuKey,true);
  schedule();
  return ()=>{
    for(const map of observedBlocks.values()) map.unobserve(schedule);
    observer.disconnect();resize.disconnect();subscription?.unsubscribe();win.cancelAnimationFrame(rendering);
    doc.removeEventListener("click",selectVideo,true);
    win.removeEventListener("pointerdown",down,true);win.removeEventListener("pointermove",drag,true);
    win.removeEventListener("pointerup",finish,true);win.removeEventListener("pointercancel",finish,true);
    doc.removeEventListener("scroll",schedule,true);doc.removeEventListener("loadedmetadata",schedule,true);
    if(editor) clearWrapping(editor);
    doc.removeEventListener("fullscreenchange",schedule);
    win.removeEventListener("dragstart",preventBlockDrag,true);
    win.removeEventListener("lostpointercapture",finish,true);
    win.removeEventListener("blur",cancelGesture);
    win.removeEventListener("keydown",menuKey,true);
    frame.remove();removeHistory();
  };
}
