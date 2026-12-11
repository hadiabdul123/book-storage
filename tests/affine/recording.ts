import type { Page } from "@playwright/test";

export async function recordWebm(page:Page, width=96, height=64) {
  return page.evaluate(async ({width,height}) => {
    const canvas=document.createElement("canvas"); canvas.width=width; canvas.height=height;
    const stream=canvas.captureStream(12), recorder=new MediaRecorder(stream, {mimeType:"video/webm;codecs=vp8"});
    const blob = new Promise<Blob>(resolve=>{
      const chunks:Blob[]=[]; recorder.ondataavailable=e=>chunks.push(e.data);
      recorder.onstop=()=>resolve(new Blob(chunks,{type:"video/webm"}));
    });
    recorder.start();
    for(let i=0;i<12;i++){ const ctx=canvas.getContext("2d")!;ctx.fillStyle=i%2?"#315c86":"#124";ctx.fillRect(0,0,width,height);await new Promise(r=>setTimeout(r,90)); }
    recorder.stop(); const data=await (await blob).arrayBuffer();
    stream.getTracks().forEach(track=>track.stop());
    return Array.from(new Uint8Array(data));
  },{width,height});
}
