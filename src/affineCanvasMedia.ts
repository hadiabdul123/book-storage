type Point = { x: number; y: number };
export type Block = {id:string; children:Block[]; parent?:Block};
type BlockNode = HTMLElement & {model:Block};
type Attachment = {
  id: string;
  props: { name?: string; type?: string; embed?: boolean };
};
export type EditorRoot = HTMLElement & {
  std: {clipboard:{paste(e:ClipboardEvent,store:EditorRoot["store"],parent:string,index?:number):Promise<unknown>}};
  gfx: {
    surface: { id: string };
    viewport: { center: { x: number; y: number }; zoom: number; toModelCoordFromClientCoord(p:number[]):number[] };
    selection: { set(value: {elements: string[]; editing: boolean}): void };
  };
  store: {
    id: string;
    readonly:boolean;
    slots:{yBlockUpdated:{subscribe(cb:()=>void):{unsubscribe():void}}};
    moveBlocks(blocks:Block[],parent:Block,sibling:Block,before:boolean):void;
    canUndo:boolean;
    canRedo:boolean;
    undo():void;
    redo():void;
    transact(operation:()=>void):void;
    root:Block;
    getModelById(id:string):Block|null;
    deleteBlock(block:Block):void;
    getBlocksByFlavour(type:string):{model:Block}[];
    blobSync: { set(blob: Blob): Promise<string> };
    addBlock(flavour: string, props: Record<string, unknown>, parent: string, index?:number): string;
    updateBlock(block: Attachment, props: Record<string, unknown>): void;
    captureSync(): void;
  };
};
const attachments = "affine-attachment,affine-edgeless-attachment";

export function activeEditor(doc:Document) {
  const root=doc.querySelector<EditorRoot>("affine-page-root,affine-edgeless-root");
  const route=doc.defaultView?.location.pathname.split("/").pop() || "";
  return root?.store?.id===decodeURIComponent(route) ? root : null;
}

function blockAt(root:EditorRoot, point?:Point) {
  const doc=root.ownerDocument;
  const node=point ? doc.elementFromPoint(point.x,point.y) : doc.getSelection()?.anchorNode;
  const element=node?.nodeType===1 ? node as Element : node?.parentElement;
  const block=element?.closest<BlockNode>("[data-block-id]");
  return block && root.contains(block) && block.model?.parent && !block.matches("affine-note,affine-surface,affine-edgeless-note") ? block : null;
}

function mediaType(file:File) {
  if(file.type)return file.type;
  if(/\.mp4$/i.test(file.name))return "video/mp4";
  if(/\.webm$/i.test(file.name))return "video/webm";
  const image=file.name.match(/\.(png|jpe?g|gif|webp)$/i)?.[1].toLowerCase();
  return image ? "image/"+(image==="jpg"?"jpeg":image) : "";
}

export function mediaDestination(root:EditorRoot, point?:Point, atCaret=false) {
  const canvas=root.matches("affine-edgeless-root");
  const block=blockAt(root,point);
  const inline=!canvas || (atCaret && !point && !!block?.closest('[data-editing=true]'));
  if(inline){
    const note=root.store.getBlocksByFlavour("affine:note")[0]?.model;
    const parent=block?.model.parent || note;
    if(!parent)throw new Error("The writing area is still loading.");
    const before=point && block && point.y < block.getBoundingClientRect().top+block.getBoundingClientRect().height/2;
    return {parent:parent.id,index:block ? parent.children.findIndex(m=>m.id===block.model.id)+(before?0:1) : parent.children.length};
  }
  const v=root.gfx.viewport;
  const [x,y]=point ? v.toModelCoordFromClientCoord([point.x,point.y]) : [v.center.x,v.center.y];
  return {parent:root.gfx.surface.id,center:{x,y}};
}

export async function insertMedia(canvas:EditorRoot, files:File[], destination:ReturnType<typeof mediaDestination>) {
  const doc=canvas.ownerDocument, frame=doc.defaultView as Window & typeof globalThis;
  const width=destination.center ? Math.min(360,canvas.clientWidth*.65)/canvas.gfx.viewport.zoom : 360;
  const blocks:{flavour:string; props:Record<string, unknown>}[]=[];
  for (const [index,file] of files.entries()) {
    if(file.size>50*1024*1024)throw new Error(file.name+" exceeds the 50 MB attachment limit.");
    const type=mediaType(file), image=type.startsWith("image/");
    if(!image && !type.startsWith("video/"))throw new Error("Choose an image or video file.");
    let ratio = 544 / 752;
    if (image) {
      const picture = new frame.Image();
      const url = frame.URL.createObjectURL(file);
      try {
        picture.src = url;
        await picture.decode();
        ratio = picture.naturalHeight / picture.naturalWidth;
      } finally { frame.URL.revokeObjectURL(url); }
    }
    const sourceId = await canvas.store.blobSync.set(new frame.Blob([file], {type}));
    if (!canvas.isConnected || activeEditor(doc)!==canvas) return;
    const height = width * ratio;
    const c=destination.center;
    const xywh=c && JSON.stringify([c.x-width/2+index*24,c.y-height/2+index*24,width,height]);
    const props = {sourceId, ...(xywh && {xywh}), size:file.size, width, height};
    blocks.push(image ? {flavour:"affine:image",props} : {flavour:"affine:attachment",
      props:{...props,name:file.name,type,embed:true,style:"video"}});
  }
  if(!blocks.length || canvas.store.readonly || !canvas.store.getModelById(destination.parent)) return;
  // Prepare files before committing so one drop is one undoable operation.
  canvas.store.captureSync();
  let last="";
  canvas.store.transact(()=>{
    blocks.forEach(({flavour,props},index)=>{
      const at=destination.index===undefined ? undefined : destination.index+index;
      last=canvas.store.addBlock(flavour,props,destination.parent,at);
    });
  });
  canvas.store.captureSync();
  if(destination.center && last) canvas.gfx.selection.set({elements:[last],editing:false});
}

// Older recordings and AFFiNE file drops can arrive as attachment cards.
export function prepareCanvasVideos(doc: Document) {
  const canvas = activeEditor(doc);
  if (!canvas) return;
  for (const element of canvas.querySelectorAll<HTMLElement & {model: Attachment}>(attachments)) {
    const model = element.model;
    if (!model) continue;
    const type = model.props.type || "";
    const name = model.props.name || "";
    if (!type.startsWith("video/") && !/\.(mp4|webm)$/i.test(name)) continue;
    if (!model.props.embed) {
      canvas.store.updateBlock(model, {embed:true, style:"video", type:type.startsWith("video/") ? type : /\.webm$/i.test(name) ? "video/webm" : "video/mp4"});
    }
    const video = element.querySelector("video");
    if (video && !video.playsInline) video.playsInline=true;
    if (video?.error && video.src && !element.querySelector(".original-video")) {
      const link = doc.createElement("a");
      link.className = "original-video";
      link.href = video.src;
      link.download = name;
      link.textContent = "Download original";
      video.after(link);
    }
  }
}

/** Let BlockSuite handle block and mixed text/media clipboard payloads. Pure
 * file transfers use the same insertion code as the picker, exactly once. */
export function bindTransfers(doc:Document, report:(message:string)=>void) {
  let localDrag=false;
  const dragStart=()=>{localDrag=true;};
  const dragEnd=()=>{localDrag=false;};
  function inWritingArea(root:EditorRoot, target:Element) {
    return root.contains(target) || (root.matches("affine-page-root") &&
      !!target.closest('[data-testid="page-editor-blank"]'));
  }
  function copyTransfer(frame:Window & typeof globalThis,data:DataTransfer) {
    const copy=new frame.DataTransfer();
    for(const type of Array.from(data.types))if(type!=="Files") {
      const value=data.getData(type);
      if(value)try{copy.setData(type,value);}catch{/* Ignore clipboard formats the browser will not clone. */}
    }
    for(const file of Array.from(data.files))copy.items.add(file);
    return copy;
  }
  function clipboardEvent(frame:Window & typeof globalThis,data:DataTransfer) {
    return new frame.ClipboardEvent("paste",{clipboardData:copyTransfer(frame,data),bubbles:true,cancelable:true,composed:true});
  }
  function pasteMixed(root:EditorRoot,event:Event,data:DataTransfer,drop:boolean,point:Point|undefined,target:Element,nativeText:Element|null) {
    const frame=doc.defaultView as Window & typeof globalThis;
    const paste=clipboardEvent(frame,data);
    const onCanvas=root.matches("affine-edgeless-root");
    event.preventDefault();event.stopImmediatePropagation();
    if(nativeText) {
      if(drop&&point) {
        const range=doc.caretRangeFromPoint(point.x,point.y);
        if(range){doc.getSelection()?.removeAllRanges();doc.getSelection()?.addRange(range);}
        frame.requestAnimationFrame(()=>{if(activeEditor(doc)===root)target.dispatchEvent(paste);});
      }
      return;
    }
    if(!drop&&onCanvas) {
      const v=root.gfx.viewport;
      const [x,y]=point?v.toModelCoordFromClientCoord([point.x,point.y]):[v.center.x,v.center.y];
      root.store.captureSync();
      const id=root.store.addBlock("affine:note",{xywh:JSON.stringify([x,y,440,60])},root.store.root.id);
      root.gfx.selection.set({elements:[],editing:false});
      void root.std.clipboard.paste(paste,root.store,id).then(()=>{
        if(activeEditor(doc)===root)root.gfx.selection.set({elements:[id],editing:false});
      }).catch(e=>report(e.message)).finally(()=>{
        const note=root.store.getModelById(id);
        if(note&&!note.children.length)root.store.deleteBlock(note);
        root.store.captureSync();
      });
      return;
    }
    const {parent,index}=mediaDestination(root,point);
    root.store.captureSync();
    void root.std.clipboard.paste(paste,root.store,parent,index)
      .catch(e=>report(e.message)).finally(()=>root.store.captureSync());
  }
  const onTransfer=(event:Event)=>{
    const drop=event.type==="drop";
    const data=drop ? (event as DragEvent).dataTransfer : (event as ClipboardEvent).clipboardData;
    const root=activeEditor(doc);
    const target=event.target as Element;
    if(!root || !data || !target.closest)return;
    if(!inWritingArea(root,target) && (drop || target!==doc.body))return;
    const point=drop ? {x:(event as DragEvent).clientX,y:(event as DragEvent).clientY} : undefined;
    const files=Array.from(data.files);
    const mediaFiles=files.length&&files.every(f=>/^(image|video)\//.test(mediaType(f)));
    const hasText=(data.types.includes("text/plain")&&!!data.getData("text/plain")) ||
      (data.types.includes("text/html")&&!!data.getData("text/html"));
    const mixedMediaText=!!mediaFiles&&hasText;
    const blockClipboard=data.types.some(t=>/affine|blocksuite/i.test(t)) || data.getData("text/html").includes("data-blocksuite-snapshot");
    if(blockClipboard&&!mixedMediaText)return;
    if(mixedMediaText) {
      const onCanvas=root.matches("affine-edgeless-root");
      const nativeText=target.closest("rich-text,input,textarea,[contenteditable=true]");
      if(!drop&&(!onCanvas||nativeText))return;
      if(drop&&localDrag)return;
      pasteMixed(root,event,data,drop,point,target,nativeText);
      return;
    }
    if(files.length && files.every(f=>/^(image|video)\//.test(mediaType(f)))) {
      event.preventDefault(); event.stopImmediatePropagation();
      try {void insertMedia(root,files,mediaDestination(root,point,!drop)).catch(e=>report(e.message));}
      catch(e){report(String(e));}
    } else if(!files.length && (data.types.includes("text/plain") || data.types.includes("text/html"))) {
      const frame=doc.defaultView as Window & typeof globalThis;
      const onCanvas=root.matches("affine-edgeless-root");
      const nativeText=target.closest("rich-text,input,textarea,[contenteditable=true]");
      if(!drop && (!onCanvas || nativeText || blockAt(root)?.closest('[data-editing=true]')))return;
      if(drop && localDrag)return;
      // Copy the transfer synchronously. Browsers protect its data after drop.
      const paste=clipboardEvent(frame,data);
      event.preventDefault();event.stopImmediatePropagation();
      if(onCanvas && !nativeText) {
        const v=root.gfx.viewport;
        const [x,y]=point?v.toModelCoordFromClientCoord([point.x,point.y]):[v.center.x,v.center.y];
        root.store.captureSync();
        const id=root.store.addBlock("affine:note",{xywh:JSON.stringify([x,y,440,60])},root.store.root.id);
        root.gfx.selection.set({elements:[],editing:false});
        void root.std.clipboard.paste(paste,root.store,id).then(()=>{
          if(activeEditor(doc)===root)root.gfx.selection.set({elements:[id],editing:false});
        }).catch(e=>report(e.message)).finally(()=>{
          const note=root.store.getModelById(id);
          if(note && !note.children.length)root.store.deleteBlock(note);
          root.store.captureSync();
        });
      } else if(drop && !nativeText) {
        const {parent,index}=mediaDestination(root,point);
        root.store.captureSync();
        void root.std.clipboard.paste(paste,root.store,parent,index)
          .catch(e=>report(e.message)).finally(()=>root.store.captureSync());
      } else if(drop && point){
        const range=doc.caretRangeFromPoint(point.x,point.y);
        if(range && nativeText){doc.getSelection()?.removeAllRanges();doc.getSelection()?.addRange(range);}
        // Dispatch a paste to the actual editable at the drop point.
        frame.requestAnimationFrame(()=>{if(activeEditor(doc)===root)target.dispatchEvent(paste);});
      }
    }
  };
  const allow=(e:DragEvent)=>{
    const root=activeEditor(doc);
    if(root && inWritingArea(root,e.target as Element) && e.dataTransfer?.types.some(t=>["Files","text/plain","text/html"].includes(t)))e.preventDefault();
  };
  doc.addEventListener("dragstart",dragStart,true);
  doc.addEventListener("dragend",dragEnd,true);
  doc.addEventListener("dragover",allow,true);
  doc.addEventListener("drop",onTransfer,true);
  doc.addEventListener("paste",onTransfer,true);
  return ()=>{doc.removeEventListener("dragstart",dragStart,true);doc.removeEventListener("dragend",dragEnd,true);doc.removeEventListener("dragover",allow,true);doc.removeEventListener("drop",onTransfer,true);doc.removeEventListener("paste",onTransfer,true);};
}
