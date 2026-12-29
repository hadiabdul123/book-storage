import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";
import { GripVertical } from "lucide-react";
import type { Move } from "./reordering";
import "./reorder.css";

export function ReorderGrip({ title }: { title: string }) {
  return <span className="reorder-grip" title={`Hold and drag ${title}`} aria-hidden="true"><GripVertical size={17} /></span>;
}

export function useReorderDrag(
  enabled: boolean,
  drop: (id: string, target: Move) => void,
  grid = false,
  options?: { dragAnywhere?: boolean },
) {
  const cleanup = useRef<() => void>(undefined);
  const suppress = useRef(false);
  const dragAnywhere = options?.dragAnywhere ?? false;
  useEffect(() => () => cleanup.current?.(), [enabled]);

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (!enabled || event.button !== 0 || !event.isPrimary || cleanup.current) return;
    const root = event.currentTarget, target = event.target as Element;
    const item = target.closest<HTMLElement>("[data-reorder-id]");
    const grip = !!target.closest(".reorder-grip");
    if (!item || !root.contains(item) || (!grip && event.pointerType !== "mouse") ||
        target.closest(".workspace-more, .workspace-menu, .icon-button, input, select")) return;
    if (grip) event.preventDefault();
    const pointer = event.pointerId, start = { x: event.clientX, y: event.clientY };
    const listeners = new AbortController(), { signal } = listeners;
    let point = start, active = false, frame = 0;
    let over: HTMLElement | undefined, after = false, inside = false;
    let ghost: HTMLDivElement | undefined;
    let ghostOffset = { x: 14, y: 12 };
    let scroller: HTMLElement | null = root;
    while (scroller && (scroller.scrollHeight <= scroller.clientHeight || !/auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    function updateGhost() {
      if (!ghost) return;
      ghost.style.transform = `translate3d(${point.x + ghostOffset.x}px, ${point.y + ghostOffset.y}px, 0)`;
    }
    function update() {
      const hit = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-reorder-id]");
      if (hit !== over) over?.removeAttribute("data-drop-side");
      over = hit && hit !== item && root.contains(hit) ? hit : undefined;
      if (!over) return;
      const box = over.getBoundingClientRect();
      const ratio = grid ? (point.x - box.left) / box.width : (point.y - box.top) / box.height;
      inside = over.dataset.reorderType === "folder" && ratio > 0.22 && ratio < 0.78;
      after = ratio > 0.5;
      over.dataset.dropSide = inside ? "inside" : after ? "after" : "before";
    }
    function scroll() {
      const bounds = scroller?.getBoundingClientRect();
      const top = Math.max(0, bounds?.top ?? 0), bottom = Math.min(innerHeight, bounds?.bottom ?? innerHeight);
      const edge = 36;
      const delta = point.y < top + edge && point.y >= top - 16 ? -8 : point.y > bottom - edge && point.y <= bottom + 16 ? 8 : 0;
      if (delta) { if (scroller) scroller.scrollTop += delta; else window.scrollBy(0, delta); update(); }
      frame = requestAnimationFrame(scroll);
    }
    function begin() {
      active = true;
      item!.dataset.dragging = "true";
      root.dataset.reordering = "true";
      if (dragAnywhere) {
        const label = (item!.querySelector("button")?.textContent || item!.textContent || "Item").trim().slice(0, 60);
        ghost = document.createElement("div");
        ghost.className = "reorder-ghost";
        ghost.dataset.kind = item!.dataset.reorderType || "item";
        ghost.textContent = label || "Item";
        ghostOffset = { x: 14, y: -14 };
        document.body.append(ghost);
        updateGhost();
      }
      if (root.isConnected) root.setPointerCapture(pointer);
      frame = requestAnimationFrame(scroll);
    }
    const timer = dragAnywhere && !grip && event.pointerType === "mouse"
      ? undefined
      : setTimeout(begin, grip ? 160 : 280);
    function end() {
      if (timer !== undefined) clearTimeout(timer);
      cancelAnimationFrame(frame);
      listeners.abort();
      ghost?.remove();
      ghost = undefined;
      item!.removeAttribute("data-dragging");
      root.removeAttribute("data-reordering");
      over?.removeAttribute("data-drop-side");
      if (root.hasPointerCapture(pointer)) root.releasePointerCapture(pointer);
      cleanup.current = undefined;
    }
    cleanup.current = end;
    window.addEventListener("pointermove", next => {
      if (next.pointerId !== pointer) return;
      point = { x: next.clientX, y: next.clientY };
      if (!active && Math.hypot(point.x - start.x, point.y - start.y) > (dragAnywhere ? 5 : 8)) {
        if (timer !== undefined) clearTimeout(timer);
        if (grip || (dragAnywhere && next.pointerType === "mouse")) begin(); else { end(); return; }
      }
      if (active) { next.preventDefault(); updateGhost(); update(); }
    }, { signal, passive: false });
    window.addEventListener("pointerup", next => {
      if (next.pointerId !== pointer) return;
      if (active) {
        suppress.current = true;
        setTimeout(() => { suppress.current = false; }, 0);
        point = { x: next.clientX, y: next.clientY };
        update();
        const id = item.dataset.reorderId, at = over?.dataset.reorderId;
        if (id && at) drop(id, { id: at, after, inside });
      }
      end();
    }, { signal });
    window.addEventListener("pointercancel", next => { if (next.pointerId === pointer) end(); }, { signal });
    window.addEventListener("blur", end, { signal });
    window.addEventListener("keydown", next => { if (next.key === "Escape") { end(); } }, { signal });
  }
  function onClickCapture(event: MouseEvent<HTMLElement>) {
    if (suppress.current) {
      suppress.current = false;
      if (event.detail) { event.preventDefault(); event.stopPropagation(); }
    }
  }
  return {
    onPointerDown, onClickCapture,
    onDragStart: (event: React.DragEvent<HTMLElement>) => {
      if (enabled && (event.target as Element).closest("[data-reorder-id]")) event.preventDefault();
    },
  };
}
