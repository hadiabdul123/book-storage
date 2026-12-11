import {expect,test} from "@playwright/test";

test("the default notebook reopens the same canvas offline", async ({page,context,baseURL}) => {
  await page.goto(baseURL!);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const notebook = new URL("#/notebooks",baseURL!).href;
  await page.goto(notebook);
  const frame = page.frameLocator('iframe[title="AFFiNE notebook workspace"]');
  const paragraph = frame.locator("affine-page-root affine-paragraph").first();
  await paragraph.click();
  await page.keyboard.type("Offline notebook entry");
  await frame.getByTestId("switch-edgeless-mode-button").click();
  const canvas = frame.locator("affine-edgeless-root");
  await expect(canvas).toContainText("Offline notebook entry");
  await page.getByRole("link",{name:"Back to Library"}).click();
  await context.setOffline(true);
  await page.goto(notebook);
  await page.reload();
  await expect(canvas).toContainText("Offline notebook entry",{timeout:45000});
});
