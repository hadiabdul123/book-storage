import { test, expect } from "@playwright/test";
import { textPdf } from "../helpers/text-pdf";

test("saved rich notebook pages migrate into AFFiNE with text, media, ink, and citations", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").first().setInputFiles({ name: "Field guide.pdf", mimeType: "application/pdf", buffer: textPdf(["Preface", "Herons in the reeds"]) });
  await expect(page.locator(".book-card")).toHaveCount(1);
  await page.evaluate(async () => {
    const { save, list } = await import("/src/db.ts");
    const { attachMedia } = await import("/src/notebookMediaStore.ts");
    const time = new Date().toISOString();
    await save("notebook", { id: "test-journal", title: "River journal", createdAt: time });
    const [book] = await list("book");
    const source = { kind:"book", id:"river-source", title:book.title, bookId:book.id, excerpt:"Herons in the reeds",
      locator:{type:"pdf",v:1,page:2,hash:book.hash,y:0,quote:{exact:"Herons in the reeds",prefix:"",suffix:""}} };
    await save("notebook-note", { id: "test-page", notebookId: "test-journal", title: "River birds",
      document: { type: "doc", content: [{ type: "paragraph", attrs: { inkAnchor: "river-anchor" }, content: [{ type: "text", text: "Herons in the reeds" }] },{type:"citation",attrs:{source}}] },
      tags: [], createdAt: time, updatedAt: time });
    const canvas = document.createElement("canvas");
    canvas.width = 32; canvas.height = 32;
    const stream = canvas.captureStream(10), recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
    const video = new Promise<Blob>(resolve => {
      const parts: Blob[] = [];
      recorder.ondataavailable = event => parts.push(event.data);
      recorder.onstop = () => resolve(new Blob(parts, { type: "video/webm" }));
    });
    recorder.start();
    canvas.getContext("2d")!.fillRect(0, 0, 32, 32);
    await new Promise(r => setTimeout(r, 200));
    recorder.stop();
    await attachMedia("test-page", new File([await video], "river.webm", { type: "video/webm" }));
    stream.getTracks().forEach(track => track.stop());
    await save("notebook-overlay", { id: "test-overlay", noteId: "test-page", anchor: "river-anchor", x: 0, y: 0, scale: 1, createdAt: time });
    await save("ink-stroke", {id:"test-stroke", target:{type:"notebook", noteId:"test-page", blockId:"test-overlay"}, points:[[0,0,.4],[10,10,.8]], color:"#315c86", tool:"pen", width:2, createdAt:time});
  });
  const entry = page.getByRole("link", { name: "Notebooks", exact: true });
  if (!await entry.isVisible()) await page.getByRole("button", {name:"Navigation",exact:true}).click();
  await entry.click();
  const workspace = page.frameLocator('iframe[title="AFFiNE notebook workspace"]');
  const editor = workspace.locator("affine-page-root");
  await expect(editor).toBeVisible();
  await expect(page).toHaveURL(/#\/notebooks$/);
  await page.getByRole("button", {name:"River birds",exact:true}).click();
  const paragraph = editor.locator("affine-paragraph").first();
  await expect(paragraph).toContainText("Herons in the reeds");
  await expect(editor).toContainText("Field guide");
  const video = editor.locator("video");
  await expect(video).toHaveCount(1);
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).videoWidth)).toBe(32);
  await expect(editor.locator("affine-image")).toHaveCount(1);
  await paragraph.click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(" at dawn");
  await expect(paragraph).toContainText("Herons in the reeds at dawn");
  await page.getByRole("link", {name:"Back to Library"}).click();
  await page.goto("/#/notebooks");
  await page.getByRole("button", {name:"River birds",exact:true}).click();
  await expect(editor.locator("affine-paragraph").first()).toContainText("Herons in the reeds at dawn");
  const remainingSources = await page.evaluate(async () => (await (await import("/src/db.ts")).list("notebook-note")).length);
  expect(remainingSources).toBe(0);
});
