import { showPassageAction } from "./controls";
import { test, expect, type Page, type Locator } from "@playwright/test";
import path from "node:path";
import JSZip from "jszip";
import { textPdf } from "../helpers/text-pdf";
import { numberedPdf } from "../helpers/numbered-pdf";
import { scanPdf } from "../helpers/scanned-pdf";
import { clickTool, observePaperTurns } from "./controls";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("leafmark-controls-pinned", "true"));
});

test("closing during recognition releases the job so library preparation can resume", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    (window as any).__preparationHidden = true; (window as any).__heldRecognition = false; (window as any).__heldWorkerStopped = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => (window as any).__preparationHidden });
    let held: Worker | undefined;
    const post = Worker.prototype.postMessage, terminate = Worker.prototype.terminate;
    Worker.prototype.postMessage = function(message: any, ...args: any[]) {
      if (message?.action === "recognize" && !(window as any).__heldRecognition) {
        held = this; (window as any).__heldRecognition = true; return;
      }
      return (post as any).call(this, message, ...args);
    };
    Worker.prototype.terminate = function() {
      if (this === held) (window as any).__heldWorkerStopped = true;
      return terminate.call(this);
    };
  });
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "Resume recognition.pdf", mimeType: "application/pdf", buffer: await scanPdf(page, false, 2) });
  await page.locator(".book-cover-link").click();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  await page.evaluate(() => { (window as any).__preparationHidden = false; document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(() => page.evaluate(() => !!(window as any).__heldRecognition), { timeout: 30_000 }).toBe(true);
  await clickTool(page, "Reading settings");
  await page.getByRole("link", { name: "Back to library", exact: true }).click();
  await expect.poll(() => page.evaluate(() => !!(window as any).__heldWorkerStopped)).toBe(true);
  await page.getByRole("button", { name: /^Details for/ }).click();
  await expect(page.locator(".book-preparation")).toContainText("Text ready", { timeout: 60_000 });
  expect(errors).toEqual([]);
});

test("an imported scan is prepared in the library and reopens with saved text and settings", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    (window as any).__textJobs = 0; (window as any).__ocrJobs = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(message: any, ...args: any[]) {
      if (message?.action === "recognize") (window as any).__ocrJobs++;
      if (message?.action === "GetTextContent") (window as any).__textJobs++;
      return (post as any).call(this, message, ...args);
    };
  });
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "Prepared scan.pdf", mimeType: "application/pdf", buffer: await scanPdf(page, false, 2) });
  await page.getByRole("button", { name: /^Details for/ }).click();
  await expect(page.locator(".book-preparation")).toContainText("Text ready", { timeout: 60_000 });
  await page.getByRole("dialog", { name: "Book details" }).getByRole("button", { name: "Close", exact: true }).click();
  expect(await page.evaluate(() => (window as any).__ocrJobs)).toBe(2);
  await page.evaluate(() => { (window as any).__ocrJobs = 0; (window as any).__textJobs = 0; });
  await page.route("**/ocr/**", route => route.abort());
  await page.locator(".book-cover-link").click();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  await expect(page.locator('.pdf-page[data-page="1"] .ocr-text-layer')).toContainText("Reading opens");
  await clickTool(page, "Reading settings");
  await page.getByRole("combobox", { name: "Fit", exact: true }).selectOption("page");
  await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("1.5");
  await expect(page.locator(".reader-host")).not.toHaveClass(/pdf-zooming/, { timeout: 15_000 });
  await expect.poll(() => page.evaluate(async () => {
    const { list } = await import("/src/db.ts"); const { readDeviceReading } = await import("/src/deviceReading.ts");
    const view = await readDeviceReading((await list("book"))[0].id); return { fit: view.pdfLayout?.fit, zoom: view.zoom };
  })).toEqual({ fit: "page", zoom: 1.5 });
  await page.reload();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  await clickTool(page, "Reading settings");
  await expect(page.getByRole("combobox", { name: "Fit", exact: true })).toHaveValue("page");
  await expect(page.getByRole("combobox", { name: "Zoom", exact: true })).toHaveValue("1.5");
  await expect(page.locator('.pdf-page[data-page="1"] .ocr-text-layer')).toContainText("Reading opens");
  expect(await page.evaluate(() => ({ ocr: (window as any).__ocrJobs, extraction: (window as any).__textJobs }))).toEqual({ ocr: 0, extraction: 0 });
});

test("Reading settings opens while a neighbouring PDF page is still loading", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 1280 });
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "Immediate tools.pdf", mimeType: "application/pdf", buffer: numberedPdf(3) });
  await page.evaluate(async () => {
    const { PdfReader } = await import(/* @vite-ignore */ "/src/reader/pdf.ts");
    const proto = PdfReader.prototype as any, render = proto.render;
    proto.render = async function(state: any) {
      if (state.n === 2 && this.preloading && !(window as any).__neighbourPaused) {
        (window as any).__neighbourPaused = true;
        await new Promise<void>(resolve => { (window as any).__finishNeighbour = resolve; });
      }
      return render.call(this, state);
    };
  });
  await page.locator(".book-cover-link").click();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  await expect.poll(() => page.evaluate(() => !!(window as any).__finishNeighbour)).toBe(true);
  await clickTool(page, "Reading settings");
  await expect(page.locator(".reader-panel")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Fit", exact: true })).toBeEnabled();
  await page.getByRole("combobox", { name: "Fit", exact: true }).selectOption("page");
  await expect(page.locator(".reader-host")).toHaveAttribute("aria-busy", "false");
  await page.evaluate(() => (window as any).__finishNeighbour());
});

test("visible PDF pages render while scrolling before and after reopening", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "Scrolling.pdf", mimeType: "application/pdf", buffer: numberedPdf(16) });
  await page.locator(".book-cover-link").click();
  const host = page.locator(".reader-host");
  const sheet = (n: number) => host.locator(`.pdf-page[data-page="${n}"]`);
  async function readWhileScrolling(n: number) {
    await sheet(n).evaluate(el => el.scrollIntoView({ block: "start" }));
    await expect.poll(async () => {
      // Drive the same continuous scroll input on desktop and touch-only WebKit.
      await host.evaluate(el => {
        el.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, bubbles: true }));
        el.scrollTop += 1;
      });
      return sheet(n).evaluate(el => !!el.querySelector("canvas") && el.querySelector(".textLayer")?.textContent);
    }, { intervals: [100, 200] }).toBe(`Page ${n}`);
  }
  await expect(sheet(1).locator("canvas")).toBeVisible();
  await readWhileScrolling(9);
  await expect(page.locator(".reader-progress")).toContainText("Page 9");
  await page.goto("/#/");
  await page.locator(".book-cover-link").click();
  await expect(page.locator(".reader-progress")).toContainText("Page 9");
  await expect(sheet(9).locator(".textLayer")).toHaveText("Page 9");
  await readWhileScrolling(10);
  await readWhileScrolling(8);
  await readWhileScrolling(1);
});

async function open(page: Page, format: string) {
  await page.goto("/");
  if (format === "pdf") await page.locator("input[type=file]").setInputFiles({ name: "Reading.pdf", mimeType: "application/pdf", buffer: textPdf(["Thoughtful reading opens a world of ideas.", "Another line for selecting a passage."]) });
  else if (format === "epub") await page.locator("input[type=file]").setInputFiles(path.resolve("tests/fixtures/alice.epub"));
  else {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Thoughtful reading opens a world of ideas.</w:t></w:r></w:p></w:body></w:document>');
    await page.locator("input[type=file]").setInputFiles({ name: "Reading.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: await zip.generateAsync({ type: "nodebuffer" }) });
  }
  await page.locator(".book-cover-link").click();
  if (format === "pdf") await expect(page.locator('.pdf-page[data-page="1"] .textLayer span').first()).toBeVisible();
  if (format === "docx") await expect(page.locator(".docx-content p").first()).toBeVisible();
  if (format === "epub") await expect(page.locator(".reader-host .epub-view iframe").first()).toBeVisible();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  if (format === "epub") {
    await clickTool(page, "Contents");
    await page.locator(".toc-item").filter({ hasText: /rabbit|chapter|down/i }).first().click();
  }
}

async function textPoint(locator: Locator, text: string, offset: number) {
  const point = await locator.evaluate(async (el, { text, offset }) => {
    const doc = el.ownerDocument;
    await doc.fonts.ready;
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const index = node.data.indexOf(text);
      if (index < 0) continue;
      const range = doc.createRange();
      range.setStart(node, index + offset);
      range.collapse(true);
      const caret = range.getBoundingClientRect();
      const element = el.getBoundingClientRect();
      return { x: caret.x - element.x, y: caret.y + caret.height / 2 - element.y };
    }
    throw new Error(`No text node contains ${text}`);
  }, { text, offset });
  const box = (await locator.boundingBox())!;
  return { x: box.x + point.x, y: box.y + point.y };
}

for (const format of ["pdf", "epub", "docx"] as const) {
  test(`desktop ${format} mouse drag keeps the page still and highlights the final range`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "Desktop mouse regression.");
    await open(page, format);
    if (format === "docx") {
      await clickTool(page, "Reading mode");
      await expect(page.locator(".reader-header")).toBeHidden();
    }
    const host = page.locator(".reader-host");
    const first = format === "pdf" ? host.locator(".textLayer span").first() :
      format === "epub" ? host.frameLocator("iframe").first().locator("p").filter({ hasText: "Alice was beginning" }).first() :
      host.locator(".docx-content p").first();
    const second = format === "pdf" ? host.locator(".textLayer span").nth(1) : first;
    await expect(first).toBeVisible();
    if (format === "pdf") await expect(host).not.toHaveAttribute("aria-busy", "true");
    const text = format === "epub" ? "Alice was beginning" : "Thoughtful reading";
    const startOffset = 3;
    const start = await textPoint(first, text, startOffset);
    const end = format === "pdf" ? await textPoint(second, "Another line", "Another line".length) :
      await textPoint(first, text, text.length);
    const expected = (format === "pdf" ? "Thoughtful reading opens a world of ideas.\nAnother line" : text).slice(startOffset);
    const top = (await first.boundingBox())!.y;
    const popup = page.locator(".passage-popup");

    // Hold a backward multiline range on the PDF. Move again after a paint
    // so the old toolbar/layout race has a chance to redirect the drag.
    const [from, to] = format === "pdf" ? [end, start] : [start, end];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, from.y, { steps: 8 });
    await expect.poll(() => first.evaluate(el => el.ownerDocument.getSelection()?.toString() || "")).not.toBe("");
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(popup).toBeHidden();
    expect((await first.boundingBox())!.y).toBeCloseTo(top, 0);
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expect(popup).toBeVisible();
    expect((await first.boundingBox())!.y).toBeCloseTo(top, 0);
    await expect(host).not.toHaveClass(/selection-top-rail/);
    await showPassageAction(page, "yellow highlight");
    await page.getByRole("button", { name: "yellow highlight", exact: true }).click();
    await expect.poll(() => page.evaluate(async () => {
      const { list } = await import("/src/db.ts");
      return (await list("annotation")).map(mark => mark.text);
    })).toEqual([expected]);
    await page.reload();
    await clickTool(page, "Highlights and notes");
    await expect(page.locator(".annotation-card blockquote")).toHaveText(expected);
  });
}

test("releasing the mouse outside the EPUB frame lets the next native selection open tools", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Desktop mouse regression.");
  await open(page, "epub");
  const reader = page.locator(".reader-host");
  const frame = reader.locator("iframe").first();
  const paragraph = frame.contentFrame().locator("p").filter({ hasText: "Alice was beginning" }).first();
  const start = await textPoint(paragraph, "Alice was beginning", 3);
  const end = await textPoint(paragraph, "Alice was beginning", 15);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await expect.poll(() => paragraph.evaluate(el => el.ownerDocument.getSelection()?.toString() || "")).not.toBe("");
  await expect(page.locator(".passage-popup")).toBeHidden();
  // The scrolled chapter's iframe can be thousands of pixels tall. Release
  // on the top-level toolbar, a visible target outside the iframe's hit area.
  const header = (await page.locator(".reader-header").boundingBox())!;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.up();

  // A keyboard-style range can open tools without starting a new mouse
  // gesture, so it detects a press left active in the old iframe.
  await paragraph.scrollIntoViewIfNeeded();
  await paragraph.evaluate(el => {
    const doc = el.ownerDocument;
    const range = doc.createRange();
    range.selectNodeContents(el);
    const selection = doc.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await expect(page.locator(".passage-popup")).toBeVisible();
  await expect(page.locator(".selection-excerpt")).toContainText("Alice was beginning");
});

async function hold(page: Page, text: Locator, chromium: boolean) {
  const point = await text.evaluate(el => {
    const doc = el.ownerDocument, walker = doc.createTreeWalker(el, 4);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const word = /[\p{L}\p{N}]{3,}/u.exec(node.textContent || "");
      if (!word) continue;
      const range = doc.createRange(); range.setStart(node, word.index); range.setEnd(node, word.index + Math.min(3, word[0].length));
      const r = range.getBoundingClientRect();
      if (r.width && r.height) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    throw new Error("No visible word");
  });
  if (chromium) {
    const frame = await text.evaluate(el => {
      const frame = el.ownerDocument.defaultView?.frameElement as HTMLElement | null;
      const r = frame?.getBoundingClientRect(); return { x: r?.left || 0, y: r?.top || 0 };
    });
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: point.x + frame.x, y: point.y + frame.y }] });
    await page.waitForTimeout(700);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await session.detach();
  } else {
    // WebKit has no CDP touch injection; exercise the same document listeners.
    await text.evaluate((el, point) => {
      const event = new Event("touchstart", { bubbles: true });
      Object.defineProperty(event, "touches", { value: [{ clientX: point.x, clientY: point.y }] }); el.dispatchEvent(event);
    }, point);
    await page.waitForTimeout(700);
    await text.dispatchEvent("touchend", { touches: [] });
  }
}

for (const format of ["pdf", "epub", "docx"]) test(`${format} touch selection uses app handles and Copy without a native range`, async ({ page, browserName, isMobile }) => {
  test.skip(!isMobile);
  await open(page, format);
  const text = format === "pdf" ? page.locator(".textLayer span").first() : format === "docx" ? page.locator(".docx-content p").first() : page.frameLocator(".reader-host .epub-view iframe").locator("p").filter({ hasText: /Alice/ }).first();
  await clickTool(page, "Reading mode");
  await expect(page.locator(".reader-header")).toBeHidden();
  await expect(text).toBeVisible();
  await hold(page, text, browserName === "chromium");
  await expect(page.locator(".passage-popup")).toBeVisible();
  expect(await text.evaluate(el => el.ownerDocument.getSelection()?.toString() || "")).toBe("");
  expect(await text.evaluate(el => el.ownerDocument.querySelectorAll(".pdf-selection-handle").length)).toBe(2);
  expect(await text.evaluate(el => el.ownerDocument.querySelectorAll(".app-selection-overlay i").length)).toBeGreaterThan(0);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { (window as any).__copied = text; } } });
  });
  const passage = await page.locator(".selection-excerpt").textContent();
  await showPassageAction(page, "Copy");
  await page.getByRole("button", { name: "Copy", exact: true }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).__copied)).toBe(passage);
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("Denied"); } } }); });
  await showPassageAction(page, "Copy");
  await page.getByRole("button", { name: "Copy", exact: true }).tap();
  await expect(page.locator(".toast")).toContainText("Copy was blocked");
  expect(await text.evaluate(el => el.ownerDocument.getSelection()?.toString() || "")).toBe("");
  await showPassageAction(page, "yellow highlight");
  await page.getByRole("button", { name: "yellow highlight", exact: true }).tap();
  await expect.poll(() => page.evaluate(async () => { const { list } = await import(/* @vite-ignore */ "/src/db.ts"); return (await list("annotation")).length; })).toBe(1);
  await page.screenshot({ path: test.info().outputPath(`${format}-app-selection.png`) });
  await page.getByRole("button", { name: "Add note", exact: true }).tap();
  const note = page.getByRole("textbox", { name: "Note for selected passage" });
  await note.fill("A personal reading note");
  expect(await note.evaluate((el: HTMLTextAreaElement) => {
    el.setSelectionRange(2, 10);
    return { start: el.selectionStart, end: el.selectionEnd, nativeMenu: el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })) };
  })).toEqual({ start: 2, end: 10, nativeMenu: true });
});

test("rapid zoom buttons retain a preview until the final zoom is rendered", async ({ page }) => {
  await open(page, "pdf");
  await clickTool(page, "Reading settings");
  await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("3");
  await expect(page.locator(".reader-host")).not.toHaveClass(/pdf-zooming/, { timeout: 15_000 });
  expect(await page.locator(".pdf-page canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width * canvas.height)).toBeLessThanOrEqual(6_000_000);
  await page.getByRole("combobox", { name: "Zoom", exact: true }).evaluate(select => {
    for (const value of ["1.5", "2", "1.25"]) { (select as HTMLSelectElement).value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }
  });
  await expect(page.locator(".reader-host")).not.toHaveClass(/pdf-zooming/, { timeout: 15_000 });
  await expect(page.locator(".pdf-zoom-preview")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Zoom", exact: true })).toHaveValue("1.25");
  await expect.poll(() => page.evaluate(async () => {
    const { list } = await import(/* @vite-ignore */ "/src/db.ts");
    const { readDeviceReading } = await import(/* @vite-ignore */ "/src/deviceReading.ts");
    const book = (await list("book"))[0]; return (await readDeviceReading(book.id)).zoom;
  })).toBe(1.25);
  await expect(page.locator(".pdf-page canvas")).toHaveCount(1);
  await expect(page.locator(".pdf-page .textLayer")).toHaveCount(1);
});

test("repeated curls reuse one isolated renderer and idle without animation callbacks", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles(path.resolve("tests/fixtures/tracemonkey.pdf"));
  await page.locator(".book-cover-link").click();
  await expect(page.locator('.pdf-page[data-page="1"] .textLayer span').first()).toBeVisible();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  await clickTool(page, "Reading settings");
  await page.getByRole("combobox", { name: "Navigation", exact: true }).selectOption("paginated");
  await page.getByRole("button", { name: "Close panel", exact: true }).click();
  await page.locator('.pdf-page[data-page="1"]').hover({ position: { x: 120, y: 100 } });
  await expect(page.locator(".reader-host")).toHaveAttribute("aria-busy", "false");
  await expect.poll(() => page.locator(".turn-surface-cache img").evaluateAll(images => images.length >= 2 && images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  const turns = await observePaperTurns(page);
  await clickTool(page, "Next page");
  await expect.poll(turns).toBe(1);
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
  const realm = await page.locator(".paper-turn-realm").elementHandle();
  expect(realm).toBeTruthy();
  await realm!.evaluate((el: HTMLIFrameElement) => {
    const win = el.contentWindow!; (win as any).__frames = 0;
    const count = () => { (win as any).__frames++; win.requestAnimationFrame(count); }; win.requestAnimationFrame(count);
  });
  await page.waitForTimeout(600);
  expect(await realm!.evaluate((el: HTMLIFrameElement) => (el.contentWindow as any).__frames)).toBe(0);
  const started = Date.now();
  await clickTool(page, "Next page");
  await expect(page.locator(".reader-progress")).toContainText("Page 3");
  expect(Date.now() - started).toBeGreaterThan(250);
  expect(await realm!.evaluate(el => el.isConnected)).toBe(true);
  expect(await realm!.evaluate((el: HTMLIFrameElement) => (el.contentWindow as any).__frames)).toBeGreaterThan(0);
  const frames = await realm!.evaluate((el: HTMLIFrameElement) => (el.contentWindow as any).__frames);
  await page.waitForTimeout(120);
  expect(await realm!.evaluate((el: HTMLIFrameElement) => (el.contentWindow as any).__frames)).toBe(frames);
  await expect.poll(() => page.locator(".turn-surface-cache").count()).toBeLessThanOrEqual(3);
});


test("a new scroll during PDF sharpening supersedes the old fit position", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles(path.resolve("tests/fixtures/tracemonkey.pdf"));
  await page.locator(".book-cover-link").click();
  await expect(page.locator('.pdf-page[data-page="1"] .textLayer span').first()).toBeVisible();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  await clickTool(page, "Reading settings");
  await page.evaluate(async () => {
    const { PdfReader } = await import(/* @vite-ignore */ "/src/reader/pdf.ts");
    const proto = PdfReader.prototype as any, original = proto.render;
    let slow = true;
    proto.render = async function(...args: unknown[]) {
      if (slow && this.layingOut && this.layout.fit === "page") {
        slow = false; this.host.dataset.testSharpening = "true";
        await new Promise<void>(resolve => { (window as any).__finishSharpening = resolve; });
        delete this.host.dataset.testSharpening;
      }
      return original.apply(this, args);
    };
  });
  await page.getByRole("combobox", { name: "Fit", exact: true }).selectOption("page");
  await expect(page.locator(".reader-host")).toHaveAttribute("data-test-sharpening", "true");
  await page.locator('.pdf-page[data-page="3"]').evaluate(element => element.scrollIntoView({ block: "start" }));
  await page.evaluate(() => (window as any).__finishSharpening());
  await expect(page.locator(".reader-progress")).toContainText("Page 3");
  await expect(page.locator(".reader-host")).not.toHaveAttribute("data-test-sharpening", "true");
});
