import { expect, test } from "@playwright/test";
import { recordWebm } from "./recording";

test("native Edgeless keeps text, ink and playable media independent", async ({page, context}) => {
  if (process.env.AFFINE_OFFLINE_PREVIEW) {
    await page.goto("/");
    await page.evaluate(()=>navigator.serviceWorker.ready);
    await page.reload();
  }
  await page.goto("/#/notebooks");
  const workspace = page.frameLocator('iframe[title="AFFiNE notebook workspace"]');
  const root = workspace.locator("affine-edgeless-root");
  await workspace.getByTestId("switch-edgeless-mode-button").click();
  await expect(workspace.locator("edgeless-toolbar-widget")).toBeVisible();
  await expect(page.getByRole("button",{name:"Write",exact:true})).toHaveCount(0);
  const paragraphs=root.locator("affine-paragraph");
  await paragraphs.first().dblclick({force:true,position:{x:25,y:8}});
  await page.keyboard.type("First paragraph");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second paragraph");
  await expect(root.locator("affine-edgeless-note")).toHaveCount(1);
  await expect(paragraphs).toHaveCount(2);

  // The grabber belongs to the paragraph being edited. A horizontal drop line
  // between paragraphs changes reading order within the same native note.
  await paragraphs.last().hover({force:true,position:{x:4,y:7}});
  const grip=workspace.locator(".affine-drag-handle-grabber").first();
  await expect(grip).toBeVisible();
  const from=(await grip.boundingBox())!, to=(await paragraphs.first().boundingBox())!;
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
  await page.mouse.down();
  await page.mouse.move(to.x+35,to.y+1,{steps:20});
  await page.mouse.up();
  await expect(paragraphs.first()).toContainText("Second paragraph");
  const bytes = await recordWebm(page);
  await page.getByLabel("Insert image or video").setInputFiles({name:"River.webm",mimeType:"video/webm",buffer:Buffer.from(bytes)});
  const video=root.locator("affine-edgeless-attachment video");
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.videoWidth)).toBe(96);
  await expect(root.locator("affine-edgeless-note video")).toHaveCount(0);
  const modelPosition=()=>video.evaluate(v=>(v.closest("affine-edgeless-attachment") as any).model.props.xywh);
  const initial=await modelPosition();
  const clip=(await video.boundingBox())!;
  await root.click({position:{x:55,y:105}});
  await page.mouse.click(clip.x+clip.width/2,clip.y+10);
  await expect(root.locator('edgeless-selected-rect .handle[aria-label="bottom-right"]')).toBeVisible();
  await page.mouse.move(clip.x+clip.width/2,clip.y+10);
  await page.mouse.down();
  await page.mouse.move(clip.x+clip.width/2+85,clip.y+40,{steps:15});
  await page.mouse.up();
  await expect.poll(modelPosition).not.toBe(initial);
  const corner=root.locator('edgeless-selected-rect .handle[aria-label="bottom-right"] .resize');
  await expect(corner).toBeVisible();
  const handle=(await corner.boundingBox())!, beforeResize=JSON.parse(await modelPosition());
  await expect.poll(()=>video.evaluate(v=>v.ownerDocument.fullscreenElement?.tagName ?? null)).toBeNull();
  await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);
  await page.mouse.down();
  await page.mouse.move(handle.x+handle.width/2-28,handle.y+handle.height/2-18,{steps:12});
  await page.mouse.up();
  await expect.poll(async()=>JSON.parse(await modelPosition())[2]).toBeLessThan(beforeResize[2]-8);
  const after=await modelPosition();
  const player=(await video.boundingBox())!;
  const scale=await video.evaluate(v=>v.getBoundingClientRect().width/v.offsetWidth);
  await page.mouse.move(player.x+25*scale,player.y+player.height-42*scale);
  await page.mouse.click(player.x+25*scale,player.y+player.height-42*scale);
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeGreaterThan(0);
  await video.evaluate((v:HTMLVideoElement)=>{v.currentTime=.3;v.pause();});
  await expect(root.locator("edgeless-selected-rect")).toBeAttached();

  // Exercise AFFiNE's native tool, actual pointer drawing, and selection.
  await root.evaluate((r:any)=>r.gfx.tool.setTool({toolName:"brush"}));
  const area=(await root.boundingBox())!;
  for (const dy of [0,28]) {
    await page.mouse.move(area.x+60,area.y+120+dy);
    await page.mouse.down();
    await page.mouse.move(area.x+130,area.y+148-dy,{steps:9});
    await page.mouse.up();
  }
  const strokes=()=>root.evaluate((r:any)=>r.gfx.surface.elementModels.filter((m:any)=>m.type==="brush").length);
  await expect.poll(strokes).toBe(2);
  await root.evaluate((r:any)=>r.gfx.tool.setTool({toolName:"default"}));
  await page.mouse.click(area.x+73,area.y+125);
  await expect.poll(()=>root.evaluate((r:any)=>r.gfx.selection.selectedElements.map((m:any)=>m.type))).toEqual(["brush"]);
  await page.keyboard.press("Delete");
  await expect.poll(strokes).toBe(1);
  await page.keyboard.press("Control+z");
  await expect.poll(strokes).toBe(2);
  await page.getByRole("link",{name:"Back to Library"}).click();
  if(process.env.AFFINE_OFFLINE_PREVIEW)await context.setOffline(true);
  await page.goto("/#/notebooks");
  await page.reload();
  await expect(paragraphs.first()).toContainText("Second paragraph");
  await expect.poll(strokes).toBe(2);
  await expect.poll(modelPosition).toBe(after);
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.videoWidth)).toBe(96);
});
