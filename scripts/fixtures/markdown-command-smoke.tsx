import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { WorkspaceCommandEditor } from "../../src/renderer/workspace-command-editor";
import "../../src/renderer/styles.css";
import "../../src/renderer/workspace-studio.css";
import "../../src/renderer/workspace-vision.css";
import "../../src/renderer/workspace-calm.css";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing fixture root");
const root = createRoot(rootElement);
let currentContent = "";
let revision = 0;
let currentMode: "code" | "view" = "code";

function Fixture({ source, initialMode }: { source: string; initialMode: "code" | "view" }) {
  const [content, setContent] = useState(source);
  const [mode, setMode] = useState(initialMode);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  currentContent = content;
  currentMode = mode;
  return (
    <WorkspaceCommandEditor
      content={content}
      onChange={setContent}
      mode={mode}
      onSwitchMode={setMode}
      sourceRef={sourceRef}
      disabled={false}
      onTitleFocus={() => undefined}
      onMenuOpen={() => undefined}
      onAction={() => undefined}
    />
  );
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};
const element = <T extends Element>(selector: string): T => {
  const value = document.querySelector<T>(selector);
  if (!value) throw new Error(`Missing ${selector}`);
  return value;
};
const textarea = () => element<HTMLTextAreaElement>("textarea[data-md-start]");
const palette = () => document.querySelector("[role=dialog][aria-label='Markdown commands']");
async function reset(source: string, mode: "code" | "view" = "code") {
  flushSync(() => root.render(<Fixture key={++revision} source={source} initialMode={mode} />));
  await tick();
}
async function select(start: number, end = start, target = textarea()) {
  target.focus();
  target.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  target.setSelectionRange(start, end);
  target.dispatchEvent(new Event("select", { bubbles: true }));
  document.dispatchEvent(new Event("selectionchange", { bubbles: true }));
  target.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
  await tick();
  return target;
}
async function key(key: string, target: Element = document.activeElement || textarea()) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  await tick();
  return event;
}
async function search(query: string) {
  const input = element<HTMLInputElement>("input[aria-label='Search commands']");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("Missing native input value setter");
  setter.call(input, query);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await tick();
  return input;
}
async function execute(query: string) {
  await search(query);
  await key("Enter");
  await tick();
  assert(!palette(), `Command ${query} did not close the palette`);
}

async function runSmoke() {
  const passed: string[] = [];
  const failures: string[] = [];
  const test = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
      passed.push(name);
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  localStorage.clear();
  await test("Code slash opens the bar and applies a task conversion", async () => {
    await reset("Buy milk");
    await select(0);
    assert((await key("/")).defaultPrevented, "Slash was not intercepted");
    assert(palette(), "Palette missing");
    await execute("todo");
    assert(currentContent === "- [ ] Buy milk", `Unexpected source ${currentContent}`);
  });
  await test("View selection offsets preserve the hidden heading prefix", async () => {
    await reset("## Hello world", "view");
    assert(textarea().value === "Hello world", `Unexpected View field ${textarea().value}`);
    await select(0, 5);
    await key("/");
    await execute("bold");
    assert(
      currentContent === "## **Hello** world",
      `Heading prefix/selection corrupted: ${currentContent}`,
    );
  });
  await test("View table second-column selection maps escaped pipes back to source", async () => {
    const source = "| First | Second |\n| --- | --- |\n| A | x\\|y hello |";
    await reset(source, "view");
    const target = element<HTMLTextAreaElement>(
      "textarea[aria-label='Edit table row 3, column 2']",
    );
    assert(target.value === "x|y hello", `Unexpected table display ${target.value}`);
    await select(4, 9, target);
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await tick();
    await execute("bold");
    assert(
      currentContent === source.replace("hello", "**hello**"),
      `Escaped pipe offset corrupted: ${currentContent}`,
    );
  });
  await test("Code CRLF selection maps normalized textarea offsets back to source", async () => {
    await reset("first\r\nhello world");
    const target = await select(6, 11);
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await tick();
    await execute("bold");
    assert(
      currentContent === "first\r\n**hello** world",
      `CRLF selection corrupted: ${currentContent}`,
    );
  });
  await test("View plus inserts a task without replacing the existing row or switching mode", async () => {
    await reset("Keep this row", "view");
    element<HTMLButtonElement>("button[aria-label='Insert block at row 1']").click();
    await tick();
    await execute("todo");
    assert(
      currentContent.includes("Keep this row") && currentContent.includes("- [ ]"),
      `Task insertion lost source: ${currentContent}`,
    );
    assert(
      !currentContent.includes("- [ ] Keep this row"),
      `Plus converted the existing row: ${currentContent}`,
    );
    assert(currentMode === "view", "Task insertion unexpectedly switched to Code");
  });
  await test("Right-click retains selection even when native click moves the caret", async () => {
    await reset("hello world");
    const target = await select(6, 11);
    target.dispatchEvent(new PointerEvent("pointerdown", { button: 2, bubbles: true }));
    target.setSelectionRange(0, 0);
    const event = new MouseEvent("contextmenu", {
      button: 2,
      bubbles: true,
      cancelable: true,
      clientX: 80,
      clientY: 100,
    });
    target.dispatchEvent(event);
    await tick();
    assert(event.defaultPrevented, "Native context menu not suppressed");
    await execute("bold");
    assert(currentContent === "hello **world**", `Right-click lost selection: ${currentContent}`);
  });
  await test("Plus opens the insertion bar at the selected row", async () => {
    await reset("first\nsecond");
    await select(8);
    element<HTMLButtonElement>("button[aria-label='Insert block at row 2']").click();
    await tick();
    assert(palette()?.textContent?.includes("Insert here"), "Plus entry context missing");
    await execute("divider");
    assert(
      currentContent === "first\n\n---\n\nsecond",
      `Plus inserted at wrong row: ${currentContent}`,
    );
  });
  await test("Escape restores literal slash and query at the original caret", async () => {
    await reset("Hello\n");
    await select(6);
    await key("/");
    await search("custom");
    await key("Escape");
    assert(!palette(), "Escape did not dismiss");
    assert(currentContent === "Hello\n/custom", `Slash query lost: ${currentContent}`);
    assert(
      textarea().selectionStart === currentContent.length,
      "Caret not restored after slash query",
    );
  });
  await test("Undo reverses the preceding command in one operation", async () => {
    await reset("hello");
    await select(0, 5);
    await key("/");
    await execute("bold");
    await select(0);
    await key("/");
    await execute("undo");
    assert(currentContent === "hello", `Undo did not restore source: ${currentContent}`);
  });
  await test("Ordinary path and fenced-code slashes stay literal", async () => {
    for (const source of ["https:", "folder", "```js\nconst path = "]) {
      await reset(source);
      await select(source.length);
      const event = await key("/");
      assert(!event.defaultPrevented, `Intercepted literal slash in ${source}`);
      assert(!palette(), `Palette opened in ${source}`);
      assert(currentContent === source, "Key interception modified source");
    }
  });
  return { passed, failures, total: passed.length + failures.length };
}

async function prepareScreenshot() {
  const host = document.getElementById("root");
  if (!host) throw new Error("Missing screenshot root");
  document.body.style.cssText = "margin:0; background:var(--bg);";
  host.style.cssText = "padding:32px; min-height:100vh;";
  host.className = "ws-studio ws-vision";
  await reset("## Daily plan\n\n- [ ] Review the design\n- [ ] Build something useful\n\n", "view");
  const target = Array.from(
    document.querySelectorAll<HTMLTextAreaElement>("textarea[data-md-start]"),
  ).at(-1);
  if (!target) throw new Error("Missing screenshot editor");
  await select(0, 0, target);
  await key("/", target);
  await search("table");
  await new Promise((resolve) => setTimeout(resolve, 150));
  const menu = palette();
  assert(menu, "Screenshot menu disappeared");
  return {
    visible: menu?.matches(":popover-open"),
    bounds: menu?.getBoundingClientRect().toJSON(),
    search: element<HTMLInputElement>("input[aria-label='Search commands']").value,
  };
}

Object.assign(window, {
  runMarkdownCommandSmoke: runSmoke,
  prepareMarkdownCommandScreenshot: prepareScreenshot,
});
