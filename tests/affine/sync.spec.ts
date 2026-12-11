import { expect, test, type BrowserContext } from "@playwright/test";

test("offline native document edits reach a second signed-in browser", async ({ browser, baseURL }) => {
  const user = { id: "10000000-0000-4000-8000-000000000001", email: "reader@example.invalid", aud: "authenticated", role: "authenticated" };
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = [JSON.stringify({alg:"HS256",typ:"JWT"}), JSON.stringify({sub:user.id,exp}), "test"].map(v => Buffer.from(v).toString("base64url")).join(".");
  const session = { user, expires_at:exp, expires_in:3600, token_type:"bearer", access_token:token, refresh_token:"trial-test" };
  const objects = new Map<string, Buffer>();
  async function device(context: BrowserContext) {
    await context.addInitScript(session => localStorage.setItem("sb-cloud-auth-token", JSON.stringify(session)), session);
    await context.route("https://cloud.supabase.co/**", async route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      if (path === "/auth/v1/user") return route.fulfill({json:user});
      if (path.endsWith("/is_library_owner")) return route.fulfill({json:true});
      if (path.endsWith("/pull_changes")) return route.fulfill({json:[]});
      if (path.endsWith("/object/list/affine-trial")) {
        const {prefix,offset,limit} = req.postDataJSON();
        return route.fulfill({ json: [...objects.keys()].filter(k => k.startsWith(prefix + "/")).sort().slice(offset, offset + limit).map(k => ({name:k.slice(prefix.length+1)})) });
      }
      const key = path.split("/affine-trial/")[1];
      if (key && req.method() === "POST") {
        // storage-js sends browser Blobs as multipart/form-data.
        const body = new Response(Uint8Array.from(req.postDataBuffer()!), {headers:{"content-type":req.headers()["content-type"]}});
        const file = (await body.formData()).get("") as Blob;
        objects.set(key, Buffer.from(await file.arrayBuffer()));
        return route.fulfill({json:{Key:key}});
      }
      if (key && objects.has(key)) return route.fulfill({contentType:"application/octet-stream",body:objects.get(key)!});
      return route.fulfill({status:404,json:{message:"Missing test object"}});
    });
    const p = await context.newPage(); await p.goto(baseURL + "/#/notebooks");
    const frame = p.frameLocator('iframe[title="AFFiNE notebook workspace"]');
    await frame.getByTestId("switch-edgeless-mode-button").click();
    await expect(frame.locator("affine-edgeless-root")).toBeVisible();
    return { p, frame };
  }
  const first = await browser.newContext(), second = await browser.newContext();
  try {
    const {p,frame} = await device(first);
    await frame.locator("affine-paragraph").first().dblclick({force:true,position:{x:20,y:8}});
    await first.setOffline(true);
    await p.keyboard.type("Offline field journal");
    await expect(frame.locator("affine-paragraph")).toContainText("Offline field journal");
    await frame.getByTestId("switch-page-mode-button").click();
    const doc=frame.locator("affine-page-root");
    const png=await p.evaluate(()=>{
      const canvas=document.createElement("canvas");canvas.width=120;canvas.height=80;
      return canvas.toDataURL().split(",")[1];
    });
    await p.getByLabel("Insert image or video").setInputFiles({name:"map.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
    await doc.locator("img.drag-target").click();
    await frame.getByRole("button",{name:"Media layout options"}).click();
    await frame.getByRole("menuitemradio",{name:"Move freely with square text wrapping"}).click();
    const floating=doc.locator("affine-image[data-floating]");
    await expect(floating).toBeVisible();
    const layout=await floating.evaluate((el:any)=>el.model.yBlock.get("leafmark:document-media"));
    await first.setOffline(false);
    await expect.poll(() => [...objects.keys()].some(k => k.includes("/b.")), {timeout:45000}).toBeTruthy();
    const other = await device(second);
    await expect(other.frame.locator("affine-paragraph").filter({hasText:"Offline field journal"}).first()).toBeVisible({timeout:45000});
    await other.frame.getByTestId("switch-page-mode-button").click();
    const recovered=other.frame.locator("affine-page-root affine-image[data-floating]");
    await expect(recovered).toBeVisible({timeout:45000});
    expect(await recovered.evaluate((el:any)=>el.model.yBlock.get("leafmark:document-media"))).toBe(layout);
    await expect.poll(()=>recovered.locator("img").evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBe(120);
  } finally { await first.close(); await second.close(); }
});
