import { useState, type DragEvent } from "react";
import { ChevronDown, ChevronRight, FilePlus, FolderPlus, Pencil, Trash2 } from "lucide-react";

export type FolderRow = {id: string; type: string; data: string; parentId: string | null; index: string};
export type FolderTable = {
  find$(query: Partial<FolderRow>): {subscribe(listener:()=>void):{unsubscribe():void}};
  find(query: Partial<FolderRow>): FolderRow[];
  create(row: Omit<FolderRow,"id">): FolderRow;
  get(id:string): FolderRow | null;
  update(id:string, patch:Partial<FolderRow>): void;
  delete(id:string): void;
};
type Page = {id:string; title:string};
const dragType = "application/x-leafmark-notebook-item";

export function NotebookTree({table, rows, pages, active, open, create, rename, trash}:{
  table:FolderTable; rows:FolderRow[]; pages:Page[]; active:string; open(id:string):void;
  create():string; rename(id:string,title:string):void; trash(id:string):Promise<void>;
}) {
  const [collapsed,setCollapsed] = useState(new Set<string>());
  const unfiled = pages.filter(p=>!rows.some(r=>r.type==="doc" && r.data===p.id));
  const pageMap = new Map(pages.map(p=>[p.id,p]));
  function expand(id:string) {setCollapsed(old=>{const next=new Set(old);next.delete(id);return next;});}
  function toggle(id:string) {
    setCollapsed(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next;});
  }
  function newFolder(parentId:string|null) {
    const name=window.prompt("Folder name")?.trim();
    if(!name)return;
    table.create({type:"folder",data:name,parentId,index:"a0"});
    if(parentId)expand(parentId);
  }
  function newPage(parentId:string|null) {
    const id=create();
    if(parentId){table.create({type:"doc",data:id,parentId,index:"a0"});expand(parentId);}
    open(id);
  }
  function drag(e:DragEvent, pageId?:string, nodeId?:string) {
    e.stopPropagation();
    e.dataTransfer.setData(dragType,JSON.stringify({pageId,nodeId}));
    e.dataTransfer.effectAllowed="move";
  }
  function drop(e:DragEvent,parentId:string|null) {
    const value=e.dataTransfer.getData(dragType);
    if(!value)return;
    e.preventDefault();e.stopPropagation();
    let data;
    try {data=JSON.parse(value);} catch {return;}
    const node=data.nodeId && table.get(data.nodeId);
    if(parentId && table.get(parentId)?.type!=="folder")return;
    if(node?.type==="folder") {
      const seen=new Set([node.id]);
      for(let id=parentId;id;id=table.get(id)?.parentId??null){if(seen.has(id))return;seen.add(id);}
      table.update(node.id,{parentId});
    } else if (data.pageId && pageMap.has(data.pageId)) {
      const link=node || table.find({type:"doc",data:data.pageId})[0];
      if(link && !parentId)table.delete(link.id);
      else if(link)table.update(link.id,{parentId});
      else if(parentId)table.create({type:"doc",data:data.pageId,parentId,index:"a0"});
    }
    if(parentId)expand(parentId);
  }
  function allow(e:DragEvent){if(e.dataTransfer.types.includes(dragType))e.preventDefault();}
  async function removeFolder(folder:FolderRow) {
    if (!window.confirm(`Delete “${folder.data}” and its entire folder tree? Pages that have no other folder will move to Trash.`)) return;
    const subtree=new Set<string>([folder.id]);
    let changed=true;
    while(changed){changed=false;for(const row of rows)if(row.type==="folder" && row.parentId && subtree.has(row.parentId) && !subtree.has(row.id)){subtree.add(row.id);changed=true;}}
    const links=rows.filter(row=>row.type==="doc" && row.parentId && subtree.has(row.parentId));
    const removedLinks=new Set(links.map(row=>row.id));
    const pagesToTrash=[...new Set(links.map(row=>row.data))].filter(id=>!rows.some(row=>row.type==="doc" && row.data===id && !removedLinks.has(row.id)));
    for(const id of pagesToTrash) await trash(id);
    for(const row of links) table.delete(row.id);
    for(const row of rows.filter(row=>row.type==="folder" && subtree.has(row.id)).sort((a,b)=>b.id.localeCompare(a.id))) table.delete(row.id);
  }
  function pageRow(page:Page, link?:string) {
    return <li key={link||page.id}><div className="tree-row" draggable onDragStart={e=>drag(e,page.id,link)} data-active={active===page.id}>
      <button aria-current={active===page.id?"page":undefined} onClick={()=>open(page.id)}>{page.title}</button>
      <button aria-label={"Rename "+page.title} onClick={()=>{const name=window.prompt("Page name",page.title)?.trim();if(name)rename(page.id,name);}}><Pencil size={14}/></button>
    </div></li>;
  }
  function branch(parent:string|null, ancestors:Set<string>) {
    const children=rows.filter(r=>r.parentId===parent && !ancestors.has(r.id)).sort((a,b)=>a.index.localeCompare(b.index)||a.id.localeCompare(b.id));
    return <ul>{children.map(row=>{
      if(row.type==="doc"){const p=pageMap.get(row.data);return p && pageRow(p,row.id);}
      if(row.type!=="folder")return null;
      return <li key={row.id} onDragOver={allow} onDrop={e=>drop(e,row.id)}>
        <div className="tree-row" draggable onDragStart={e=>drag(e,undefined,row.id)}>
          <button aria-expanded={!collapsed.has(row.id)} onClick={()=>toggle(row.id)}>{collapsed.has(row.id)?<ChevronRight size={14}/>:<ChevronDown size={14}/>} {row.data}</button>
          <button aria-label={"New page in "+row.data} onClick={()=>newPage(row.id)}><FilePlus size={14}/></button>
          <button aria-label={"New folder in "+row.data} onClick={()=>newFolder(row.id)}><FolderPlus size={14}/></button>
          <button aria-label={"Rename "+row.data} onClick={()=>{const name=window.prompt("Folder name",row.data)?.trim();if(name)table.update(row.id,{data:name});}}><Pencil size={14}/></button>
          <button aria-label={"Delete folder "+row.data} onClick={()=>void removeFolder(row).catch(error=>window.alert(error instanceof Error?error.message:String(error)))}><Trash2 size={14}/></button>
        </div>
        {!collapsed.has(row.id) && branch(row.id,new Set([...ancestors,row.id]))}
      </li>;
    })}{!parent && unfiled.map(p=>pageRow(p))}</ul>;
  }
  return <div className="notebook-tree" onDragOver={allow} onDrop={e=>drop(e,null)}>
    <div className="tree-actions">
      <button onClick={()=>newPage(null)}><FilePlus size={15}/>New page</button>
      <button onClick={()=>newFolder(null)}><FolderPlus size={15}/>New folder</button>
    </div>
    {branch(null,new Set())}
  </div>;
}
