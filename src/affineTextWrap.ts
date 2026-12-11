/** Place native BlockSuite text runs around rectangular media. Every rendered
 * span still contributes its original characters to the editor's range map. */
type TextRun = HTMLElement & {
  str:string;
  render(): {values:unknown[]};
  requestUpdate():void;
  performUpdate():void;
};
type Interval = {left:number; right:number};
const originalRender = new WeakMap<TextRun, TextRun["render"]>();
const styledLines = new Set<HTMLElement>();
const wordSegmenter = new Intl.Segmenter(undefined,{granularity:"word"});
const graphemeSegmenter = new Intl.Segmenter(undefined,{granularity:"grapheme"});

function splitRun(run:TextRun) {
  if (originalRender.has(run)) return;
  const render = run.render;
  originalRender.set(run,render);
  // Preserve AFFiNE's Lit template and data-v-text contract for each slice.
  Object.defineProperty(run,"render",{configurable:true,value:function(this:TextRun) {
    const template = render.call(this);
    const parts = Array.from(wordSegmenter.segment(this.str),part=>part.segment);
    if(!parts.length) parts.push("");
    return parts.map(word=>({...template, values:[...template.values.slice(0,-1),word]}));
  }});
  run.requestUpdate();
  run.performUpdate();
}

function restore(line:HTMLElement) {
  for (const run of line.querySelectorAll<TextRun>("v-text")) {
    if (!originalRender.has(run)) continue;
    run.removeAttribute("data-lm-graphemes");
    Reflect.deleteProperty(run,"render");
    originalRender.delete(run);
    run.requestUpdate();
    run.performUpdate();
  }
  line.classList.remove("lm-text-line");
  line.style.removeProperty("--lm-line-height");
  for(const atom of line.querySelectorAll<HTMLElement>("[data-lm-atom]")) {
    atom.removeAttribute("data-lm-atom");
    atom.style.removeProperty("--lm-x");
    atom.style.removeProperty("--lm-y");
  }
  styledLines.delete(line);
}

export function clearWrapping(root:HTMLElement) {
  for(const line of styledLines) if(!line.isConnected || root.contains(line)) restore(line);
}

function segments(line:DOMRect, top:number, height:number, obstacles:DOMRect[]) {
  let free:Interval[]=[{left:0,right:line.width}];
  for(const rect of obstacles) {
    if(rect.bottom+8 <= top || rect.top-8 >= top+height) continue;
    const left=rect.left-line.left-8,right=rect.right-line.left+8;
    free=free.flatMap(s=>right<=s.left || left>=s.right ? [s] : [
      {left:s.left,right:Math.min(s.right,left)}, {left:Math.max(s.left,right),right:s.right}
    ].filter(i=>i.right>i.left));
  }
  return free;
}

export function wrapParagraphs(container:HTMLElement, obstacles:DOMRect[]) {
  for(const line of styledLines) if(!line.isConnected) styledLines.delete(line);
  for(const line of container.querySelectorAll<HTMLElement>("affine-paragraph v-line, affine-list v-line")) {
    const bounds=line.getBoundingClientRect();
    const overlaps=obstacles.some(r=>r.top-8<bounds.bottom && r.bottom+8>bounds.top && r.left<bounds.right && r.right>bounds.left);
    if(!overlaps || bounds.width<1) {
      if(styledLines.has(line)) restore(line);
      continue;
    }
    for(const run of line.querySelectorAll<TextRun>("v-text")) {
      if(!run.closest('[data-v-embed=true]')) splitRun(run);
    }
    let nodes=Array.from(line.querySelectorAll<HTMLElement>('[data-v-embed=true], [data-v-text=true]'))
      .filter(node=>!node.parentElement?.closest('[data-v-embed=true]'));
    for(const node of nodes) if(node.dataset.vEmbed) node.dataset.lmAtom="";
    line.classList.add("lm-text-line");
    styledLines.add(line);
    // Break an overlong token at grapheme boundaries. The native renderer still
    // supplies the text spans, so DOM ranges stay mapped to the same offsets.
    for(const node of nodes) {
      if(!node.hasAttribute("data-v-text") || node.getBoundingClientRect().width<=bounds.width) continue;
      const run=node.closest<TextRun>("v-text");
      if(!run || run.hasAttribute("data-lm-graphemes")) continue;
      const render=originalRender.get(run)!;
      Object.defineProperty(run,"render",{configurable:true,value:function(this:TextRun){
        const template=render.call(this);
        return Array.from(graphemeSegmenter.segment(this.str),part=>({
          ...template, values:[...template.values.slice(0,-1),part.segment]
        }));
      }});
      run.setAttribute("data-lm-graphemes","");
      run.requestUpdate();run.performUpdate();
    }
    nodes=Array.from(line.querySelectorAll<HTMLElement>('[data-lm-atom], [data-v-text=true]'))
      .filter(node=>!node.parentElement?.closest('[data-v-embed=true]'));
    const sizes=nodes.map(node=>node.getBoundingClientRect());
    const height=Math.max(parseFloat(getComputedStyle(line).lineHeight)||20,...sizes.map(b=>b.height));
    let y=0, intervals=segments(bounds,bounds.top,height,obstacles), index=0;
    let x=intervals[0]?.left || 0;
    function advance() {
      if(++index>=intervals.length) {
        y+=height; index=0;
        intervals=segments(bounds,bounds.top+y,height,obstacles);
      }
      x=intervals[index]?.left || 0;
    }
    nodes.forEach((node,i)=>{
      const width=sizes[i].width;
      // A long unbroken URL can use the whole line below the obstacle.
      while(!intervals[index] || x+Math.min(bounds.width,width)>intervals[index].right+.5) advance();
      node.style.setProperty("--lm-x",x+"px");
      node.style.setProperty("--lm-y",y+"px");
      x+=width;
    });
    line.style.setProperty("--lm-line-height",(y+height)+"px");
  }
}
