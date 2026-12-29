import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Download, FilePlus, FolderPlus } from "lucide-react";
import { ItemMenu } from "./ItemMenu";
import { moveActions, type Move } from "./reordering";
import { ReorderGrip, useReorderDrag } from "./useReorderDrag";

export type FolderRow = {id:string; type:string; data:string; parentId:string|null; index:string};
export type FolderTable = {
  find$(query: Partial<FolderRow>): {subscribe(listener:()=>void):{unsubscribe():void}};
  find(query: Partial<FolderRow>): FolderRow[];
  create(row: Omit<FolderRow,"id">): FolderRow;
  get(id:string): FolderRow | null;
  update(id:string, patch:Partial<FolderRow>): void;
  delete(id:string): void;
};
type Page = {id:string; title:string};
const rootDropId = "__leafmark-root-drop__";
const orderKey = (index:number) => "a" + index.toString(36).padStart(8,"0");
const parseOrderKey = (key:string) => /^a([0-9a-z]+)$/.test(key) ? parseInt(key.slice(1), 36) : -1;
const normParent = (id?:string|null) => id || null;
const byIndex = (a:FolderRow,b:FolderRow) => a.index.localeCompare(b.index) || a.id.localeCompare(b.id);

export function NotebookTree({table, rows, pages, active, open, create, rename, trash, onExportPage, onExportFolder, onExportAll}:{
  table:FolderTable; rows:FolderRow[]; pages:Page[]; active:string; open(id:string):void;
  create():string; rename(id:string,title:string):void; trash(id:string):Promise<void>;
  onExportPage?(pageId:string):void;
  onExportFolder?(folderId:string, folderName:string):void;
  onExportAll?():void;
}) {
  const [collapsed,setCollapsed] = useState(new Set<string>());
  const pageMap = new Map(pages.map(page=>[page.id,page]));

  function allRows(): FolderRow[] {
    const found = table.find({});
    if (found.length || !rows.length) {
      return found.filter(r => r.type === "folder" || r.type === "doc").map(r => ({...r, parentId: normParent(r.parentId)}));
    }
    return rows.map(r => ({...r, parentId: normParent(r.parentId)}));
  }
  function children(parentId:string|null) {
    const target = normParent(parentId);
    return allRows().filter(row => row.parentId === target).sort(byIndex);
  }
  function nextIndex(siblings:FolderRow[]) {
    let max = -1;
    for (const row of siblings) {
      const parsed = parseOrderKey(row.index);
      if (parsed > max) max = parsed;
    }
    return max >= 0 ? max + 1 : siblings.length;
  }

  // Give loose root pages a folder-table row strictly at the bottom so they
  // keep their exact position across edits and reloads.
  useEffect(()=>{
    const all = allRows();
    const linked = new Set(all.filter(row=>row.type==="doc").map(row=>row.data));
    const missing = pages.filter(page=>!linked.has(page.id));
    if(!missing.length)return;
    const root = all.filter(row=>row.parentId===null).sort(byIndex);
    let idx = nextIndex(root);
    // Only normalize existing root rows if two share the same index or have malformed keys.
    const needsNorm = root.some((row, i) => parseOrderKey(row.index) < 0 || (i > 0 && row.index === root[i-1].index));
    if (needsNorm) {
      root.forEach((row,index)=>table.update(row.id,{parentId:null,index:orderKey(index)}));
      idx = root.length;
    }
    for(const page of missing)table.create({type:"doc",data:page.id,parentId:null,index:orderKey(idx++)});
  },[table,pages]);
  function expand(id:string) {
    setCollapsed(old=>{const next=new Set(old);next.delete(id);return next;});
  }
  function toggle(id:string) {
    setCollapsed(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next;});
  }
  function newFolder(parentId:string|null) {
    const name=window.prompt("Folder name")?.trim();
    if(!name)return;
    const target=normParent(parentId);
    const siblings=children(target);
    table.create({type:"folder",data:name,parentId:target,index:orderKey(nextIndex(siblings))});
    if(target)expand(target);
  }
  function newPage(parentId:string|null) {
    const target=normParent(parentId);
    const siblings=children(target);
    const idx=nextIndex(siblings);
    const id=create();
    table.create({type:"doc",data:id,parentId:target,index:orderKey(idx)});
    if(target)expand(target);
    open(id);
  }
  function persistOrder(parentId:string|null,ordered:FolderRow[]) {
    const target=normParent(parentId);
    ordered.forEach((row,index)=>table.update(row.id,{parentId:target,index:orderKey(index)}));
  }
  function moveWithinParent(id:string,target:Move) {
    if(typeof target==="object")return;
    const row=table.get(id);
    if(!row)return;
    const parentId=normParent(row.parentId);
    const siblings=children(parentId);
    const from=siblings.findIndex(item=>item.id===id);
    if(from<0)return;
    const [item]=siblings.splice(from,1);
    const to=typeof target==="number"?from+target:target==="first"?0:siblings.length;
    if(to<0||to>siblings.length)return;
    siblings.splice(to,0,item);
    persistOrder(parentId,siblings);
  }
  function moveByDrag(id:string,target:Move) {
    if(typeof target!=="object")return;
    const all=allRows();
    const source=all.find(row=>row.id===id);
    if(!source)return;
    const dropInto=target.inside && target.id!==rootDropId;
    const targetRow=target.id===rootDropId?undefined:all.find(row=>row.id===target.id);
    if(target.id!==rootDropId&&!targetRow)return;
    const parentId=dropInto ? targetRow?.id ?? null : normParent(targetRow?.parentId);
    if(parentId && all.find(r=>r.id===parentId)?.type!=="folder")return;
    if(source.type==="folder") {
      for(let ancestor=parentId;ancestor;ancestor=normParent(all.find(r=>r.id===ancestor)?.parentId))if(ancestor===source.id)return;
    }
    const destination=all.filter(row=>row.parentId===parentId&&row.id!==source.id).sort(byIndex);
    let at=destination.length;
    if(!dropInto&&targetRow) {
      const targetIndex=destination.findIndex(row=>row.id===targetRow.id);
      if(targetIndex<0)return;
      at=targetIndex+(target.after?1:0);
    }
    destination.splice(at,0,source);
    if(source.parentId!==parentId) {
      persistOrder(source.parentId,all.filter(row=>row.parentId===source.parentId&&row.id!==source.id).sort(byIndex));
    }
    persistOrder(parentId,destination);
    if(parentId)expand(parentId);
  }
  const drag=useReorderDrag(true,moveByDrag,false,{dragAnywhere:true});

  async function removeFolder(folder:FolderRow) {
    if(!window.confirm(`Delete “${folder.data}” and its entire folder tree? Pages that have no other folder will move to Trash.`))return;
    const all=allRows();
    const subtree=new Set<string>([folder.id]);
    let changed=true;
    while(changed){changed=false;for(const row of all)if(row.type==="folder"&&row.parentId&&subtree.has(row.parentId)&&!subtree.has(row.id)){subtree.add(row.id);changed=true;}}
    const links=all.filter(row=>row.type==="doc"&&row.parentId&&subtree.has(row.parentId));
    const removedLinks=new Set(links.map(row=>row.id));
    const pagesToTrash=[...new Set(links.map(row=>row.data))].filter(id=>!all.some(row=>row.type==="doc"&&row.data===id&&!removedLinks.has(row.id)));
    for(const id of pagesToTrash)await trash(id);
    for(const row of links)table.delete(row.id);
    for(const row of all.filter(row=>row.type==="folder"&&subtree.has(row.id)).sort((a,b)=>b.id.localeCompare(a.id)))table.delete(row.id);
  }
  function renamePage(page:Page) {
    const name=window.prompt("Page name",page.title)?.trim();
    if(name)rename(page.id,name);
  }
  function handleError(error:unknown) {
    window.alert(error instanceof Error?error.message:String(error));
  }
  function pageRow(page:Page,row?:FolderRow) {
    const id=row?.id??page.id;
    const parentId=normParent(row?.parentId);
    return <li key={id}>
      <ItemMenu title={page.title} className="tree-item" reorderId={row?.id} reorderType="page" grip={row&&<ReorderGrip title={page.title}/>} actions={[
        {label:"Rename",run:()=>renamePage(page)},
        ...(onExportPage ? [{label:"Export page (HTML)",run:()=>onExportPage(page.id)}] : []),
        ...moveActions(children(parentId),id,target=>moveWithinParent(id,target)),
        {label:"Move to Trash",danger:true,run:()=>void trash(page.id).catch(handleError)},
      ]}>
        <div className="tree-row" data-active={active===page.id}>
          <button aria-current={active===page.id?"page":undefined} onClick={()=>open(page.id)}>{page.title}</button>
        </div>
      </ItemMenu>
    </li>;
  }
  function branch(parentId:string|null,ancestors:Set<string>) {
    const target=normParent(parentId);
    const siblings=children(target).filter(row=>!ancestors.has(row.id));
    const linked=target===null?new Set(allRows().filter(row=>row.type==="doc").map(row=>row.data)):new Set<string>();
    const loose=target===null?pages.filter(page=>!linked.has(page.id)):[];
    return <ul>{siblings.map(row=>{
      if(row.type==="doc") {
        const page=pageMap.get(row.data);
        return page&&pageRow(page,row);
      }
      if(row.type!=="folder")return null;
      const actions=[
        {label:"New page",run:()=>newPage(row.id)},
        {label:"New folder",run:()=>newFolder(row.id)},
        {label:"Rename",run:()=>{const name=window.prompt("Folder name",row.data)?.trim();if(name)table.update(row.id,{data:name});}},
        ...(onExportFolder ? [{label:"Export folder (ZIP)",run:()=>onExportFolder(row.id,row.data)}] : []),
        ...moveActions(children(row.parentId),row.id,target=>moveWithinParent(row.id,target)),
        {label:"Delete folder",danger:true,run:()=>void removeFolder(row).catch(handleError)},
      ];
      return <li key={row.id}>
        <ItemMenu title={row.data} className="tree-item" reorderId={row.id} reorderType="folder" grip={<ReorderGrip title={row.data}/>} actions={actions}>
          <div className="tree-row">
            <button aria-expanded={!collapsed.has(row.id)} onClick={()=>toggle(row.id)}>
              {collapsed.has(row.id)?<ChevronRight size={14}/>:<ChevronDown size={14}/>} {row.data}
            </button>
          </div>
        </ItemMenu>
        {!collapsed.has(row.id)&&branch(row.id,new Set([...ancestors,row.id]))}
      </li>;
    })}{loose.map(page=>pageRow(page))}</ul>;
  }
  return <div className="notebook-tree" {...drag}>
    <div className="tree-actions">
      <button onClick={()=>newPage(null)}><FilePlus size={15}/>New page</button>
      <button onClick={()=>newFolder(null)}><FolderPlus size={15}/>New folder</button>
      {onExportAll && <button title="Export entire notebook as ZIP" aria-label="Export notebook" onClick={onExportAll}><Download size={15}/></button>}
    </div>
    {branch(null,new Set())}
    <div className="tree-root-drop" data-reorder-id={rootDropId} data-reorder-type="root">Move to top level</div>
  </div>;
}
