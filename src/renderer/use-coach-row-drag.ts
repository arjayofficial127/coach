import { type MouseEvent, type PointerEvent, useEffect, useRef, useState } from "react";

type Placement = "before" | "after";
type Drop = { key: string; placement: Placement };
type Move = (keys: string[], source: string, target: string, placement: Placement) => void;

const HOLD_MOUSE_MS = 260;
const HOLD_TOUCH_MS = 360;
const MOVE_THRESHOLD = 6;
const SCROLL_EDGE = 34;
const controls = "input, label, a, select, textarea, .coach-day-rank";

function hasRowSelection(row: HTMLElement) {
  const selection = window.getSelection();
  return Boolean(
    selection &&
      !selection.isCollapsed &&
      (row.contains(selection.anchorNode) || row.contains(selection.focusNode)),
  );
}

export function useCoachRowDrag(move: Move) {
  const cleanup = useRef<(() => void) | null>(null);
  const suppressClick = useRef(0);
  const [source, setSource] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  const start = (event: PointerEvent<HTMLLIElement>, key: string, keys: string[]) => {
    if (
      cleanup.current ||
      keys.length < 2 ||
      event.button !== 0 ||
      !event.isPrimary ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      !(event.target instanceof Element) ||
      event.target.closest(controls)
    )
      return;
    const row = event.currentTarget;
    if (hasRowSelection(row)) return;
    const rail = row.closest(".coach-today-rail");
    const scroller = row.closest(".with-scrolling-today") ?? rail;
    const { pointerId, clientX: startX, clientY: startY } = event;
    const listeners = new AbortController();
    const { signal } = listeners;
    let x = startX;
    let y = startY;
    let armed = false;
    let moving = false;
    let frame = 0;
    let target: Drop | null = null;

    const stop = () => {
      listeners.abort();
      window.clearTimeout(hold);
      window.cancelAnimationFrame(frame);
      if (row.hasPointerCapture(pointerId)) row.releasePointerCapture(pointerId);
      cleanup.current = null;
      if (armed) suppressClick.current = performance.now() + 400;
      if (moving) {
        setSource(null);
        setDrop(null);
      }
    };
    const hold = window.setTimeout(
      () => {
        if (hasRowSelection(row)) stop();
        else armed = true;
      },
      event.pointerType === "touch" ? HOLD_TOUCH_MS : HOLD_MOUSE_MS,
    );
    cleanup.current = stop;

    const updateTarget = () => {
      const candidate = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-reorder-key]");
      const candidateKey = candidate?.dataset.reorderKey;
      let next: Drop | null = null;
      if (
        candidate &&
        candidateKey &&
        candidateKey !== key &&
        keys.includes(candidateKey) &&
        rail?.contains(candidate)
      ) {
        const bounds = candidate.getBoundingClientRect();
        next = {
          key: candidateKey,
          placement: y < bounds.top + bounds.height / 2 ? "before" : "after",
        };
      }
      if (next?.key !== target?.key || next?.placement !== target?.placement) {
        target = next;
        setDrop(next);
      }
    };
    const scroll = () => {
      if (scroller) {
        const bounds = scroller.getBoundingClientRect();
        if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
          const fromTop = y - bounds.top;
          const fromBottom = bounds.bottom - y;
          if (fromTop < SCROLL_EDGE) scroller.scrollTop -= Math.ceil((SCROLL_EDGE - fromTop) / 3);
          else if (fromBottom < SCROLL_EDGE)
            scroller.scrollTop += Math.ceil((SCROLL_EDGE - fromBottom) / 3);
        }
      }
      updateTarget();
      frame = window.requestAnimationFrame(scroll);
    };
    window.addEventListener(
      "pointermove",
      (motion) => {
        if (motion.pointerId !== pointerId) return;
        x = motion.clientX;
        y = motion.clientY;
        if (Math.hypot(x - startX, y - startY) < MOVE_THRESHOLD && !moving) return;
        if (!armed || (!moving && hasRowSelection(row))) {
          stop();
          return;
        }
        motion.preventDefault();
        if (!moving) {
          moving = true;
          row.setPointerCapture(pointerId);
          setSource(key);
          frame = window.requestAnimationFrame(scroll);
        }
        updateTarget();
      },
      { signal, capture: true, passive: false },
    );
    window.addEventListener(
      "pointerup",
      (release) => {
        if (release.pointerId !== pointerId) return;
        if (moving) {
          x = release.clientX;
          y = release.clientY;
          updateTarget();
          if (target) move(keys, key, target.key, target.placement);
        }
        stop();
      },
      { signal, capture: true },
    );
    window.addEventListener(
      "pointercancel",
      (cancel) => {
        if (cancel.pointerId === pointerId) stop();
      },
      { signal },
    );
    window.addEventListener("blur", stop, { signal });
    window.addEventListener(
      "keydown",
      (keyEvent) => {
        if (keyEvent.key === "Escape") stop();
      },
      { signal },
    );
    window.addEventListener(
      "touchmove",
      (motion) => {
        if (armed && motion.cancelable) motion.preventDefault();
      },
      { signal, passive: false, capture: true },
    );
    window.addEventListener(
      "contextmenu",
      (menu) => {
        if (armed && menu.target instanceof Node && row.contains(menu.target))
          menu.preventDefault();
      },
      { signal, capture: true },
    );
  };

  return (key: string, keys: string[]) => ({
    "data-reorder-key": key,
    "data-reordering": source === key ? true : undefined,
    "data-drop": drop?.key === key ? drop.placement : undefined,
    onPointerDown: (event: PointerEvent<HTMLLIElement>) => {
      suppressClick.current = 0;
      start(event, key, keys);
    },
    onClickCapture: (event: MouseEvent<HTMLLIElement>) => {
      if (
        !event.detail ||
        !(event.target instanceof Element) ||
        !event.target.closest(".coach-day-item")
      )
        return;
      if (performance.now() < suppressClick.current || hasRowSelection(event.currentTarget)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  });
}
