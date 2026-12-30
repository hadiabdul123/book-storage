import { test, expect, type Locator } from "@playwright/test";
import { recordWebm } from "./recording";

async function dropImage(target:Locator) {
  await target.evaluate(async element=>{
    const paint=document.createElement("canvas");
    paint.width=64;paint.height=40;
    const blob=await new Promise<Blob>(resolve=>paint.toBlob(blob=>resolve(blob!)));
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File([blob],"map.png",{type:"image/png"}));
    const r=element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop",{dataTransfer,clientX:r.left+10,clientY:r.top+10,bubbles:true,cancelable:true}));
  });
}

test("nested sidebar pages retain their document, canvas, and dropped media", async ({page,context})=>{
  await context.grantPermissions(["clipboard-read","clipboard-write"]);
  await page.goto("/#/notebooks");
  const f=page.frameLocator("iframe");
  const doc=f.locator("affine-page-root"),canvas=f.locator("affine-edgeless-root");
  const pageId=()=>doc.evaluate((el:any)=>el.store.id);
  const sidebar=page.getByRole("complementary",{name:"Notebook sidebar"});
  const first=await pageId();
  await expect(f.getByText("Bi-Directional Links",{exact:true})).toBeHidden();
  page.once("dialog",d=>d.accept("Atlas"));
  await sidebar.getByRole("button",{name:"New folder",exact:true}).click();
  page.once("dialog",d=>d.accept("Wetlands"));
  await sidebar.getByRole("button",{name:"More actions for Atlas"}).click();
  await page.getByRole("menuitem",{name:"New folder"}).click();
  await sidebar.getByRole("button",{name:"More actions for Wetlands"}).click();
  await page.getByRole("menuitem",{name:"New page"}).click();
  await expect.poll(pageId).not.toBe(first);
  const atlasPage=await pageId();
  page.once("dialog",d=>d.accept("Marsh"));
  await sidebar.locator('.tree-item:has([data-active="true"])').getByRole("button",{name:"More actions for Untitled page"}).click();
  await page.getByRole("menuitem",{name:"Rename"}).click();
  await expect(sidebar.getByRole("button",{name:"Marsh",exact:true})).toBeVisible();
  const text=doc.locator("affine-paragraph").first();
  await text.click();
  await page.keyboard.type("Field report");
  await dropImage(text);
  await expect(doc.locator("affine-image")).toHaveCount(1);

  await page.evaluate(()=>navigator.clipboard.write([new ClipboardItem({
    "text/html":new Blob(["<p><strong>High tide</strong></p>"],{type:"text/html"}),
    "text/plain":new Blob(["High tide"],{type:"text/plain"})
  })]));
  await text.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Control+v");
  await expect(doc).toContainText("High tide");
  await f.getByTestId("switch-edgeless-mode-button").click();
  await expect(canvas).toContainText("Field report");
  await expect(canvas.locator("affine-edgeless-note affine-image")).toHaveCount(1);
  await dropImage(canvas);
  const image=canvas.locator("affine-edgeless-image");
  await expect(image).toHaveCount(1);
  await page.keyboard.press("Control+c");
  await sidebar.getByRole("button",{name:"Untitled page",exact:true}).click();
  await expect.poll(pageId).toBe(first);
  await expect(doc.locator("affine-image")).toHaveCount(0);
  await f.getByTestId("switch-edgeless-mode-button").click();
  await canvas.click({position:{x:90,y:110}});
  await page.keyboard.press("Control+v");
  await expect(image).toHaveCount(1);
  await f.getByTestId("switch-page-mode-button").click();
  await expect(doc).toBeVisible();

  const marsh=sidebar.getByRole("button",{name:"Marsh",exact:true});
  const atlas=sidebar.getByRole("button",{name:"Atlas",exact:true});
  await marsh.locator("..").dragTo(atlas);
  const wetlands=sidebar.getByRole("button",{name:"Wetlands",exact:true});
  await wetlands.click();
  await expect(marsh).toBeVisible();
  await marsh.click();
  await expect.poll(()=>canvas.evaluate((el:any)=>el.store.id)).toBe(atlasPage);
  await expect(canvas.locator("affine-edgeless-image")).toHaveCount(1);
  await page.reload();
  await expect(canvas).toContainText("Field report", { timeout: 45_000 });
  await expect(marsh).toHaveAttribute("aria-current","page");
});

test("arrow thumbnails and full templates land at the canvas drop point",async({page,context,hasTouch})=>{
  await page.goto("/#/notebooks");
  const f=page.frameLocator("iframe"),root=f.locator("affine-edgeless-root");
  await f.getByTestId("switch-edgeless-mode-button").click();
  await expect(root).toBeVisible();
  await page.getByRole("button",{name:"Close sidebar"}).click();
  // Closing the sidebar changes the iframe width. The native toolbar pages
  // its tools after its ResizeObserver delivers the new container width.
  await expect.poll(()=>f.locator("edgeless-toolbar-widget").evaluate((el:any)=>
    Math.abs(el.containerWidth-el.getBoundingClientRect().width))).toBeLessThan(2);
  const toolbar=f.locator("edgeless-template-button .template-cards");
  const panel=f.locator("edgeless-templates-panel");
  const nextTool=f.locator(".senior-nav-button-wrapper.next .senior-nav-button");
  while(!await toolbar.isVisible() && await nextTool.isVisible() && await nextTool.isEnabled()) {
    await nextTool.click();
  }
  const selected=()=>root.evaluate((r:any)=>r.gfx.selection.selectedElements.map((m:any)=>m.id) as string[]);
  const surfaceCount=()=>root.evaluate((r:any)=>r.gfx.surface.elementModels.length as number);
  for(const kind of ["arrow","template"]) {
    if(kind==="template")await root.evaluate((r:any)=>r.gfx.viewport.setViewport(.8,[235,-125]));
    if(!await panel.isVisible()) { if (hasTouch) await toolbar.tap(); else await toolbar.click(); }
    if(kind==="arrow")await panel.getByText("Arrows",{exact:true}).click();
    else await panel.locator(".search-input").fill("Flowchart");
    const item=kind==="arrow"?panel.locator(".template-item").first():panel.locator(".template-item").filter({hasText:"Flowchart"}).first();
    await expect(item).toBeVisible();
    const box=(await item.boundingBox())!,area=(await root.boundingBox())!;
    const dx=area.width*.84,dy=105;
    const world=await root.evaluate((r:any,p)=>{const b=r.getBoundingClientRect();return r.gfx.viewport.toModelCoordFromClientCoord([b.x+p.dx,b.y+p.dy]);},{dx,dy});
    const original=await surfaceCount();
    const start={x:box.x+box.width/2,y:box.y+box.height/2};
    const end={x:area.x+dx,y:area.y+dy};
    if(hasTouch){
      const input=await context.newCDPSession(page);
      await input.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]});
      for(let step=1;step<=20;step++){
        const x=start.x+(end.x-start.x)*step/20,y=start.y+(end.y-start.y)*step/20;
        await input.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x,y}]});
      }
      await input.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      await input.detach();
    } else {
      await page.mouse.move(start.x,start.y);
      await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:25});
      await page.mouse.up();
    }
    if(kind==="template")await expect.poll(surfaceCount).toBeGreaterThan(original);
    await expect.poll(async()=>(await selected()).length).toBeGreaterThan(kind==="arrow"?0:1);
    const center=await root.evaluate((r:any)=>{
      const rects=r.gfx.selection.selectedElements.map((m:any)=>JSON.parse(m.xywh));
      return [0,1].map(i=>(Math.min(...rects.map((b:number[])=>b[i]))+Math.max(...rects.map((b:number[])=>b[i]+b[i+2])))/2);
    });
    expect(Math.abs(center[0]-world[0])).toBeLessThan(3);
    expect(Math.abs(center[1]-world[1])).toBeLessThan(3);
    if(kind==="template"){
      await page.keyboard.press("Control+z");
      await expect.poll(surfaceCount).toBe(original);
      await page.keyboard.press("Control+y");
      await expect.poll(surfaceCount).toBeGreaterThan(original);
    }
  }
});

test("file paste, external text drop, and late file picker target the current editor",async({page})=>{
  await page.goto("/#/notebooks");
  const f=page.frameLocator("iframe"),doc=f.locator("affine-page-root"),canvas=f.locator("affine-edgeless-root");
  await expect(doc).toBeVisible();
  const bytes=await recordWebm(page);
  const paragraph=doc.locator("affine-paragraph").first();
  await paragraph.click();
  await paragraph.evaluate((el,bytes)=>{
    const clipboardData=new DataTransfer();
    clipboardData.items.add(new File([Uint8Array.from(bytes)],"lake.webm",{type:"video/webm"}));
    el.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData}));
  },bytes);
  await expect.poll(()=>doc.locator("video").evaluate((v:HTMLVideoElement)=>v.videoWidth)).toBe(96);
  const pending=page.waitForEvent("filechooser");
  await page.getByRole("button",{name:"Insert media"}).click();
  const chooser=await pending;
  const old=await doc.evaluate((r:any)=>r.store.id);
  await page.getByRole("button",{name:"New page",exact:true}).click();
  await expect.poll(()=>doc.evaluate((r:any)=>r.store.id)).not.toBe(old);
  await chooser.setFiles({name:"late.webm",mimeType:"video/webm",buffer:Buffer.from(bytes)});
  await expect(doc.locator("video")).toHaveCount(0);
  await f.getByTestId("switch-edgeless-mode-button").click();
  await canvas.evaluate((r:any)=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.setData("text/plain","Pasted from a field guide");
    dataTransfer.setData("text/html","<p><strong>Pasted from a field guide</strong></p>");
    const b=r.getBoundingClientRect();
    const x=b.left+95,y=b.top+110;
    document.elementFromPoint(x,y)!.dispatchEvent(new DragEvent("drop",{dataTransfer,clientX:x,clientY:y,bubbles:true,cancelable:true}));
  });
  await expect(canvas).toContainText("Pasted from a field guide");
  const note=canvas.locator("affine-edgeless-note").filter({hasText:"Pasted from a field guide"});
  await expect.poll(()=>note.locator("affine-paragraph").evaluate((p:any)=>p.model.props.text.toDelta().some((d:any)=>d.attributes?.bold))).toBe(true);
  await canvas.evaluate((r:any,bytes)=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File([Uint8Array.from(bytes)],"lake.webm",{type:"video/webm"}));
    const b=r.getBoundingClientRect();
    const x=b.left+200,y=b.top+210;
    document.elementFromPoint(x,y)!.dispatchEvent(new DragEvent("drop",{dataTransfer,clientX:x,clientY:y,bubbles:true,cancelable:true}));
  },bytes);
  const video=canvas.locator("affine-edgeless-attachment video");
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.videoWidth)).toBe(96);
  await expect(canvas.locator("affine-edgeless-note video")).toHaveCount(0);
});
