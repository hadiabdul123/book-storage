import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { clickTool, observePaperTurns } from "./controls";
import { numberedPdf } from "../helpers/numbered-pdf";
import { scanPdf } from "../helpers/scanned-pdf";

async function open(page: Page, format = "pdf", beforeOpen?: () => Promise<void>) {
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles(path.resolve(`tests/fixtures/${format === "pdf" ? "tracemonkey.pdf" : "alice.epub"}`));
  await expect(page.locator(".book-card")).toHaveCount(1);
  await beforeOpen?.();
  await page.locator(".book-cover-link").click();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  await expect(page.locator(".reader-loading")).toHaveCount(0);
  if (format === "pdf") await expect(page.locator('.pdf-page[data-page="1"] .textLayer span').first()).toBeVisible();
  if (format === "epub") {
    await clickTool(page, "Contents");
    await page.locator(".toc-item").filter({ hasText: /rabbit|chapter|down/i }).first().click();
  }
  await clickTool(page, "Reading settings");
  await page.getByRole("combobox", { name: format === "pdf" ? "Navigation" : "Layout", exact: true }).selectOption("paginated");
  if (format === "pdf") await page.getByRole("combobox", { name: "Fit", exact: true }).selectOption("page");
  await page.getByRole("button", { name: "Close panel", exact: true }).click();
  await expect(page.locator(".reader-host")).toHaveAttribute("data-edge-turns", "true");
  if (format === "pdf") await expect(page.locator('.pdf-page[data-page="1"] .textLayer span').first()).toBeVisible();
}
async function drag(page: Page, fraction: number, release = true) {
  const paper = page.locator('.pdf-page:not([hidden])').first();
  const box = (await paper.boundingBox())!;
  await page.mouse.move(box.x + box.width - 8, box.y + box.height * .8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * fraction, box.y + box.height * .72, { steps: 12 });
  if (release) await page.mouse.up();
  return box;
}
test("PDF curl follows a held edge, reverses without navigation, and commits a complete turn", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("leafmark-reader-comfort-v1", JSON.stringify({texture:"ripples", strength:35})));
  await open(page);
  await expect(page.locator('.pdf-page[data-page="1"] canvas')).toBeVisible();
  const box = await drag(page, .60, false);
  await expect(page.locator(".reader-host")).toHaveAttribute("data-page-turn-state", "user_fold");
  await page.waitForTimeout(1800);
  await expect(page.locator(".paper-turn-stage")).toBeVisible();
  const surface = (el: Element) => getComputedStyle(el, "::before").backgroundImage;
  const livePaper = await page.locator('.pdf-page[data-page="1"]').evaluate(surface);
  expect(livePaper).toContain("radial-gradient");
  expect(await page.frameLocator(".paper-turn-stage").locator(".pdf-turn-content").first().evaluate(surface)).toBe(livePaper);
  await expect(page.locator(".reader-progress")).toContainText("Page 1");
  await page.screenshot({ path: `.local/curl-${test.info().project.name}.png` });
  await page.mouse.move(box.x + box.width - 8, box.y + box.height * .8, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
  await expect(page.locator(".reader-progress")).toContainText("Page 1");
  // A drag across most of the page commits without requiring the test mouse
  // to leave the browser viewport when the paper fills an iPad's width.
  await drag(page, .20);
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
  // Backward folds use the same cancellation threshold in portrait mode.
  const second = (await page.locator('.pdf-page[data-page="2"]').boundingBox())!;
  await page.mouse.move(second.x + 8, second.y + second.height * .7); await page.mouse.down();
  await page.mouse.move(second.x + second.width * .6, second.y + second.height * .6, { steps: 12 });
  await expect(page.locator(".reader-host")).toHaveAttribute("data-page-turn-state", "user_fold");
  await page.mouse.move(second.x + 8, second.y + second.height * .7, { steps: 10 }); await page.mouse.up();
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
  await page.locator(".reader-host").focus(); await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".reader-progress")).toContainText("Page 1");
});
test("two-page spreads keep pairs and an odd final blank without counting a new page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "Three pages.pdf", mimeType: "application/pdf", buffer: numberedPdf(3) });
  await page.locator(".book-cover-link").click();
  await expect(page.locator(".reader-loading")).toHaveCount(0);
  await expect(page.locator('.pdf-page[data-page="1"] canvas')).toBeVisible();
  await clickTool(page, "Reading settings");
  await page.getByRole("combobox", { name: "Pages across", exact: true }).selectOption("2");
  await page.getByRole("combobox", { name: "Navigation", exact: true }).selectOption("paginated");
  await page.getByRole("combobox", { name: "Fit", exact: true }).selectOption("page");
  await page.getByRole("button", { name: "Close panel", exact: true }).click();
  await expect(page.locator(".reader-host")).toHaveAttribute("data-columns", "2");
  await expect(page.locator(".pdf-spread:visible .pdf-page")).toHaveCount(2);
  const gutter = () => page.evaluate(() => {
    const first = document.querySelector('.pdf-page[data-page="1"]')!.getBoundingClientRect();
    const mate = document.querySelector('.pdf-page[data-page="2"]')!.getBoundingClientRect();
    return mate.x - first.right;
  });
  await expect(page.locator(".reader-host")).toHaveAttribute("aria-busy", "false");
  await expect.poll(gutter).toBeCloseTo(2, 0);
  for (const height of [799, 801, 800]) {
    await page.setViewportSize({ width: 1280, height });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.locator(".reader-host")).toHaveAttribute("aria-busy", "false");
    await expect.poll(gutter).toBeCloseTo(2, 0);
  }
  await page.screenshot({ path: `.local/book-spread-${test.info().project.name}.png` });
  await clickTool(page, "Next page");
  await expect(page.locator(".reader-progress")).toContainText("Page 3");
  await expect(page.locator(".pdf-spread:visible .pdf-blank-page")).toHaveCount(1);
  await clickTool(page, "Next page");
  await expect(page.locator(".reader-host")).not.toHaveAttribute("data-page-turning", /.+/);
  await expect(page.locator(".reader-progress")).toContainText("Page 3");
  await clickTool(page, "Previous page");
  await expect(page.locator(".reader-progress")).toContainText("Page 1");
});
for (const scanned of [false, true]) for (const effect of ["none", "curl"] as const) {
  test(`Android PDF swipes show the printed page with ${effect} turns and ${scanned ? "scanned" : "native"} text`, async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== "chromium" || !isMobile);
    await page.goto("/");
    const buffer = scanned ? await scanPdf(page, false, 3) : numberedPdf(3);
    await page.locator("input[type=file]").setInputFiles({ name: "Swipe.pdf", mimeType: "application/pdf", buffer });
    await expect(page.locator(".book-card")).toHaveCount(1);
    await page.evaluate(async effect => {
      const { list } = await import(/* @vite-ignore */ "/src/db.ts");
      const { writeDeviceReading } = await import(/* @vite-ignore */ "/src/deviceReading.ts");
      await writeDeviceReading((await list("book"))[0].id, { swipeToTurn: true, pageTurnEffect: effect, pdfLayout: { columns: 1, fit: "page", navigation: "paginated" } });
    }, effect);
    // Hold the selection layer on page two. Navigation must still publish its bitmap.
    await page.evaluate(async () => {
      const { PdfReader } = await import(/* @vite-ignore */ "/src/reader/pdf.ts");
      const proto = PdfReader.prototype as any, prepare = proto.prepareTextLayer;
      const gate = new Promise<void>(resolve => { (window as any).releasePdfText = resolve; });
      proto.prepareTextLayer = async function(...args: any[]) {
        if (args[0].n === 2) await gate;
        return prepare.apply(this, args);
      };
    });
    await page.locator(".book-cover-link").click();
    await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
    const session = await page.context().newCDPSession(page);
    const visible = page.locator(".pdf-page:visible").first();
    async function swipe(forward: boolean) {
      const box = (await visible.boundingBox())!;
      const y = box.y + box.height * .52;
      const point = (fraction: number) => [{ x: box.x + box.width * (forward ? 1 - fraction : fraction), y }];
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(.2) });
      for (const x of [.24, .32, .42, .55, .7]) await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(x) });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    async function printedText(n: number) {
      await expect(page.locator(".reader-progress")).toContainText("Page " + n);
      await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
      const box = (await visible.boundingBox())!;
      // Capture the composited screen, including any sheet covering the canvas.
      const png = await page.screenshot({ scale: "css", clip: { x: Math.round(box.x + box.width * .08),
        y: Math.round(box.y + box.height * .065), width: Math.round(box.width * .6), height: Math.round(box.height * .14) } });
      return page.evaluate(async data => {
        const image = new Image(); image.src = "data:image/png;base64," + data; await image.decode();
        const c = document.createElement("canvas"); c.width = image.width; c.height = image.height;
        const ctx = c.getContext("2d")!; ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
        let ink = "";
        for (let i = 0; i < pixels.length; i += 4) ink += pixels[i] < 100 ? "1" : "0";
        return ink;
      }, png.toString("base64"));
    }
    await swipe(true);
    const second = await printedText(2);
    expect(second.match(/1/g)?.length ?? 0).toBeGreaterThan(40);
    await page.evaluate(() => (window as any).releasePdfText());
    if (!scanned) await expect(visible.locator(".textLayer")).toHaveText("Page 2");
    await swipe(true);
    const third = await printedText(3);
    expect(third.match(/1/g)?.length ?? 0).toBeGreaterThan(40);
    if (!scanned) expect(third === second).toBe(false);
    // Simulate losing a cached surface while the reader still remembers loading it.
    await page.locator('.pdf-page[data-page="2"] canvas').evaluate(canvas => canvas.remove());
    await swipe(false);
    expect((await printedText(2)) === second).toBe(true);
    await page.goto("/#/");
    await page.locator(".book-cover-link").click();
    await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
    expect((await printedText(2)) === second).toBe(true);
    await visible.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
      canvas.width = 0;
      canvas.dispatchEvent(new Event("contextlost"));
    });
    await expect.poll(async () => (await printedText(2)) === second).toBe(true);
    await session.detach();
  });
}
test("native Android touch can hold and cancel a fold without a second swipe navigation", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || !isMobile);
  await open(page);
  const box = (await page.locator('.pdf-page[data-page="1"]').boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const touch = (type: string, x?: number, y?: number) => session.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: x === undefined ? [] : [{ x, y: y! }] });
  const y = box.y + box.height * .7;
  await touch("touchStart", box.x + box.width - 10, y);
  for (let n = 1; n <= 8; n++) {
    await touch("touchMove", box.x + box.width - 10 - box.width * .35 * n / 8, y - n * 2);
    await page.waitForTimeout(20); // Native touch input advances on display frames.
  }
  await expect(page.locator(".reader-host")).toHaveAttribute("data-page-turn-state", "user_fold");
  await page.waitForTimeout(1800);
  await expect(page.locator(".paper-turn-stage")).toBeVisible();
  await touch("touchMove", box.x + box.width - 10, y); await touch("touchEnd");
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
  await expect(page.locator(".reader-progress")).toContainText("Page 1");
  await session.detach();
});
test("EPUB edge folds show the book and remain reversible without changing the live text", async ({ page }) => {
  await open(page, "epub");
  const bookId = page.url().split("/read/")[1].split("?")[0];
  const savedLocator = () => page.evaluate(async id => {
    const { get } = await import(/* @vite-ignore */ "/src/db.ts");
    const position = await get("position", id);
    return position?.locator.type === "epub" ? position.locator : undefined;
  }, bookId);
  const savedCfi = async () => (await savedLocator())?.cfi;
  // The fixture opens on its title page before Contents navigates to chapter 1.
  // Wait for that chapter's debounced save, not just any earlier saved position.
  await expect.poll(async () => (await savedLocator())?.href.split("#")[0], { timeout: 15000 })
    .toMatch(/(?:^|\/)chapter_001\.xhtml$/);
  const cfi = await savedCfi();
  // Location generation refines percentages in the background without moving
  // the CFI. Compare the actual first paragraph's viewport position instead.
  const paragraph = page.frameLocator(".reader-host iframe").first().locator("p").filter({ hasText: "Alice was beginning" }).first();
  const before = await paragraph.boundingBox();
  const box = (await page.locator(".reader-host").boundingBox())!;
  await page.mouse.move(box.x + box.width - 8, box.y + box.height * .8); await page.mouse.down();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .7, { steps: 12 });
  await expect(page.locator(".reader-host")).toHaveAttribute("data-page-turn-state", "user_fold");
  await page.waitForTimeout(1800);
  await expect(page.locator(".paper-turn-stage")).toBeVisible();
  await page.screenshot({ path: `.local/epub-curl-${test.info().project.name}.png` });
  const held = (await paragraph.boundingBox())!;
  expect(held.width).toBe(before!.width);
  expect(Math.abs(held.y - before!.y)).toBeLessThanOrEqual(4);
  expect(await savedCfi()).toBe(cfi);
  const liveFont = await paragraph.evaluate(el => getComputedStyle(el.ownerDocument.body).fontFamily);
  const copyFonts = await page.locator(".paper-turn-stage").evaluate((el: HTMLIFrameElement) =>
    [...el.contentDocument!.querySelectorAll(".turn-leaf iframe")].map(frame => {
      const doc = (frame as HTMLIFrameElement).contentDocument!;
      return getComputedStyle(doc.body).fontFamily;
    }));
  expect(copyFonts.length).toBeGreaterThan(0);
  expect(copyFonts.every(font => font === liveFont)).toBe(true);
  await page.mouse.move(box.x + box.width - 8, box.y + box.height * .8, { steps: 12 }); await page.mouse.up();
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
  expect(Math.abs((await paragraph.boundingBox())!.y - before!.y)).toBeLessThanOrEqual(4);
  await page.goto("/#/"); // Unmount flushes the live position immediately.
  expect(await savedCfi()).toBe(cfi);
});
test("EPUB button curls retain selectable text; instant preference survives reload", async ({ page }) => {
  await open(page, "epub");
  const before = await page.locator(".reader-progress").textContent();
  const turns = await observePaperTurns(page);
  await clickTool(page, "Next page");
  await expect.poll(turns).toBe(1);
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
  await expect(page.locator(".reader-progress")).not.toHaveText(before!);
  await expect(page.locator(".reader-host .epub-view iframe").first()).toBeVisible();
  await clickTool(page, "Reading settings");
  await page.getByLabel("Page-turn effect", { exact: true }).selectOption("none");
  const bookId = page.url().split("/read/")[1].split("?")[0];
  await expect.poll(() => page.evaluate(async id => {
    const { readDeviceReading } = await import(/* @vite-ignore */ "/src/deviceReading.ts");
    return (await readDeviceReading(id)).pageTurnEffect;
  }, bookId)).toBe("none");
  await page.reload();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  await expect(page.locator(".reader-loading")).toHaveCount(0);
  await clickTool(page, "Reading settings");
  await expect(page.getByLabel("Page-turn effect", { exact: true })).toHaveValue("none");
});
test("fullscreen requests hidden navigation and restores pinned controls on exit", async ({ page }) => {
  await page.addInitScript(() => {
    let element: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", { get: () => element });
    HTMLElement.prototype.requestFullscreen = async function(options) {
      (window as any).__fullscreenOptions = options;
      element = this; document.dispatchEvent(new Event("fullscreenchange"));
    };
    document.exitFullscreen = async () => { element = null; document.dispatchEvent(new Event("fullscreenchange")); };
    localStorage.setItem("leafmark-controls-pinned", "true");
  });
  await open(page);
  await clickTool(page, "Enter fullscreen reading");
  await expect(page.locator(".reader-header")).toBeHidden();
  expect(await page.evaluate(() => (window as any).__fullscreenOptions)).toEqual({ navigationUI: "hide" });
  expect(await page.evaluate(() => document.fullscreenElement?.className)).toContain("reader-shell");
  await clickTool(page, "Exit fullscreen reading");
  await expect(page.locator(".reader-header")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("leafmark-controls-pinned"))).toBe("true");
});
test("browser fullscreen enters quiet reading and exits through the fullscreen event", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  await open(page);
  test.skip(!(await page.evaluate(() => document.fullscreenEnabled)));
  await clickTool(page, "Enter fullscreen reading");
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains("reader-shell"))).toBe(true);
  await expect(page.locator(".reader-header")).toBeHidden();
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator(".reader-header")).toBeVisible();
});
test("denied fullscreen retains quiet reading and can restore pinned controls", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("leafmark-controls-pinned", "true");
    HTMLElement.prototype.requestFullscreen = () => Promise.reject(new DOMException("Fullscreen denied", "NotAllowedError"));
  });
  await open(page);
  await clickTool(page, "Enter fullscreen reading");
  await expect(page.locator(".reader-header")).toBeHidden();
  await expect(page.locator('.toast[role="status"]')).toContainText("browser did not allow fullscreen");
  await clickTool(page, "Exit fullscreen reading");
  await expect(page.locator(".reader-header")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("leafmark-controls-pinned"))).toBe("true");
});

test("automatic turns finish when hidden preview animation clocks are paused", async ({ page }) => {
  await page.addInitScript(() => {
    if (window === window.top) return;
    const native = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => {
      const frame = window.frameElement;
      if (!frame?.matches(".paper-turn-stage,.paper-turn-realm") || getComputedStyle(frame).visibility !== "hidden") return native(callback);
      // Model browsers that defer a hidden iframe's RAF until it is visible.
      const observer = new MutationObserver(() => {
        if (getComputedStyle(frame).visibility === "hidden") return;
        observer.disconnect(); native(callback);
      });
      observer.observe(frame, { attributes: true, attributeFilter: ["style"] });
      return 0;
    };
  });
  await open(page);
  // Exercise the hidden-clock path after cold PDF snapshots are ready;
  // preview preparation has its own bounded navigation fallback.
  await page.locator('.pdf-page[data-page="1"]').hover({ position: { x: 30, y: 100 } });
  await expect(page.locator(".reader-host")).toHaveAttribute("aria-busy", "false");
  await expect.poll(() => page.locator(".turn-surface-cache img").evaluateAll(images => images.length >= 2 && images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)), { timeout: 15_000 }).toBe(true);
  const turns = await observePaperTurns(page);
  await clickTool(page, "Next page");
  await expect.poll(turns).toBe(1);
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
});

test("a keyboard page turn waits for a queued PDF fit instead of being lost", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { PdfReader } = await import(/* @vite-ignore */ "/src/reader/pdf.ts");
    const prototype = PdfReader.prototype as any, original = prototype.relayout;
    let slow = true;
    prototype.relayout = async function(...args: unknown[]) {
      if (!slow || this.layout.fit !== "width") return original.apply(this, args);
      slow = false;
      this.host.dataset.testViewPending = "true";
      await new Promise(resolve => setTimeout(resolve, 1000));
      try { await original.apply(this, args); }
      finally { delete this.host.dataset.testViewPending; }
    };
  });
  await clickTool(page, "Reading settings");
  await page.getByRole("combobox", { name: "Fit", exact: true }).selectOption("width");
  await expect(page.locator(".reader-host")).toHaveAttribute("data-test-view-pending", "true");
  await page.getByRole("button", { name: "Close panel", exact: true }).click();
  await page.locator(".reader-host").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".reader-host")).not.toHaveAttribute("data-test-view-pending", "true");
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
  await expect(page.locator('.pdf-page[data-page="2"] canvas')).toBeVisible();
});


test("a resumed PDF opens and turns both ways while a distant page is stalled", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "Long book.pdf", mimeType: "application/pdf", buffer: numberedPdf(40) });
  await expect(page.locator(".book-cover-link")).toHaveCount(1);
  await page.evaluate(async () => {
    const { list, save } = await import(/* @vite-ignore */ "/src/db.ts");
    const { writeDeviceReading } = await import(/* @vite-ignore */ "/src/deviceReading.ts");
    const [book] = await list("book");
    await save("position", { id: book.id, bookId: book.id, device: "test", readAt: new Date().toISOString(),
      progress: .5, locator: { v: 1, type: "pdf", hash: book.hash, page: 20, y: 0 } });
    await writeDeviceReading(book.id, { pageTurnEffect: "none", pdfLayout: { columns: 1, fit: "page", navigation: "paginated" } });
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(message, ...args: any[]) {
      if (message?.action === "GetPage" && message.data?.pageIndex === 5) return;
      return (send as any).call(this, message, ...args);
    };
  });
  await page.locator(".book-cover-link").click();
  await expect(page.locator(".reader-shell")).toHaveAttribute("data-loading", "false");
  const sheet = page.locator(".pdf-page:not([hidden]) .textLayer");
  await expect(sheet).toHaveText("Page 20");
  await clickTool(page, "Next page");
  await expect(sheet).toHaveText("Page 21");
  await clickTool(page, "Previous page");
  await expect(sheet).toHaveText("Page 20");
});

test("releasing a full edge drag turns once even when the curl preview stalls", async ({ page }) => {
  await open(page, "pdf", () => page.evaluate(async () => {
    const { PdfReader } = await import(/* @vite-ignore */ "/src/reader/pdf.ts");
    PdfReader.prototype.prepareTurn = () => new Promise(() => {});
  }));
  await drag(page, .20);
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
  await expect(page.locator('.pdf-page[data-page="2"] canvas')).toBeVisible();
  await expect(page.locator(".reader-host")).not.toHaveAttribute("data-page-turning", /.+/);
  await clickTool(page, "Previous page");
  await expect(page.locator(".reader-progress")).toContainText("Page 1");
});

test("a held edge still curls when its page snapshot arrives late", async ({ page }) => {
  await open(page, "pdf", () => page.evaluate(async () => {
    const { PdfReader } = await import(/* @vite-ignore */ "/src/reader/pdf.ts");
    const proto = PdfReader.prototype as any, prepare = proto.prepareTurn;
    const gate = new Promise<void>(resolve => { (window as any).finishTurnPreview = resolve; });
    proto.prepareTurn = async function(...args: unknown[]) {
      const preview = await prepare.apply(this, args);
      await gate;
      return preview;
    };
  }));
  await drag(page, .20, false);
  await expect(page.locator(".reader-host")).toHaveAttribute("data-page-turning", "next");
  await page.waitForTimeout(2700); // Hold past the former shared snapshot deadline.
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.evaluate(() => (window as any).finishTurnPreview());
  await expect(page.locator(".reader-host")).toHaveAttribute("data-page-turn-state", "user_fold");
  await page.mouse.up();
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
});

test("mixed-size PDF turns rebuild previews for the current paper dimensions", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "Mixed pages.pdf", mimeType: "application/pdf", buffer: numberedPdf(3, [[400, 600], [600, 400], [400, 600]]) });
  await page.locator(".book-cover-link").click();
  await expect(page.locator(".reader-loading")).toHaveCount(0);
  await clickTool(page, "Reading settings");
  await page.getByRole("combobox", { name: "Navigation", exact: true }).selectOption("paginated");
  await page.getByRole("combobox", { name: "Fit", exact: true }).selectOption("page");
  await page.getByRole("button", { name: "Close panel", exact: true }).click();
  await clickTool(page, "Next page");
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
  const paper = (await page.locator('.pdf-page[data-page="2"]').boundingBox())!;
  await page.mouse.move(paper.x + paper.width - 8, paper.y + paper.height * .7);
  await page.mouse.down();
  await page.mouse.move(paper.x + paper.width * .8, paper.y + paper.height * .7, { steps: 10 });
  await expect(page.locator(".paper-turn-stage")).toBeVisible();
  const fold = (await page.locator(".paper-turn-stage").boundingBox())!;
  expect(fold.width).toBeCloseTo(paper.width, 0);
  expect(fold.height).toBeCloseTo(paper.height, 0);
  await page.mouse.up();
  await expect(page.locator(".paper-turn-stage")).toHaveCount(0);
  await expect(page.locator(".reader-progress")).toContainText("Page 2");
});
