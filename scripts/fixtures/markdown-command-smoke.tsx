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

function Fixture({
  source,
  initialMode,
  workspaceWidth,
}: {
  source: string;
  initialMode: "code" | "view";
  workspaceWidth?: number;
}) {
  const [content, setContent] = useState(source);
  const [mode, setMode] = useState(initialMode);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  currentContent = content;
  currentMode = mode;
  const editor = (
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
  if (!workspaceWidth) return editor;
  return (
    <main className="ws-studio ws-vision" style={{ inlineSize: workspaceWidth }}>
      <section className="ws-document">{editor}</section>
    </main>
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
async function reset(source: string, mode: "code" | "view" = "code", workspaceWidth?: number) {
  flushSync(() =>
    root.render(
      <Fixture
        key={++revision}
        source={source}
        initialMode={mode}
        workspaceWidth={workspaceWidth}
      />,
    ),
  );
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
  await test("View selection offsets preserve the editable heading prefix", async () => {
    await reset("## Hello world", "view");
    assert(textarea().value === "## Hello world", `Unexpected View field ${textarea().value}`);
    assert(element("h2").textContent === "Hello world", "Idle heading kept its Markdown prefix");
    await select(3, 8);
    await key("/");
    await execute("bold");
    assert(
      currentContent === "## **Hello** world",
      `Heading prefix/selection corrupted: ${currentContent}`,
    );
  });
  await test("An unrelated document rerender preserves navigated heading focus", async () => {
    const source = "## Intro\n\n## Destination";
    await reset(source, "view", 700);
    await select(3, 8);
    await key("/");
    await execute("bold");
    assert(currentContent.startsWith("## **Intro**"), "Expected stored earlier command selection");
    const heading = [...document.querySelectorAll<HTMLHeadingElement>("h2")].find(
      (candidate) => candidate.textContent === "Destination",
    );
    if (!heading) throw new Error("Missing navigated heading");
    heading.tabIndex = -1;
    heading.focus();
    flushSync(() => {
      root.render(
        <Fixture key={revision} source={source} initialMode="view" workspaceWidth={702} />,
      );
    });
    await tick();
    assert(
      document.activeElement === heading,
      "Stored command focus pulled the view away from the heading",
    );
  });
  await test("Clicking rendered emphasis reveals its source at the same caret position", async () => {
    await reset("We ship **bold text** and ~~older text~~.", "view");
    const token = element<HTMLElement>(".ws-markdown-rendered-line strong span");
    const text = token.firstChild;
    if (!(text instanceof Text)) throw new Error("Rendered emphasis did not contain text");
    const range = document.createRange();
    range.setStart(text, 3);
    range.collapse(true);
    const { left, top, height } = range.getBoundingClientRect();
    token.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: left, clientY: top + height / 2 }),
    );
    await tick();
    const source = textarea();
    assert(document.activeElement === source, "Rendered text click did not focus its source");
    assert(
      source.selectionStart === 13,
      `Expected source caret at 13, got ${source.selectionStart}`,
    );
    assert(source.value.includes("**bold text**"), "Focused line did not expose Markdown syntax");
    source.blur();
    await tick();
    assert(
      getComputedStyle(element(".ws-markdown-rendered-line")).display !== "none",
      "Blur did not restore the formatted line",
    );
  });
  await test("Files & Inbox keeps a long paragraph full width when focused", async () => {
    const paragraph = "Edit this **Markdown** in the reading column. ".repeat(9).trimEnd();
    await reset(paragraph, "view", 700);
    assert(textarea().closest(".ws-studio"), "Expected Files & Inbox document styles");
    const preview = element<HTMLElement>(".ws-markdown-rendered-line");
    const restingHeight = preview.getBoundingClientRect().height;
    const target = await select(20);
    const field = element<HTMLElement>(".ws-markdown-inline-field").getBoundingClientRect();
    const focused = target.getBoundingClientRect();
    const style = getComputedStyle(target);
    assert(
      Math.abs(focused.width - field.width) <= 2,
      `Focused paragraph width ${focused.width} differs from field ${field.width}`,
    );
    assert(
      restingHeight > 40 &&
        focused.height >= restingHeight - 2 &&
        target.scrollHeight <= target.clientHeight + 2,
      `Focused paragraph clipped its text: preview ${restingHeight}, field ${focused.height}, scroll ${target.scrollHeight}, focus ${document.activeElement === target}/${target.matches(":focus")}, position ${style.position}, height ${style.height}, min ${style.minBlockSize}, field-sizing ${style.getPropertyValue("field-sizing")}`,
    );
  });
  await test("Files & Inbox keeps headings distinct and confines tables to a scroll area", async () => {
    const description = "A long entry explains the current delivery status. ".repeat(6).trimEnd();
    await reset(
      `# Delivery plan\n\n## Status\n\nParagraph text.\n\n| Plan | Description | Owner |\n| --- | --- | --- |\n| Q4 | ${description} | Sam |`,
      "view",
      460,
    );
    const headingSize = (selector: string) =>
      Number.parseFloat(getComputedStyle(element(selector)).fontSize);
    assert(
      headingSize("h1") > headingSize("h2") &&
        headingSize("h2") > headingSize(".ws-view-block:nth-child(5) .ws-markdown-rendered-line"),
      "Files & Inbox headings do not retain visible hierarchy",
    );
    const table = element<HTMLElement>(".ws-view-table");
    const page = element<HTMLElement>(".ws-document");
    const workspace = element<HTMLElement>(".ws-studio");
    assert(
      table.scrollWidth > table.clientWidth && page.scrollWidth <= page.clientWidth + 2,
      `Narrow table did not scroll within its own area: table ${table.scrollWidth}/${table.clientWidth}, page ${page.scrollWidth}/${page.clientWidth}, workspace ${workspace.clientWidth}`,
    );
    const target = element<HTMLTextAreaElement>(
      "textarea[aria-label='Edit table row 9, column 2']",
    );
    const field = target.closest(".ws-markdown-inline-field");
    if (!field) throw new Error("Missing table cell field");
    await select(15, 15, target);
    const bounds = target.getBoundingClientRect();
    const cell = field.getBoundingClientRect();
    assert(
      Math.abs(bounds.width - cell.width) <= 2 &&
        bounds.height > 40 &&
        target.scrollHeight <= target.clientHeight + 2,
      `Focused cell clipped its text: field ${cell.width}, editor ${bounds.width}×${bounds.height}, scroll ${target.scrollHeight}`,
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
