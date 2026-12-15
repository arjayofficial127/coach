import type { BrowserBounds } from "../../shared/contracts";

export interface ContentSize {
  width: number;
  height: number;
}

export function constrainBrowserBounds(
  requested: BrowserBounds,
  content: ContentSize,
): BrowserBounds {
  const values = [requested.x, requested.y, requested.width, requested.height];
  if (!values.every(Number.isFinite)) {
    throw new Error("Browser bounds must be finite numbers.");
  }

  const contentWidth = Math.max(1, Math.floor(content.width));
  const contentHeight = Math.max(1, Math.floor(content.height));
  const x = Math.min(Math.max(0, Math.floor(requested.x)), contentWidth - 1);
  const y = Math.min(Math.max(0, Math.floor(requested.y)), contentHeight - 1);
  const maxWidth = Math.max(1, contentWidth - x);
  const maxHeight = Math.max(1, contentHeight - y);

  return {
    x,
    y,
    width: Math.max(1, Math.min(Math.floor(requested.width), maxWidth)),
    height: Math.max(1, Math.min(Math.floor(requested.height), maxHeight)),
  };
}

/**
 * The shell measures the website slot in CSS pixels; native views are placed in window pixels.
 * With the shell zoomed (Ctrl+=), the two differ by the shell's zoom factor. Edges are scaled,
 * not sizes, so neighbouring rectangles still meet exactly.
 */
export function scaleBrowserBounds(requested: BrowserBounds, zoomFactor: number): BrowserBounds {
  const factor = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
  if (factor === 1) return requested;
  const left = Math.round(requested.x * factor);
  const top = Math.round(requested.y * factor);
  return {
    x: left,
    y: top,
    width: Math.round((requested.x + requested.width) * factor) - left,
    height: Math.round((requested.y + requested.height) * factor) - top,
  };
}
