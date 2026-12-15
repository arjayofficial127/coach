import assert from "node:assert/strict";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow } from "electron";

const selectedPage = ".ws-document:not([hidden])";

export async function verifyLinuxMarkdownEditor(
  window: BrowserWindow,
  profilePath: string,
  filename: string,
  phase: string,
) {
  const directory = path.dirname(await realpath(filename));
  const temporaryRoot = await realpath(tmpdir());
  assert.equal(path.dirname(directory), temporaryRoot);
  assert.match(path.basename(directory), /^coach-markdown-verify-/);
  assert.equal(await realpath(profilePath), path.join(directory, "profile"));
  assert.equal(path.basename(filename), "markdown-smoke.md");

  const evaluate = <T>(script: string) =>
    window.webContents.executeJavaScript(script) as Promise<T>;
  async function wait(script: string, label: string) {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (await evaluate<boolean>(script)) return;
      await delay(40);
    }
    throw new Error(`Markdown verification did not reach ${label}`);
  }
  const quoted = (text: string) => JSON.stringify(text);
  const clickButton = (text: string, scope = ".ws-studio") =>
    evaluate(`(() => {
    const button = [...document.querySelectorAll(${quoted(scope + " button")})].find(
      (item) => item.textContent.trim() === ${quoted(text)} && item.getClientRects().length
    );
    if (!button) throw new Error("Editor button unavailable: " + ${quoted(text)});
    button.click();
  })()`);
  const fill = (selector: string, value: string) =>
    evaluate(`(() => {
    const field = document.querySelector(${quoted(selector)});
    if (!field) throw new Error("Editor field unavailable: " + ${quoted(selector)});
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, ${quoted(value)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  const source = `${selectedPage} textarea[aria-label="Edit Markdown source"]`;
  const text = (selector: string) =>
    evaluate<string | undefined>(`document.querySelector(${quoted(selector)})?.value`);
  const sourceReady = () =>
    wait(`Boolean(document.querySelector(${quoted(source)}))`, "source view");
  const shortcut = (key: string) =>
    evaluate(
      `document.querySelector(${quoted(source)}).dispatchEvent(new KeyboardEvent("keydown", {key:${quoted(key)}, ctrlKey:true, bubbles:true, cancelable:true}))`,
    );
  const closeActiveTab = () => shortcut("w");
  const initial = await readFile(filename, "utf8");
  await wait(
    'Boolean(document.querySelector(".ws-studio[data-workspace-browser]"))',
    "editor launch",
  );
  await wait(
    'document.querySelector(".ws-document:not([hidden])")?.getAttribute("data-document-name")?.includes("markdown-smoke")',
    "opening the original Markdown",
  );
  if (await text(source)) await clickButton("Inline");
  await wait(
    `document.querySelector(${quoted(selectedPage + " strong")})?.textContent === "bold"`,
    "rendered bold",
  );
  assert.ok(
    await evaluate<boolean>(`Boolean(document.querySelector(${quoted(selectedPage + " table")}))`),
  );
  await wait(
    `Boolean(document.querySelector(${quoted(selectedPage + " img.ws-markdown-local-image")}))`,
    "relative image",
  );

  if (phase === "recover") {
    assert.match(initial, /new release/);
    if (!(await text(source))) await clickButton("Source");
    await sourceReady();
    assert.match((await text(source)) ?? "", /local draft/);
    await closeActiveTab();
    await wait('Boolean(document.querySelector(".ws-save-dialog"))', "recovered draft close");
    await clickButton("Discard", ".ws-save-dialog");
    await delay(250);
    return { recoveredDraft: true };
  }
  if (phase === "reopen") {
    assert.match(initial, /new release/);
    if (!(await text(source))) await clickButton("Source");
    await sourceReady();
    assert.equal(await text(source), initial.replace(/\r\n/g, "\n"));
    return { reopened: true };
  }

  await evaluate(`(() => {
    const strong = document.querySelector(${quoted(selectedPage + " strong")});
    const bounds = strong.getBoundingClientRect();
    strong.dispatchEvent(new MouseEvent("click", {
      bubbles: true, clientX: bounds.left + 1, clientY: bounds.top + bounds.height / 2
    }));
  })()`);
  assert.match(
    (await evaluate<string>(
      'document.activeElement instanceof HTMLTextAreaElement ? document.activeElement.value : ""',
    )) ?? "",
    /\*\*bold\*\*/,
  );
  await clickButton("Source");
  await sourceReady();
  assert.equal(await text(source), initial.replace(/\r\n/g, "\n"));
  await shortcut("=");
  await wait(
    'Number(document.querySelector(".ws-document:not([hidden])")?.style.getPropertyValue("--ws-markdown-text-zoom")) > 1',
    "document-only zoom",
  );
  await shortcut("0");
  await shortcut("s");
  await wait(
    'document.querySelector(".ws-document-status")?.textContent.includes("Saved locally")',
    "unchanged save",
  );
  assert.equal(await readFile(filename, "utf8"), initial);

  await shortcut("f");
  await wait('Boolean(document.querySelector(".ws-find-panel"))', "find panel");
  await fill('.ws-find-panel input[aria-label="Find in document"]', "old release");
  await fill('.ws-find-panel input[aria-label="Replacement text"]', "new release");
  await clickButton("Replace all", ".ws-find-panel");
  await wait(`document.querySelector(${quoted(source)})?.value.includes("new release")`, "replace");
  await shortcut("s");
  await wait(
    'document.querySelector(".ws-document-status")?.textContent.includes("Saved locally")',
    "modified save",
  );
  const saved = initial.replace("old release", "new release");
  assert.equal(await readFile(filename, "utf8"), saved);

  await fill(source, ((await text(source)) ?? "").replace("new release", "local draft"));
  await writeFile(filename, saved.replace("new release", "outside edit"), "utf8");
  await shortcut("s");
  await wait(
    'document.querySelector(".ws-save-dialog")?.textContent.includes("saved file has changed")',
    "external edit protection",
  );
  assert.equal(await readFile(filename, "utf8"), saved.replace("new release", "outside edit"));
  await clickButton("Cancel", ".ws-save-dialog");
  await writeFile(filename, saved, "utf8");

  await closeActiveTab();
  await wait(
    'document.querySelector(".ws-save-dialog")?.textContent.includes("Save changes")',
    "dirty close",
  );
  await clickButton("Cancel", ".ws-save-dialog");

  let prevented = false;
  window.webContents.once("will-prevent-unload", () => {
    prevented = true;
  });
  window.close();
  for (let attempt = 0; !prevented && attempt < 50 && !window.isDestroyed(); attempt += 1) {
    await delay(25);
  }
  assert.ok(prevented && !window.isDestroyed(), "Closing a dirty window should leave it open");
  await evaluate("window.lattice.browser.snapshot()");

  await clickButton("Inline");
  window.setSize(520, 660);
  await wait("window.innerWidth < 660", "narrow window");
  const screenshot = await window.webContents.capturePage();
  assert.ok(!screenshot.isEmpty());
  await writeFile(path.join(directory, "narrow-preview.png"), screenshot.toPNG());
  await delay(250);
  return {
    rendered: true,
    edited: true,
    saved: true,
    unchangedBytes: true,
    conflicts: true,
    dirtyClose: true,
    cancelledWindowClose: true,
    narrow: true,
  };
}
