import { test, expect, type Page } from "@playwright/test";
import { recordWebm } from "./recording";

async function drag(page:Page,touch:boolean,x:number,y:number,dx:number,dy:number, whileHeld?:()=>Promise<void>, cancel=false) {
  if(touch) {
    const session=await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
    await session.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+dx,y:y+dy}]});
    await whileHeld?.();
    await session.send("Input.dispatchTouchEvent",{type:cancel?"touchCancel":"touchEnd",touchPoints:[]});
    await session.detach();
  } else {
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:8});
    await whileHeld?.();
    if(cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  }
}

test("Document controls fit, and sidebar undo acts on the current page",async({page})=>{
  await page.goto("/#/notebooks");
  const f=page.frameLocator("iframe"),para=f.locator("affine-page-root affine-paragraph").first();
  await para.click();await page.keyboard.type("Undo from sidebar");
  const sidebar=page.getByRole("button",{name:"Sidebar",exact:true});
  await sidebar.click();await page.keyboard.press("Control+z");
  await expect(para).not.toContainText("Undo from sidebar");
  await page.keyboard.press("Control+Shift+z");await expect(para).toContainText("Undo from sidebar");
  await para.evaluate(async(p:any)=>{
    const w=(window as any).currentWorkspace;
    await w.docs.changeDocTitle(p.closest("affine-page-root").store.id,"Tidal records and observations ".repeat(12));
  });
  await expect(f.getByTestId("title-edit-button")).toContainText("Tidal records");
  for(const width of [1280,820,390]){
    await page.setViewportSize({width,height:900});
    const fits=await f.getByTestId("switch-page-mode-button").evaluate(b=>{
      const group=b.parentElement!,other=group.lastElementChild!,title=group.nextElementSibling!;
      const first=b.getBoundingClientRect(),second=other.getBoundingClientRect(),t=title.getBoundingClientRect();
      return first.right<=second.left+1 && second.right<=t.left+1 && b.scrollWidth<=b.clientWidth+1;
    });
    expect(fits).toBeTruthy();
  }
});

for(const kind of ["video","image"]){
  test(kind+" wraps an editable paragraph and resizes in one undo step",async({page,hasTouch,context})=>{
    if(process.env.AFFINE_OFFLINE_PREVIEW) {
      await page.goto("/");await page.evaluate(()=>navigator.serviceWorker.ready);await page.reload();
    }
    await page.goto("/#/notebooks");
    const f=page.frameLocator("iframe"),doc=f.locator("affine-page-root");
    const lead=doc.locator("affine-paragraph").first(),para=doc.locator("affine-paragraph").nth(1),text="The waters of the estuary rise and fall with each tide. ".repeat(8);
    await lead.click();await page.keyboard.type("Field notes");await page.keyboard.press("Enter");
    await page.keyboard.insertText(text);
    await context.grantPermissions(["clipboard-read","clipboard-write"]);
    const data=kind==="video" ? {name:"marsh.webm",mimeType:"video/webm",buffer:Buffer.from(await recordWebm(page,hasTouch?64:96,hasTouch?96:64))} :
      {name:"marsh.png",mimeType:"image/png",buffer:Buffer.from(await page.evaluate(()=>{
        const c=document.createElement("canvas");c.width=160;c.height=100;return c.toDataURL().split(",")[1];
      }),"base64")};
    await page.getByLabel("Insert image or video").setInputFiles(data);
    const player=doc.locator(kind==="video"?"video":"img.drag-target");
    const surface=kind==="video" ? doc.locator(".affine-attachment-embed-container:has(video)") : player;
    const selectMedia=async () => {
      const position={x:15,y:9};
      if(hasTouch) await surface.tap({position});
      else await surface.click({position});
    };
    await selectMedia();
    const options=f.getByRole("button",{name:"Media layout options"});
    await options.click();await f.getByRole("menuitemradio",{name:"Move freely with square text wrapping"}).click();
    await expect(doc.locator("[data-floating]")).toHaveCount(1);
    const sides=()=>para.evaluate(p=>{
      const box=document.querySelector("[data-floating] :is(video,img.drag-target)")!.getBoundingClientRect();
      const words=Array.from(p.querySelectorAll("[data-v-text]")).filter(s=>s.textContent?.trim())
        .map(s=>s.getBoundingClientRect()).filter(b=>b.top<box.bottom && b.bottom>box.top);
      return [words.some(b=>b.right<=box.left), words.some(b=>b.left>=box.right),words.some(b=>b.right>box.left+1 && b.left<box.right-1)];
    });
    await expect.poll(sides).toEqual([true,true,false]);
    const relativeTop=()=>player.evaluate(el=>el.getBoundingClientRect().top-el.closest("affine-note")!.getBoundingClientRect().top);
    const firstTop=await relativeTop();
    await lead.click();await page.keyboard.press("End");
    await page.keyboard.insertText(" Field observations from the marsh.".repeat(12));
    await expect.poll(relativeTop).toBeGreaterThan(firstTop+10);
    await selectMedia();
    const corner=f.getByRole("button",{name:"Resize bottom right"}), handle=(await corner.boundingBox())!;
    const before=(await player.boundingBox())!;
    await drag(page,!!hasTouch,handle.x+handle.width/2,handle.y+handle.height/2,-55,-35);
    await expect.poll(async()=>(await player.boundingBox())!.width).toBeLessThan(before.width-25);
    const after=(await player.boundingBox())!.width;
    await options.focus();await page.keyboard.press("Control+z");
    await expect.poll(async()=>Math.round((await player.boundingBox())!.width)).toBe(Math.round(before.width));
    await page.keyboard.press("Control+y");
    await expect.poll(async()=>Math.round((await player.boundingBox())!.width)).toBe(Math.round(after));
    await lead.click();
    await expect(options).toBeHidden();
    if(kind==="video") await player.evaluate(async (v:HTMLVideoElement)=>{v.loop=true;await v.play();});
    const layout=()=>player.evaluate(el=>(el.closest("[data-floating]") as any).model.yBlock.get("leafmark:document-media"));
    const original=await layout();
    const box=(await player.boundingBox())!;
    const startX=box.x+box.width/2,startY=box.y+box.height/4;
    const indicators=f.locator("affine-drop-indicator .affine-drop-indicator:visible");
    const checkMoving=async()=>{
      await expect.poll(async()=>(await player.boundingBox())!.x).toBeGreaterThan(box.x+10);
      await expect(indicators).toHaveCount(0);
      await expect(corner).toBeVisible();
    };
    await drag(page,!!hasTouch,startX,startY,24,26,checkMoving,true);
    await expect.poll(async()=>Math.round((await player.boundingBox())!.x)).toBe(Math.round(box.x));
    expect(await layout()).toBe(original);
    await lead.click();
    await drag(page,!!hasTouch,startX,startY,24,26,checkMoving);
    await expect(indicators).toHaveCount(0);
    await expect.poll(layout).not.toBe(original);
    const moved=await layout();
    await options.focus(); await page.keyboard.press("Control+z");
    await expect.poll(layout).toBe(original);
    await page.keyboard.press("Control+y");
    await expect.poll(layout).toBe(moved);
    if(kind==="video") expect(await player.evaluate((v:HTMLVideoElement)=>v.paused)).toBe(false);
    await para.locator("[data-v-text]").first().click();
    await page.keyboard.press("Home");await page.keyboard.type("Edited ");
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+c");
    await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toContain(text.trim());
    await page.keyboard.press("ArrowRight");
    const modelText=()=>para.evaluate((p:any)=>p.model.props.text.toString());
    await expect.poll(async()=>(await modelText()).replace("Edited ","")).toBe(text);
    await expect.poll(modelText).toContain("Edited ");
    if(kind==="video") {
      await player.evaluate((v:HTMLVideoElement)=>v.play());
      await expect.poll(()=>player.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeGreaterThan(0);
    }
    await f.getByTestId("switch-edgeless-mode-button").click();
    await expect(f.locator("affine-edgeless-root .lm-text-line")).toHaveCount(0);
    await f.getByTestId("switch-page-mode-button").click();await expect(doc.locator("[data-floating]")).toHaveCount(1);
    if(process.env.AFFINE_OFFLINE_PREVIEW) await context.setOffline(true);
    await page.reload();await expect(doc.locator("[data-floating]")).toHaveCount(1);
    await expect.poll(modelText).toContain("Edited ");
    await expect.poll(layout).toBe(moved);
    await selectMedia();await options.click();await f.getByRole("menuitemradio",{name:"Normal",exact:true}).click();
    await expect(doc.locator("[data-floating]")).toHaveCount(0);
    await expect(doc.locator(".lm-text-line")).toHaveCount(0);
    // The media remains selected after choosing Normal.
    await options.click();
    await f.getByRole("menuitem",{name:"Delete media"}).click();
    await expect(player).toHaveCount(0);
    await page.getByRole("button",{name:"Sidebar",exact:true}).click();await page.keyboard.press("Control+z");
    await expect(player).toBeVisible();
    await expect.poll(modelText).toContain("Edited ");
  });
}

test("a document paragraph keeps its reorder line and drops in reading order",async({page})=>{
  await page.goto("/#/notebooks");
  const frame=page.frameLocator("iframe"), paragraphs=frame.locator("affine-page-root affine-paragraph");
  await paragraphs.first().click();
  await page.keyboard.type("First paragraph");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second paragraph");
  await paragraphs.last().hover({position:{x:4,y:7}});
  const grip=frame.locator(".affine-drag-handle-grabber").first();
  await expect(grip).toBeVisible();
  const from=(await grip.boundingBox())!, to=(await paragraphs.first().boundingBox())!;
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
  await page.mouse.down();
  await page.mouse.move(to.x+35,to.y+1,{steps:20});
  await expect(frame.locator("affine-drop-indicator .affine-drop-indicator:visible")).toHaveCount(1);
  await page.mouse.up();
  await expect(paragraphs.first()).toContainText("Second paragraph");
  await expect(frame.locator("affine-drop-indicator .affine-drop-indicator:visible")).toHaveCount(0);
});
