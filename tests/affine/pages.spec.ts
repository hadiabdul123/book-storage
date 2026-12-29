import { test, expect } from "@playwright/test";

test("Pages keeps journal attachments and resumes the last regular page", async ({page})=>{
  await page.goto("/#/notebooks/trial");
  const workspace=page.frameLocator("iframe"), root=workspace.locator("affine-page-root");
  await expect(root).toBeVisible();
  const frame=page.frames().find(f=>f.parentFrame())!;
  await frame.evaluate(async ()=>{
    // A pre-existing journal uses the upstream attachment-card representation.
    const w=(window as any).currentWorkspace;
    const journal=w.docs.createDoc({title:"Field journal"});
    journal.setProperty("journal","2026-12-11");
    const {doc,release}=w.docs.open(journal.id);
    try {
      await doc.waitForSyncReady();
      const store=doc.blockSuiteDoc, note=store.getBlocksByFlavour("affine:note")[0];
      const sourceId=await store.blobSync.set(new Blob(["unsupported codec fixture"],{type:"video/mp4"}));
      store.addBlock("affine:attachment",{name:"Recording.mp4",type:"video/mp4",size:25,sourceId,embed:false},note.id);
      await w.engine.doc.waitForUpdated();
    } finally {release();}
  });
  await page.getByRole("button",{name:"New page",exact:true}).click();
  await expect(root.locator("affine-paragraph").first()).toBeVisible();
  const panel=page.getByRole("complementary",{name:"Notebook sidebar"});
  await expect(panel.getByRole("button",{name:"Untitled page",exact:true})).toHaveCount(2);
  page.once("dialog",d=>d.accept("Tide notes"));
  await panel.locator('.tree-item:has([data-active="true"])').getByRole("button",{name:"More actions for Untitled page"}).click();
  await page.getByRole("menuitem",{name:"Rename"}).click();
  await panel.getByRole("button",{name:"Field journal",exact:true}).click();
  await expect(root.locator("video[controls]")).toBeVisible();
  await expect(root.getByRole("link",{name:"Download original"})).toBeVisible();
  await page.getByRole("link",{name:"Back to Library"}).click();
  await expect(page.getByRole("button",{name:"Add books"})).toBeVisible();
  await page.goto("/#/notebooks/trial");
  await expect(root).toBeVisible();
  await expect(panel.getByRole("button",{name:"Tide notes",exact:true})).toHaveAttribute("aria-current","page");
  await expect(panel.getByRole("button",{name:"Untitled page",exact:true})).toHaveCount(1);
});

test("the main sidebar imports a saved text page once and resumes its edits", async ({page}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const {save} = await import("/src/db.ts");
    const createdAt = new Date().toISOString();
    await save("notebook", {id:"biology",title:"Biology notebook",createdAt});
    await save("notebook-section",{id:"plants",notebookId:"biology",title:"Plants",order:1,createdAt});
    await save("notebook-note",{id:"ferns",notebookId:"biology",sectionId:"plants",title:"Ferns",
      document:{type:"doc",content:[{type:"paragraph",content:[{type:"text",text:"Field observations"}]}]},tags:[],createdAt,updatedAt:createdAt});
  });
  await page.goto("/#/notebooks");
  const sidebar = page.getByRole("complementary",{name:"Notebook sidebar"});
  const item = sidebar.getByRole("button",{name:"Ferns",exact:true});
  await item.click();
  const editor = page.frameLocator("iframe").locator("affine-page-root");
  const paragraph = editor.locator("affine-paragraph");
  await expect(paragraph).toHaveText(/Field observations/);
  await paragraph.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" in shade");
  await page.getByRole("link",{name:"Back to Library"}).click();
  await page.goto("/#/notebooks");
  await item.click();
  await expect(paragraph).toHaveCount(1);
  await expect(paragraph).toContainText("Field observations in shade");
  await expect(item).toHaveCount(1);
});
