import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Exercise the editor's actual event handlers without a browser drag-and-drop implementation.
const hooks = vi.hoisted(() => ({ refs: [] as { current: unknown }[] }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useEffect: () => undefined,
  useState: (value: unknown) => [value, () => undefined],
  useRef: (current: unknown) => {
    const ref = { current };
    hooks.refs.push(ref);
    return ref;
  },
}));

import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";

afterEach(() => {
  hooks.refs.length = 0;
  vi.unstubAllGlobals();
});

describe("move handle pointer interaction", () => {
  function setup() {
    class Row {
      constructor(public index: number) {}
      get dataset() {
        return { blockStart: String(this.index), blockEnd: String(this.index) };
      }
      hasAttribute() {
        return true;
      }
      getBoundingClientRect() {
        return { top: this.index * 40, bottom: (this.index + 1) * 40, height: 40 };
      }
    }
    vi.stubGlobal("HTMLElement", Row);
    const onChange = vi.fn();
    const content = "- [ ] First\r\n- [-] ⭐ Second\r\n- [x] Third";
    const tree = WorkspaceMarkdownEditor({ content, onChange });
    const editor = tree.props as { ref: { current: unknown }; children: ReactElement[] };
    editor.ref.current = { children: [new Row(0), new Row(1), new Row(2)] };
    const row = editor.children[0] as ReactElement<{ children: ReactElement[] }>;
    const handle = row.props.children[0] as ReactElement<Record<string, (event: unknown) => void>>;
    const currentTarget = {
      focus: vi.fn(),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    const event = (y: number) => ({
      button: 0,
      pointerId: 7,
      clientX: -25,
      clientY: y,
      currentTarget,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    return { onChange, handle: handle.props, event, currentTarget };
  }

  it("moves from the gutter to the last row without native drag events", () => {
    const { handle, event, onChange, currentTarget } = setup();
    handle.onPointerDown?.(event(10));
    expect(currentTarget.setPointerCapture).toHaveBeenCalledWith(7);
    handle.onPointerMove?.(event(115));
    handle.onPointerUp?.(event(115));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      "- [-] ⭐ Second\r\n- [x] Third\r\n- [ ] First",
    );
  });

  it("does not reorder on a click or after cancellation", () => {
    const { handle, event, onChange } = setup();
    handle.onPointerDown?.(event(10));
    handle.onPointerUp?.(event(10));
    expect(onChange).not.toHaveBeenCalled();
    handle.onPointerDown?.(event(10));
    handle.onPointerMove?.(event(115));
    handle.onPointerCancel?.(event(115));
    handle.onPointerUp?.(event(115));
    expect(onChange).not.toHaveBeenCalled();
  });
});
