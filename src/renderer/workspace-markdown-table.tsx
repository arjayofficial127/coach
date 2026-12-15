import {
  type CSSProperties,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "./icon";

type TableOverflow = "none" | "more" | "end";

export function WorkspaceMarkdownTable({
  children,
  minimumWidth,
}: {
  children: ReactNode;
  minimumWidth: number;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const viewportId = useId();
  const [overflow, setOverflow] = useState<TableOverflow>("none");

  useLayoutEffect(() => {
    const element = viewport.current;
    const table = element?.querySelector("table");
    if (!element || !table) return;

    const synchronizeScroll = () => {
      const distance = element.scrollWidth - element.clientWidth;
      setOverflow(
        !element.clientWidth || distance <= 1
          ? "none"
          : Math.abs(element.scrollLeft) >= distance - 1
            ? "end"
            : "more",
      );
    };
    const measure = () => {
      const firstCell = table.rows[0]?.cells[0];
      if (firstCell)
        element.style.setProperty("--ws-table-scroll-inset", `${firstCell.offsetWidth}px`);
      synchronizeScroll();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(table);
    element.addEventListener("scroll", synchronizeScroll, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", synchronizeScroll);
    };
  }, []);

  const scrollColumns = () => {
    const element = viewport.current;
    if (!element) return;
    const direction = getComputedStyle(element).direction === "rtl" ? -1 : 1;
    const pinned = element.querySelector("tr")?.cells[0]?.offsetWidth ?? 0;
    const distance = Math.max(48, element.clientWidth - pinned - 20);
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth";
    if (overflow === "end") element.scrollTo({ left: 0, behavior });
    else element.scrollBy({ left: distance * direction, behavior });
  };

  return (
    <div className="ws-markdown-table-block">
      {overflow !== "none" && (
        <div className="ws-table-actions">
          <button type="button" aria-controls={viewportId} onClick={scrollColumns}>
            {overflow === "end" && <Icon name="arrow-left" />}
            {overflow === "end" ? "First columns" : "More columns"}
            {overflow === "more" && <Icon name="arrow-right" />}
          </button>
        </div>
      )}
      <div
        id={viewportId}
        ref={viewport}
        className="ws-markdown-table ws-view-table"
        style={{ "--ws-table-min-width": `${minimumWidth}ch` } as CSSProperties}
        data-overflowing={overflow !== "none" ? "true" : undefined}
      >
        {children}
      </div>
    </div>
  );
}
