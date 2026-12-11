import { test, expect } from "@playwright/test";
import { textPdf } from "../helpers/text-pdf";

test("a trial copy opens in AFFiNE, keeps the editable paper and returns to the library", async ({ page }) => {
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
  await expect(workspace.locator("affine-page-root")).toBeVisible();
  await expect(page).toHaveURL(/#\/notebooks$/);
  await page.getByRole("button", {name:"River birds",exact:true}).click();
  await expect(page.getByRole("textbox",{name:"Topic note content"})).toContainText("Herons in the reeds");
  await page.goto("/#/notebooks");
  await page.getByRole("link", { name: "Manage saved notebooks" }).click();
  await page.getByRole("button", { name: "Open independent copy" }).click();
  await page.locator("details.saved-notebook").filter({has:page.locator("summary",{hasText:"(trial copy)"})}).getByRole("button",{name:"River birds",exact:true}).click();
  const editor = page.getByRole("textbox", { name: "Topic note content" });
  await expect(editor).toContainText("Herons in the reeds");
  await expect(page.locator(".paper-ink-art path")).toHaveCount(1);
  await expect(page.locator("video")).toHaveCount(1);
  await expect.poll(() => page.locator("video").evaluate(v => (v as HTMLVideoElement).videoWidth)).toBe(32);
  await editor.locator("p").first().click();
  await editor.press("Home"); await editor.press("Enter");
  await expect(editor.locator("p[data-ink-anchor='river-anchor']")).toContainText("Herons");
  await editor.press("End");
  await page.keyboard.insertText(" at dawn");
  const citation = editor.getByRole("link", { name: /Field guide.*page 2/i });
  await citation.click();
  await expect(page.locator(".pdf-page .textLayer").getByText("Herons in the reeds", {exact:true})).toBeInViewport();
  await page.goBack();
  await page.goto("/#/notebooks/trial");
  await page.getByRole("link", { name: "Back to Library" }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole("button", { name: "Add books" })).toBeVisible();
  const notes = await page.evaluate(async () => (await (await import("/src/db.ts")).list("notebook-note")).map(n => ({ id:n.id, text:JSON.stringify(n.document) })));
  expect(notes.find(n => n.id === "test-page")?.text).not.toContain("at dawn");
  expect(notes.find(n => n.id !== "test-page")?.text).toContain("at dawn");
  const restored = await page.evaluate(async () => {
    const { notebookFileBackup, restoreNotebookFiles } = await import("/src/notebookFileBackup.ts");
    const { db, list } = await import("/src/db.ts");
    const archive = await notebookFileBackup();
    await db.rows.clear(); await db.mediaFiles.clear();
    await restoreNotebookFiles(archive);
    return { pages: (await list("notebook-note")).length, files: (await db.mediaFiles.toArray()).map(m => m.bytes.byteLength) };
  });
  expect(restored.pages).toBe(2);
  expect(restored.files).toHaveLength(2);
  expect(restored.files[0]).toBeGreaterThan(32);
  expect(restored.files[1]).toBe(restored.files[0]);
});
