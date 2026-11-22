import { bindBookImagePicker } from "./bookImagePicker";
import { bindTouchSelection, type TouchSelection } from "./touchSelection";
import { bindNativeSelection } from "./nativeSelection";
import {
  findQuote,
  offsetsForRange,
  subtractRange,
  rangeForOffsets,
  textNodes,
} from "../anchors";
import { sanitize } from "../import";
import { rectsForRange } from "./geometry";
import {
  colors,
  type Annotation,
  type Book,
  type Locator,
  type Preferences,
} from "../model";
import type { ReaderAdapter, ReaderEvents, SearchHit, Section } from "./types";
import { documentNarration } from "./narrationText";
import { surroundingText } from "../sourceIndex";
import { pagePalettes } from "../readingAppearance";

export class DocxReader implements ReaderAdapter {
  async context(selection: import("./types").Selection) {
    return surroundingText(textNodes(this.article).map(n => n.data).join(""), selection.text);
  }
  private touch?: TouchSelection;
  private unbindImages?: () => void;
  private unbindNativeSelection?: () => void;
  private article = document.createElement("article");
  private marks: Annotation[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private observer?: ResizeObserver;
  constructor(
    private host: HTMLElement,
    private book: Book,
    private events: ReaderEvents,
  ) {}
  async open(_source: Blob, derived?: Blob) {
    if (!derived)
      throw new Error(
        "The converted document is missing. Download this book again.",
      );
    this.host.classList.add("docx-reader");
    this.article.className = "docx-content";
    this.article.innerHTML = sanitize(await derived.text());
    this.article.querySelectorAll("[src]").forEach((el) => {
      const src = el.getAttribute("src") || "";
      if (!src.startsWith("data:")) el.removeAttribute("src");
    });
    this.article.querySelectorAll("a").forEach((a) => {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    });
    this.host.append(this.article);
    this.unbindImages = bindBookImagePicker(this.article,this.host,range => {
      const {start,end} = offsetsForRange(this.article,range);
      return {v:1,type:"docx",hash:this.book.hash,start,end};
    },this.events);
    this.touch = bindTouchSelection(this.article, { selected: range => this.readSelection(range, true), cleared: () => this.events.onSelection(null), adjusting: this.events.onSelectionInteraction, scrollHost: this.host });
    this.unbindNativeSelection = bindNativeSelection(this.article, {
      selected: range => range ? this.readSelection(range) : this.events.onSelection(null),
      dragging: this.events.onMouseSelection,
    });
    this.host.addEventListener("scroll", this.scroll, { passive: true });
    this.host.addEventListener("click", this.click);
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(this.article);
    this.scroll();
  }
  private readSelection(range: Range, touch = false) {
    if (
      !this.article.contains(range.startContainer) ||
      !this.article.contains(range.endContainer)
    )
      return;
    try {
      const { start, end, quote } = offsetsForRange(this.article, range);
      this.events.onSelection({
        text: range.toString(),
        locator: {
          v: 1,
          type: "docx",
          hash: this.book.hash,
          start,
          end,
          quote,
        },
      }, touch ? "touch" : "native");
    } catch {}
  }
  private scroll = () => {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const nodes = textNodes(this.article);
      let offset = 0,
        start = 0;
      const top = this.host.getBoundingClientRect().top;
      for (const node of nodes) {
        const range = document.createRange();
        range.selectNodeContents(node);
        if (range.getBoundingClientRect().bottom > top + 8) {
          let low = 0,
            high = node.length;
          while (low < high) {
            const middle = Math.floor((low + high) / 2);
            range.setStart(node, middle);
            range.setEnd(node, Math.min(node.length, middle + 1));
            if (range.getBoundingClientRect().bottom <= top + 8)
              low = middle + 1;
            else high = middle;
          }
          start = offset + low;
          break;
        }
        offset += node.length;
      }
      this.events.onLocation(
        { v: 1, type: "docx", hash: this.book.hash, start, end: start },
        this.host.scrollTop /
          Math.max(1, this.host.scrollHeight - this.host.clientHeight),
      );
    }, 200);
  };
  async goTo(locator: Locator | string) {
    if (typeof locator === "string") {
      const heading = this.article.querySelector<HTMLElement>(
        `[data-heading="${Number(locator)}"]`,
      );
      heading?.scrollIntoView({ block: "start" });
      return;
    }
    if (locator.type !== "docx" || locator.hash !== this.book.hash)
      throw new Error("This passage belongs to a different document.");
    let { start, end } = locator;
    let range = rangeForOffsets(this.article, start, end);
    if (locator.quote && range?.toString() !== locator.quote.exact) {
      const found = findQuote(this.article.textContent || "", locator.quote);
      if (!found)
        throw new Error("The saved passage cannot be located unambiguously.");
      start = found.start;
      end = found.end;
      range = rangeForOffsets(this.article, start, end);
    }
    if (!range) throw new Error("The saved passage is unavailable.");
    const rect = range.getBoundingClientRect();
    this.host.scrollTop +=
      rect.top - this.host.getBoundingClientRect().top - 40;
  }
  async next() {
    this.host.scrollBy({
      top: this.host.clientHeight * 0.85,
      behavior: "smooth",
    });
  }
  async previous() {
    this.host.scrollBy({
      top: -this.host.clientHeight * 0.85,
      behavior: "smooth",
    });
  }
  async search(query: string): Promise<SearchHit[]> {
    const text = this.article.textContent || "",
      hits: SearchHit[] = [];
    if (!query.trim()) return hits;
    let at = text.toLowerCase().indexOf(query.toLowerCase());
    while (at >= 0) {
      hits.push({
        label: text.slice(Math.max(0, at - 40), at + query.length + 80),
        locator: {
          v: 1,
          type: "docx",
          hash: this.book.hash,
          start: at,
          end: at + query.length,
        },
      });
      at = text.toLowerCase().indexOf(query.toLowerCase(), at + query.length);
    }
    return hits;
  }
  async sections(): Promise<Section[]> {
    const offsets = new Map<Element, number>();
    let offset = 0;
    for (const node of textNodes(this.article)) {
      const heading = node.parentElement?.closest("h1,h2,h3");
      if (heading && !offsets.has(heading)) offsets.set(heading, offset);
      offset += node.length;
    }
    return Array.from(this.article.querySelectorAll("h1,h2,h3")).map((h, i) => {
      (h as HTMLElement).dataset.heading = String(i);
      const start = offsets.get(h);
      return { id: String(i), label: h.textContent || "", start: start === undefined ? undefined
        : { v: 1, type: "docx", hash: this.book.hash, start, end: start } };
    });
  }
  async *narration(start: Locator | undefined, signal: AbortSignal) {
    const offset = start?.type === "docx" && start.hash === this.book.hash ? start.start : 0;
    for (const line of documentNarration(this.article, offset)) {
      signal.throwIfAborted();
      yield { text: line.text, locator: { v: 1, type: "docx", hash: this.book.hash, start: line.start, end: line.end } as Locator };
    }
  }
  configure(p: Preferences) {
    Object.assign(this.article.style, {
      fontFamily: p.font,
      fontSize: `${p.fontSize}px`,
      lineHeight: String(p.lineHeight),
      maxWidth: `${p.width}px`,
      backgroundColor: pagePalettes[p.theme].background,
      color: pagePalettes[p.theme].text,
    });
    this.host.dataset.theme = p.theme;
    this.draw();
  }
  annotate(marks: Annotation[]) {
    this.marks = marks;
    this.draw();
  }
  private draw() {
    this.host.querySelector(".docx-highlights")?.remove();
    const layer = document.createElement("div");
    layer.className = "docx-highlights";
    layer.dataset.leafmarkOverlay = "true";
    const hostRect = this.host.getBoundingClientRect();
    for (const mark of this.marks) {
      if (mark.locator.type !== "docx") continue;
      const range = rangeForOffsets(
        this.article,
        mark.locator.start,
        mark.locator.end,
      );
      if (!range) continue;
      for (const rect of Array.from(range.getClientRects())) {
        const span = document.createElement("span");
        span.dataset.annotation = mark.id;
        Object.assign(span.style, {
          left: `${rect.left - hostRect.left + this.host.scrollLeft}px`,
          top: `${rect.top - hostRect.top + this.host.scrollTop}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          background: colors[mark.color],
        });
        layer.append(span);
      }
    }
    this.host.append(layer);
  }
  private click = (e: MouseEvent) => {
    if (!document.getSelection()?.isCollapsed) return;
    const hit = Array.from(
      this.host.querySelectorAll<HTMLElement>("[data-annotation]"),
    ).find((el) => {
      const r = el.getBoundingClientRect();
      return (
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top &&
        e.clientY <= r.bottom
      );
    });
    if (hit) this.events.onAnnotation(hit.dataset.annotation!);
  };
  bounds(locator: Locator) {
    if (locator.type !== "docx" || locator.hash !== this.book.hash) return [];
    const range = rangeForOffsets(this.article, locator.start, locator.end);
    return range ? rectsForRange(range) : [];
  }
  subtractHighlight(original: Locator, cut: Locator) {
    if (original.type !== "docx" || cut.type !== "docx") throw new Error("Select text in this document.");
    const whole = rangeForOffsets(this.article, original.start, original.end);
    const selection = rangeForOffsets(this.article, cut.start, cut.end);
    if (!whole || !selection) throw new Error("Select the passage again.");
    return subtractRange(whole, selection).map(range => ({
      text: range.toString(), locator: { ...original, ...offsetsForRange(this.article, range) },
    }));
  }
  intersects(a: Locator, b: Locator) {
    return (
      a.type === "docx" &&
      b.type === "docx" &&
      a.hash === b.hash &&
      a.start < b.end &&
      b.start < a.end
    );
  }
  hasSelection() { return !!this.touch?.hasSelection() || !!document.getSelection()?.toString().trim(); }
  clearSelection() {
    this.touch?.clear();
    const selection = document.getSelection();
    if (selection && this.article.contains(selection.anchorNode)) selection.removeAllRanges();
  }
  destroy() {
    this.touch?.destroy();
    clearTimeout(this.timer);
    this.observer?.disconnect();
    this.unbindImages?.();
    this.unbindNativeSelection?.();
    this.host.removeEventListener("scroll", this.scroll);
    this.host.removeEventListener("click", this.click);
    this.host.replaceChildren();
    this.host.classList.remove("docx-reader");
  }
}
