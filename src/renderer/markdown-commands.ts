/** The command registry is shared by slash, insertion and context menus. */
export interface CommandField {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "select";
  options?: string[];
  value?: string;
}

export interface MarkdownCommand {
  id: string;
  title: string;
  description: string;
  category: string;
  keywords: string[];
  kind: "insert" | "transform" | "select" | "action";
  fields?: CommandField[];
  unavailable?: string;
}

const field = (
  key: string,
  label: string,
  value = "",
  type: CommandField["type"] = "text",
): CommandField => ({ key, label, value, type });
const command = (
  id: string,
  title: string,
  category: string,
  kind: MarkdownCommand["kind"],
  description: string,
  keywords: string[] = [],
  fields?: CommandField[],
): MarkdownCommand => ({
  id,
  title,
  category,
  kind,
  description,
  keywords,
  ...(fields ? { fields } : {}),
});

export const MARKDOWN_COMMANDS: MarkdownCommand[] = [
  command(
    "split-line",
    "Split line at caret",
    "Editing",
    "insert",
    "Insert a new line at the current caret.",
  ),
  command(
    "sort-tasks",
    "Sort tasks by label",
    "Tasks",
    "transform",
    "Sort selected parent tasks alphabetically with their subtasks attached.",
  ),
  command(
    "task-summary",
    "Insert task progress summary",
    "Tasks",
    "insert",
    "Append a snapshot of task counts for the selection or document.",
  ),
  command(
    "code-language",
    "Set code block language",
    "Code",
    "transform",
    "Change the language of the fenced code block at the caret.",
    [],
    [field("language", "Language", "text")],
  ),
  command(
    "table-sort-text",
    "Sort table by text",
    "Tables",
    "transform",
    "Sort body rows by the column at the caret.",
  ),
  command(
    "table-sort-number",
    "Sort table by number",
    "Tables",
    "transform",
    "Sort body rows numerically by the column at the caret; nonnumeric cells stay last.",
  ),
  command(
    "table-sort-date",
    "Sort table by ISO date",
    "Tables",
    "transform",
    "Sort body rows by YYYY-MM-DD values in the current column; other cells stay last.",
  ),
  command(
    "table-transpose",
    "Transpose table",
    "Tables",
    "transform",
    "Swap table rows and columns, using the first resulting row as the header.",
  ),
  command(
    "paragraph",
    "Paragraph",
    "Writing",
    "transform",
    "Turn the current lines into plain paragraphs.",
    ["text", "normal"],
  ),
  ...Array.from({ length: 6 }, (_, i) =>
    command(
      `heading-${i + 1}`,
      `Heading ${i + 1}`,
      "Writing",
      "transform",
      `Turn the current lines into level ${i + 1} headings.`,
      [`h${i + 1}`, "title"],
    ),
  ),
  command(
    "bullet-list",
    "Bullet list",
    "Writing",
    "transform",
    "Turn selected lines into bullet items.",
    ["ul", "unordered"],
  ),
  command("numbered-list", "Numbered list", "Writing", "transform", "Number the selected lines.", [
    "ol",
    "ordered",
  ]),
  command("quote", "Quote", "Writing", "transform", "Turn selected lines into a blockquote.", [
    "blockquote",
  ]),
  ...[
    ["bold", "Bold", "strong"],
    ["italic", "Italic", "emphasis"],
    ["strikethrough", "Strikethrough", "strike"],
    ["inline-code", "Inline code", "code"],
    ["highlight", "Highlight", "mark"],
    ["superscript", "Superscript", "super"],
    ["subscript", "Subscript", "sub"],
  ].map(([id, title, alias]) =>
    command(
      id!,
      title!,
      "Formatting",
      "transform",
      `Apply or remove ${title!.toLowerCase()} around the selection.`,
      [alias!],
    ),
  ),
  command(
    "clear-formatting",
    "Clear formatting",
    "Formatting",
    "transform",
    "Remove common inline Markdown markers from selected text.",
  ),
  command(
    "escape-markdown",
    "Escape Markdown",
    "Formatting",
    "transform",
    "Escape Markdown punctuation in selected text.",
  ),
  command("line-break", "Line break", "Writing", "insert", "Insert a Markdown hard line break."),
  command(
    "nonbreaking-space",
    "Nonbreaking space",
    "Writing",
    "insert",
    "Insert a nonbreaking space.",
    ["nbsp"],
  ),
  command(
    "source-comment",
    "Source comment",
    "Writing",
    "insert",
    "Wrap selected text in an HTML source comment.",
  ),
  command(
    "definition-list",
    "Definition list",
    "Writing",
    "insert",
    "Insert a term and definition (renderer support varies).",
  ),
  command("divider", "Divider", "Blocks", "insert", "Insert a horizontal rule.", [
    "hr",
    "separator",
  ]),
  command("task", "Task", "Tasks", "transform", "Turn selected lines into unchecked tasks.", [
    "todo",
    "checkbox",
  ]),
  command("checklist", "Checklist", "Tasks", "insert", "Insert three unchecked tasks.", ["todos"]),
  command(
    "priority-task",
    "Priority task",
    "Tasks",
    "transform",
    "Turn selected lines into starred tasks.",
    ["star", "important"],
  ),
  command(
    "complete-task",
    "Complete tasks",
    "Tasks",
    "transform",
    "Mark selected task lines complete.",
    ["done", "check"],
  ),
  command(
    "remove-task",
    "Remove tasks",
    "Tasks",
    "transform",
    "Mark selected task lines removed with a dash.",
    ["cancel", "dash"],
  ),
  command(
    "reopen-task",
    "Reopen tasks",
    "Tasks",
    "transform",
    "Mark selected task lines unchecked.",
    ["uncheck"],
  ),
  command(
    "toggle-priority",
    "Toggle priority",
    "Tasks",
    "transform",
    "Toggle stars on selected task lines.",
  ),
  command("subtask", "Subtask", "Tasks", "transform", "Indent selected task lines one level."),
  command(
    "due-date",
    "Due date",
    "Tasks",
    "insert",
    "Insert a plain-text due-date marker; this does not schedule a reminder.",
    ["deadline"],
    [field("date", "Due date", "", "date")],
  ),
  command(
    "start-date",
    "Start date",
    "Tasks",
    "insert",
    "Insert a plain-text start-date marker.",
    [],
    [field("date", "Start date", "", "date")],
  ),
  command(
    "owner",
    "Owner label",
    "Tasks",
    "insert",
    "Insert an @owner label.",
    ["assignee"],
    [field("owner", "Owner", "name")],
  ),
  command(
    "effort",
    "Effort estimate",
    "Tasks",
    "insert",
    "Insert a plain-text effort estimate.",
    [],
    [field("effort", "Estimate", "30m")],
  ),
  command(
    "completed-last",
    "Move completed tasks below",
    "Tasks",
    "transform",
    "Reorder a selection containing only task lines; keep each task's subtasks attached.",
  ),
  command(
    "table",
    "Table",
    "Blocks",
    "insert",
    "Insert a Markdown table.",
    ["grid"],
    [field("rows", "Body rows", "3", "number"), field("columns", "Columns", "3", "number")],
  ),
  command(
    "code-block",
    "Code block",
    "Blocks",
    "insert",
    "Wrap selected text in a fenced code block.",
    ["fence", "pre"],
    [field("language", "Language", "")],
  ),
  command(
    "link",
    "Web link",
    "Links",
    "insert",
    "Insert a link around selected text.",
    ["url", "hyperlink"],
    [field("url", "URL", "https://"), field("label", "Link text", "")],
  ),
  command(
    "note-link",
    "Note link",
    "Links",
    "insert",
    "Insert an Obsidian-style wiki link.",
    ["wiki", "wikilink"],
    [field("note", "Note name", "Note")],
  ),
  command(
    "image",
    "Image",
    "Media",
    "insert",
    "Insert an image using its URL or relative path.",
    ["photo", "picture"],
    [field("url", "Image URL or path", "image.png"), field("alt", "Alternative text", "")],
  ),
  command(
    "attachment",
    "Attachment link",
    "Media",
    "insert",
    "Link an existing file by its relative path.",
    ["file"],
    [field("url", "File path", "file.pdf"), field("label", "Label", "Attachment")],
  ),
  command(
    "embed-note",
    "Embed note",
    "Blocks",
    "insert",
    "Insert Obsidian note embed syntax.",
    ["transclusion"],
    [field("note", "Note name", "Note")],
  ),
  command(
    "callout",
    "Callout",
    "Blocks",
    "insert",
    "Insert an Obsidian-style callout.",
    ["admonition", "tip", "warning"],
    [
      {
        key: "type",
        label: "Type",
        type: "select",
        options: ["note", "tip", "warning", "important", "question"],
        value: "note",
      },
    ],
  ),
  command(
    "details",
    "Collapsible section",
    "Blocks",
    "insert",
    "Insert an HTML details section; source fallback depends on the renderer.",
    ["toggle", "collapse"],
    [field("title", "Summary", "Details")],
  ),
  command(
    "footnote",
    "Footnote",
    "Links",
    "insert",
    "Insert a reference and matching definition.",
    [],
    [
      field("label", "Footnote identifier", "note"),
      field("text", "Footnote text", "Footnote text"),
    ],
  ),
  command(
    "equation",
    "Equation",
    "Blocks",
    "insert",
    "Insert a display-math source block.",
    ["math", "latex"],
    [field("equation", "LaTeX", "E = mc^2")],
  ),
  command(
    "flowchart",
    "Flowchart",
    "Diagrams",
    "insert",
    "Insert an editable Mermaid flowchart source block.",
    ["diagram", "mermaid"],
  ),
  command(
    "sequence-diagram",
    "Sequence diagram",
    "Diagrams",
    "insert",
    "Insert an editable Mermaid sequence diagram source block.",
  ),
  command(
    "timeline",
    "Timeline",
    "Diagrams",
    "insert",
    "Insert an editable Mermaid timeline source block.",
  ),
  command(
    "table-of-contents",
    "Table of contents",
    "Blocks",
    "insert",
    "Insert links to Markdown headings outside fenced code.",
    ["toc", "outline"],
  ),
  command(
    "emoji",
    "Emoji or symbol",
    "Writing",
    "insert",
    "Insert an emoji or symbol.",
    ["icon"],
    [field("symbol", "Emoji or symbol", "✨")],
  ),
  command(
    "heading-link",
    "Heading link",
    "Links",
    "insert",
    "Insert a local heading link.",
    ["anchor"],
    [field("heading", "Heading text", "Heading")],
  ),
  command(
    "block-link",
    "Block link",
    "Links",
    "insert",
    "Insert an Obsidian block reference.",
    [],
    [field("note", "Note name", "Note"), field("block", "Block ID", "block-id")],
  ),
  command(
    "unlink",
    "Unlink",
    "Links",
    "transform",
    "Remove simple Markdown links while preserving their labels.",
  ),
  command(
    "audio-link",
    "Audio link",
    "Media",
    "insert",
    "Insert a Markdown link to an audio file.",
    [],
    [field("url", "Audio path or URL", "audio.mp3"), field("label", "Label", "Audio")],
  ),
  command(
    "video-link",
    "Video link",
    "Media",
    "insert",
    "Insert a Markdown link to a video file.",
    [],
    [field("url", "Video path or URL", "video.mp4"), field("label", "Label", "Video")],
  ),
  command(
    "pdf-link",
    "PDF page reference",
    "Media",
    "insert",
    "Insert a PDF link with a page fragment.",
    [],
    [field("url", "PDF path or URL", "document.pdf"), field("page", "Page", "1", "number")],
  ),
  command(
    "citation",
    "Source citation",
    "Links",
    "insert",
    "Insert a Markdown source link.",
    ["reference"],
    [field("url", "Source URL", "https://"), field("label", "Source title", "Source")],
  ),
  ...[
    ["today", "Today"],
    ["tomorrow", "Tomorrow"],
    ["current-time", "Current time"],
    ["timestamp", "Timestamp"],
    ["iso-week", "ISO week"],
  ].map(([id, title]) =>
    command(
      id!,
      title!,
      "Dates",
      "insert",
      `Insert ${title!.toLowerCase()} using your local date and time.`,
    ),
  ),
  command(
    "date",
    "Date picker",
    "Dates",
    "insert",
    "Insert a date in YYYY-MM-DD format.",
    ["calendar"],
    [field("date", "Date", "", "date")],
  ),
  command(
    "date-range",
    "Date range",
    "Dates",
    "insert",
    "Insert a start and end date.",
    [],
    [field("from", "From", "", "date"), field("to", "To", "", "date")],
  ),
  command(
    "daily-note",
    "Daily-note link",
    "Dates",
    "insert",
    "Insert a wiki link for a date.",
    ["journal"],
    [field("date", "Date", "", "date")],
  ),
  ...[
    ["daily-plan", "Daily plan"],
    ["meeting-notes", "Meeting notes"],
    ["weekly-review", "Weekly review"],
    ["project-brief", "Project brief"],
    ["decision-record", "Decision record"],
    ["journal", "Journal"],
    ["research-notes", "Research notes"],
    ["standup", "Stand-up"],
    ["call-log", "Call log"],
    ["one-on-one", "One-on-one"],
    ["retrospective", "Retrospective"],
    ["bug-report", "Bug report"],
    ["reading-notes", "Reading notes"],
  ].map(([id, title]) =>
    command(id!, title!, "Templates", "insert", `Insert a ${title!.toLowerCase()} template.`),
  ),
  ...[
    ["indent", "Indent"],
    ["outdent", "Outdent"],
    ["move-up", "Move up"],
    ["move-down", "Move down"],
    ["move-top", "Move to top"],
    ["move-bottom", "Move to bottom"],
    ["duplicate", "Duplicate"],
    ["delete", "Delete"],
    ["join-lines", "Join lines"],
    ["sort-lines", "Sort lines"],
    ["reverse-lines", "Reverse lines"],
    ["deduplicate-lines", "Remove duplicate lines"],
    ["uppercase", "UPPERCASE"],
    ["lowercase", "lowercase"],
    ["title-case", "Title Case"],
    ["trim-whitespace", "Trim trailing whitespace"],
    ["normalize-blank-lines", "Normalize blank lines"],
  ].map(([id, title]) =>
    command(
      id!,
      title!,
      "Editing",
      "transform",
      `${title} in the selection, or the current line when nothing is selected.`,
    ),
  ),
  ...[
    ["select-line", "Select line"],
    ["select-block", "Select block"],
    ["select-section", "Select section"],
    ["select-all", "Select all"],
    ["select-above", "Select above"],
    ["select-below", "Select below"],
  ].map(([id, title]) =>
    command(id!, title!, "Selection", "select", `${title} without changing the document.`),
  ),
  ...[
    ["table-row-above", "Insert table row above"],
    ["table-row-below", "Insert table row below"],
    ["table-delete-row", "Delete table row"],
    ["table-column-left", "Insert table column left"],
    ["table-column-right", "Insert table column right"],
    ["table-delete-column", "Delete table column"],
    ["table-align-left", "Align table column left"],
    ["table-align-center", "Align table column center"],
    ["table-align-right", "Align table column right"],
    ["table-format", "Format table source"],
    ["table-to-list", "Convert table to list"],
  ].map(([id, title]) =>
    command(id!, title!, "Tables", "transform", `${title} in the Markdown table at the caret.`),
  ),
  command(
    "delimited-table",
    "Pasted text to table",
    "Tables",
    "transform",
    "Convert selected tab-separated lines into a Markdown table.",
    ["tsv", "tabular"],
  ),
  ...[
    ["undo", "Undo"],
    ["redo", "Redo"],
    ["copy-markdown", "Copy Markdown"],
    ["copy-text", "Copy plain text"],
    ["paste-text", "Paste plain text"],
    ["switch-mode", "Switch View / Code"],
    ["history", "Version history"],
    ["connections", "Connections and backlinks"],
    ["rename", "Rename note"],
    ["word-count", "Word count"],
    ["go-to-line", "Go to source line"],
  ].map(([id, title]) =>
    command(
      id!,
      title!,
      "Document",
      "action",
      `${title} using the editor.`,
      [],
      id === "go-to-line" ? [field("line", "Line", "1", "number")] : undefined,
    ),
  ),
  command(
    "find-replace",
    "Find and replace",
    "Editing",
    "action",
    "Find or replace text in this note.",
  ),
  ...[
    ["recurring-task", "Recurring task", "Tasks"],
    ["reminder", "Reminder", "Tasks"],
    ["carry-forward", "Carry unfinished tasks forward", "Tasks"],
    ["progress-summary", "Live task progress", "Tasks"],
    ["filter-tasks", "Filter tasks", "Tasks"],
    ["embed-board", "Embed board", "Blocks"],
    ["bookmark", "Rich bookmark", "Links"],
    ["format-code", "Format code language", "Code"],
    ["create-linked-note", "Create linked note", "Links"],
    ["check-links", "Check local note links", "Links"],
    ["natural-date", "Natural-language date", "Dates"],
    ["personal-templates", "Personal templates", "Templates"],
    ["save-template", "Save selection as template", "Templates"],
    ["template-manager", "Manage templates", "Templates"],
    ["move-section", "Move to another section", "Editing"],
    ["extract-note", "Extract selection to note", "Editing"],
    ["properties", "Edit frontmatter properties", "Document"],
    ["tags", "Manage tags", "Document"],
    ["export", "Export document", "Document"],
    ["fold-section", "Fold section", "Document"],
    ["focus-section", "Focus section", "Document"],
    ["workspace-search", "Workspace search", "Document"],
  ].map(([id, title, category]) => ({
    ...command(id!, title!, category!, "action", "Requires an additional editor integration."),
    unavailable: "This command needs an editor integration that is not available yet.",
  })),
  ...[
    ["ai-rewrite", "Rewrite"],
    ["ai-summarize", "Summarize"],
    ["ai-actions", "Extract action items"],
    ["ai-grammar", "Fix spelling and grammar"],
    ["ai-translate", "Translate"],
    ["ai-continue", "Continue writing"],
    ["ai-explain", "Explain selection"],
    ["ai-ask", "Ask about this note"],
    ["ai-tone", "Change tone"],
    ["ai-shorten", "Shorten or expand"],
    ["ai-organize", "Organize rough notes"],
    ["ai-agenda", "Draft meeting agenda"],
    ["ai-clarity", "Review clarity"],
    ["ai-context", "Choose AI context"],
  ].map(([id, title]) => ({
    ...command(
      id!,
      title!,
      "AI",
      "action",
      "Requires a connected AI provider and explicit content-sharing controls.",
    ),
    unavailable:
      "AI provider and preview-before-apply integration are not connected. No note content is sent.",
  })),
];

export interface MarkdownCommandResult {
  content: string;
  start: number;
  end: number;
}

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}
function lineBounds(content: string, start: number, end: number): [number, number] {
  const from = start === 0 ? 0 : content.lastIndexOf("\n", start - 1) + 1;
  const last = end > start && content[end - 1] === "\n" ? end - 1 : end;
  const next = content.indexOf("\n", last);
  const to = next < 0 ? content.length : next > 0 && content[next - 1] === "\r" ? next - 1 : next;
  return [from, to];
}
function fencedLines(content: string): Set<number> {
  const result = new Set<number>();
  let fence = "";
  let length = 0;
  content.split(/\r?\n/).forEach((line, index) => {
    const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      result.add(index);
      if (match?.[1]?.[0] === fence && match[1].length >= length && /^ {0,3}(`+|~+)\s*$/.test(line))
        fence = "";
    } else if (match?.[1]) {
      fence = match[1][0]!;
      length = match[1].length;
      result.add(index);
    }
  });
  return result;
}
function unprefix(line: string): string {
  return line.replace(/^(\s*)(?:#{1,6}\s+|>\s?|(?:[-+*]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?)/, "$1");
}
const templates: Record<string, string> = {
  "daily-plan": "## Today\n\n### Priorities\n- [ ] \n\n### Schedule\n\n### Notes\n",
  "meeting-notes":
    "## Meeting\n\nDate: {date}\nAttendees: \n\n### Agenda\n- \n\n### Notes\n\n### Decisions\n\n### Action items\n- [ ] \n",
  "weekly-review":
    "## Weekly review\n\n### Wins\n\n### What I learned\n\n### Unfinished work\n- [ ] \n\n### Next week\n- [ ] \n",
  "project-brief":
    "## Project brief\n\n### Objective\n\n### Scope\n\n### Success criteria\n\n### Milestones\n- [ ] \n\n### Risks and dependencies\n",
  "decision-record":
    "## Decision\n\nDate: {date}\nStatus: Proposed\n\n### Context\n\n### Options\n\n### Decision\n\n### Consequences\n",
  journal: "## {date}\n\n### How I feel\n\n### What happened\n\n### Gratitude\n\n### Tomorrow\n",
  "research-notes":
    "## Research\n\n### Question\n\n### Sources\n\n### Findings\n\n### Open questions\n",
  standup: "## Stand-up — {date}\n\n### Yesterday\n\n### Today\n- [ ] \n\n### Blockers\n",
  "call-log": "## Call — {date}\n\nParticipants: \n\n### Notes\n\n### Follow-up\n- [ ] \n",
  "one-on-one":
    "## One-on-one — {date}\n\n### Check-in\n\n### Topics\n\n### Feedback\n\n### Actions\n- [ ] \n",
  retrospective: "## Retrospective\n\n### Keep\n\n### Stop\n\n### Start\n\n### Actions\n- [ ] \n",
  "bug-report":
    "## Bug report\n\n### Summary\n\n### Steps to reproduce\n1. \n\n### Expected behavior\n\n### Actual behavior\n\n### Environment\n",
  "reading-notes":
    "## Reading notes\n\nTitle: \nAuthor: \nSource: \n\n### Key ideas\n\n### Quotes\n\n### My takeaways\n",
};

/** Pure source edits. UI actions intentionally leave source unchanged for the host to dispatch. */
export function runMarkdownCommand(
  commandId: string,
  content: string,
  start: number,
  end: number,
  values: Record<string, string> = {},
  now = new Date(),
): MarkdownCommandResult {
  start = Math.min(content.length, Math.max(0, start));
  end = Math.min(content.length, Math.max(start, end));
  const unchanged = { content, start, end };
  const definition = MARKDOWN_COMMANDS.find((item) => item.id === commandId);
  if (!definition || definition.unavailable || definition.kind === "action") return unchanged;
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const selected = content.slice(start, end);
  const [from, to] = lineBounds(content, start, end);
  const lineText = content.slice(from, to);
  const replace = (a: number, b: number, text: string, select = true): MarkdownCommandResult => ({
    content: content.slice(0, a) + text + content.slice(b),
    start: select ? a : a + text.length,
    end: a + text.length,
  });
  const insert = (text: string, block = false): MarkdownCommandResult => {
    text = text.replace(/\r?\n/g, newline);
    const prefix =
      block && start > 0 && !content.slice(0, start).endsWith(`${newline}${newline}`)
        ? content.slice(0, start).endsWith(newline)
          ? newline
          : `${newline}${newline}`
        : "";
    const suffix =
      block && end < content.length && !content.slice(end).startsWith(`${newline}${newline}`)
        ? content.slice(end).startsWith(newline)
          ? newline
          : `${newline}${newline}`
        : "";
    return {
      content: content.slice(0, start) + prefix + text + suffix + content.slice(end),
      start: start + prefix.length,
      end: start + prefix.length + text.length,
    };
  };
  const fenced = fencedLines(content);
  const firstLine = content.slice(0, from).split(/\r?\n/).length - 1;
  const mapLines = (fn: (line: string, index: number) => string): MarkdownCommandResult =>
    replace(
      from,
      to,
      lineText
        .split(/\r?\n/)
        .map((line, i) => (fenced.has(firstLine + i) ? line : fn(line, i)))
        .join(newline),
    );
  if (commandId === "select-all") return { content, start: 0, end: content.length };
  if (commandId === "code-language") {
    let opener: { offset: number; marker: string; line: string } | undefined;
    let offset = 0;
    for (const line of content.split(/\r?\n/)) {
      const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (
        opener &&
        match?.[1] &&
        match[1][0] === opener.marker[0] &&
        match[1].length >= opener.marker.length &&
        /^ {0,3}(`+|~+)\s*$/.test(line)
      ) {
        if (start <= offset + line.length) break;
        opener = undefined;
      } else if (!opener && match?.[1]) opener = { offset, marker: match[1], line };
      if (offset + line.length >= start) break;
      offset += line.length + newline.length;
    }
    if (!opener) return unchanged;
    return replace(
      opener.offset,
      opener.offset + opener.line.length,
      opener.line.replace(
        /(`{3,}|~{3,}).*$/,
        `$1${(values.language || "text").replace(/[^\w+-]/g, "")}`,
      ),
    );
  }
  if (commandId === "select-line") return { content, start: from, end: to };
  if (commandId === "select-above") return { content, start: 0, end: start };
  if (commandId === "select-below") return { content, start: end, end: content.length };
  if (commandId === "select-block" || commandId === "select-section") {
    const all = content.split(/\r?\n/);
    let a = firstLine;
    let b = firstLine;
    if (commandId === "select-block") {
      while (a > 0 && all[a - 1]?.trim()) a--;
      while (b + 1 < all.length && all[b + 1]?.trim()) b++;
    } else {
      while (a > 0 && (!/^#{1,6}\s/.test(all[a]!) || fenced.has(a))) a--;
      const depth = /^(#{1,6})\s/.exec(all[a]!)?.[1]?.length ?? 6;
      b = a;
      while (b + 1 < all.length) {
        const heading = /^(#{1,6})\s/.exec(all[b + 1]!);
        if (heading?.[1] && heading[1].length <= depth && !fenced.has(b + 1)) break;
        b++;
      }
    }
    const offset = all.slice(0, a).reduce((sum, line) => sum + line.length + newline.length, 0);
    return {
      content,
      start: offset,
      end: Math.min(content.length, offset + all.slice(a, b + 1).join(newline).length),
    };
  }
  if (/^heading-[1-6]$/.test(commandId))
    return mapLines(
      (line) => `${"#".repeat(Number(commandId.slice(-1)))} ${unprefix(line).trimStart()}`,
    );
  if (commandId === "paragraph") return mapLines(unprefix);
  if (["bullet-list", "numbered-list", "quote", "task", "priority-task"].includes(commandId))
    return mapLines((line, i) => {
      const indent = /^\s*/.exec(line)?.[0] ?? "";
      const body = unprefix(line)
        .trimStart()
        .replace(/^⭐\s*/, "");
      const prefix =
        commandId === "bullet-list"
          ? "- "
          : commandId === "numbered-list"
            ? `${i + 1}. `
            : commandId === "quote"
              ? "> "
              : commandId === "priority-task"
                ? "- [ ] ⭐ "
                : "- [ ] ";
      return indent + prefix + body;
    });
  if (
    ["complete-task", "remove-task", "reopen-task", "toggle-priority", "subtask"].includes(
      commandId,
    )
  )
    return mapLines((line) => {
      if (!/^\s*[-+*]\s+\[[ xX-]\]\s/.test(line)) return line;
      if (commandId === "subtask") return `  ${line}`;
      if (commandId === "toggle-priority")
        return line.replace(
          /^(\s*[-+*]\s+\[[ xX-]\]\s+)(⭐\s*)?/,
          (_, prefix: string, star: string | undefined) => prefix + (star ? "" : "⭐ "),
        );
      return line.replace(
        /\[[ xX-]\]/,
        commandId === "complete-task" ? "[x]" : commandId === "remove-task" ? "[-]" : "[ ]",
      );
    });
  const wrappers: Record<string, [string, string]> = {
    bold: ["**", "**"],
    italic: ["*", "*"],
    strikethrough: ["~~", "~~"],
    "inline-code": ["`", "`"],
    highlight: ["==", "=="],
    superscript: ["<sup>", "</sup>"],
    subscript: ["<sub>", "</sub>"],
  };
  const wrapper = wrappers[commandId];
  if (wrapper) {
    let [left, right] = wrapper;
    if (commandId === "inline-code" && selected.includes("`")) {
      left = right = "`".repeat(
        Math.max(...Array.from(selected.matchAll(/`+/g), (m) => m[0].length)) + 1,
      );
      if (selected.startsWith("`") || selected.endsWith("`")) {
        left += " ";
        right = ` ${right}`;
      }
    }
    if (
      selected.startsWith(left) &&
      selected.endsWith(right) &&
      selected.length >= left.length + right.length
    )
      return replace(start, end, selected.slice(left.length, -right.length));
    if (
      content.slice(Math.max(0, start - left.length), start) === left &&
      content.slice(end, end + right.length) === right
    )
      return replace(start - left.length, end + right.length, selected);
    const result = replace(start, end, left + selected + right);
    return { ...result, start: start + left.length, end: start + left.length + selected.length };
  }
  if (commandId === "clear-formatting")
    return replace(
      start,
      end,
      selected
        .replace(/(\*\*|__|~~|==)(.*?)\1/g, "$2")
        .replace(/([*_`])([^\n]+?)\1/g, "$2")
        .replace(/<\/?(?:sup|sub)>/g, ""),
    );
  if (commandId === "escape-markdown")
    return replace(start, end, selected.replace(/([\\`*_{}[\]()#+.!|>~-])/g, "\\$1"));
  if (commandId === "unlink")
    return replace(
      start,
      end,
      selected.replace(/(?<!!)\[([^\]]+)\]\([^\s)]*(?:\s+"[^"]*")?\)/g, "$1"),
    );
  if (["uppercase", "lowercase", "title-case"].includes(commandId)) {
    const text = selected || lineText;
    return replace(
      selected ? start : from,
      selected ? end : to,
      commandId === "uppercase"
        ? text.toUpperCase()
        : commandId === "lowercase"
          ? text.toLowerCase()
          : text.replace(
              /\p{L}[\p{L}\p{M}]*/gu,
              (word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase(),
            ),
    );
  }
  if (commandId === "indent" || commandId === "outdent")
    return replace(
      from,
      to,
      lineText
        .split(/\r?\n/)
        .map((line) => (commandId === "indent" ? `  ${line}` : line.replace(/^(?: {1,2}|\t)/, "")))
        .join(newline),
    );
  if (commandId === "duplicate")
    return selected
      ? replace(start, end, selected + selected)
      : replace(from, to, lineText + newline + lineText);
  if (commandId === "delete")
    return selected
      ? replace(start, end, "")
      : replace(from, Math.min(content.length, to + newline.length), "");
  if (commandId === "join-lines")
    return replace(
      from,
      to,
      lineText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .join(" "),
    );
  if (commandId === "trim-whitespace") return replace(from, to, lineText.replace(/[\t ]+$/gm, ""));
  if (commandId === "normalize-blank-lines")
    return replace(from, to, lineText.replace(/(?:\r?\n[\t ]*){3,}/g, newline + newline));
  if (["sort-lines", "reverse-lines", "deduplicate-lines"].includes(commandId)) {
    const lines = lineText.split(/\r?\n/);
    if (lines.some((_, i) => fenced.has(firstLine + i))) return unchanged;
    return replace(
      from,
      to,
      (commandId === "sort-lines"
        ? [...lines].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        : commandId === "reverse-lines"
          ? lines.reverse()
          : [...new Set(lines)]
      ).join(newline),
    );
  }
  if (commandId === "completed-last" || commandId === "sort-tasks") {
    const groups: { text: string[]; complete: boolean; indent: number }[] = [];
    for (const line of lineText.split(/\r?\n/)) {
      const match = /^(\s*)[-+*]\s+\[([ xX-])\]\s/.exec(line);
      if (!match || fenced.has(firstLine)) return unchanged;
      const indent = match[1]!.length;
      const previous = groups.at(-1);
      if (previous && indent > previous.indent) previous.text.push(line);
      else groups.push({ text: [line], complete: match[2]!.toLowerCase() === "x", indent });
    }
    return replace(
      from,
      to,
      groups
        .sort((a, b) =>
          commandId === "completed-last"
            ? Number(a.complete) - Number(b.complete)
            : unprefix(a.text[0] || "").localeCompare(unprefix(b.text[0] || ""), undefined, {
                numeric: true,
              }),
        )
        .flatMap((group) => group.text)
        .join(newline),
    );
  }
  if (["move-up", "move-down", "move-top", "move-bottom"].includes(commandId)) {
    const hasTrailing = content.slice(to, to + newline.length) === newline;
    const blockEnd = to + (hasTrailing ? newline.length : 0);
    if (commandId === "move-up" && from > 0) {
      const previousStart = content.lastIndexOf("\n", from - newline.length - 1) + 1;
      const previous = content.slice(previousStart, from - newline.length);
      const text = lineText + newline + previous;
      const result = replace(previousStart, to, text);
      return { ...result, start: previousStart, end: previousStart + lineText.length };
    }
    if (commandId === "move-down" && blockEnd < content.length) {
      const nextEndIndex = content.indexOf("\n", blockEnd);
      const nextEnd = nextEndIndex < 0 ? content.length : nextEndIndex - (newline.length - 1);
      const next = content.slice(blockEnd, nextEnd);
      const result = replace(from, nextEnd, next + newline + lineText);
      return {
        ...result,
        start: from + next.length + newline.length,
        end: from + next.length + newline.length + lineText.length,
      };
    }
    if (commandId === "move-top" && from > 0) {
      const rest = content.slice(0, from) + content.slice(blockEnd);
      const result = lineText + newline + rest;
      return {
        content:
          !content.endsWith(newline) && result.endsWith(newline)
            ? result.slice(0, -newline.length)
            : result,
        start: 0,
        end: lineText.length,
      };
    }
    if (commandId === "move-bottom" && blockEnd < content.length) {
      const rest = content.slice(0, from) + content.slice(blockEnd);
      const prefix = rest.endsWith(newline) ? rest : rest + newline;
      return {
        content: prefix + lineText + (content.endsWith(newline) ? newline : ""),
        start: prefix.length,
        end: prefix.length + lineText.length,
      };
    }
    return unchanged;
  }
  if (commandId.startsWith("table-") && commandId !== "table-of-contents")
    return editTable(commandId, content, start, end, newline);
  if (commandId === "delimited-table") {
    const rows = (selected || lineText)
      .split(/\r?\n/)
      .map((line) => line.split("\t").map((cell) => cell.replace(/\|/g, "\\|")));
    const width = Math.max(...rows.map((row) => row.length));
    const formatted = rows.map(
      (row) => `| ${Array.from({ length: width }, (_, i) => row[i] ?? "").join(" | ")} |`,
    );
    formatted.splice(1, 0, `| ${Array.from({ length: width }, () => "---").join(" | ")} |`);
    return replace(selected ? start : from, selected ? end : to, formatted.join(newline));
  }
  const date = localDate(now);
  const simple: Record<string, string> = {
    "split-line": "\n",
    "line-break": "  \n",
    "nonbreaking-space": "\u00a0",
    "source-comment": `<!-- ${selected} -->`,
    "definition-list": `${selected || "Term"}\n: Definition`,
    divider: "---",
    checklist: "- [ ] \n- [ ] \n- [ ] ",
    "due-date": `📅 ${values.date || date}`,
    "start-date": `🛫 ${values.date || date}`,
    owner: `@${values.owner || "name"}`,
    effort: `⏱ ${values.effort || "30m"}`,
    emoji: values.symbol || "✨",
    today: date,
    date: values.date || date,
    "daily-note": `[[${values.date || date}]]`,
    "date-range": `${values.from || date} – ${values.to || date}`,
    "current-time": `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    timestamp: `${date} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`,
    "note-link": `[[${values.note || selected || "Note"}]]`,
    "embed-note": `![[${values.note || selected || "Note"}]]`,
    "block-link": `[[${values.note || "Note"}#^${values.block || "block-id"}]]`,
    "heading-link": `[${values.heading || selected || "Heading"}](#${slug(values.heading || selected || "Heading")})`,
    equation: `$$\n${selected || values.equation || "E = mc^2"}\n$$`,
    flowchart: "```mermaid\nflowchart TD\n  A[Start] --> B[Finish]\n```",
    "sequence-diagram":
      "```mermaid\nsequenceDiagram\n  participant A as Client\n  participant B as Server\n  A->>B: Request\n  B-->>A: Response\n```",
    timeline:
      "```mermaid\ntimeline\n  title Project timeline\n  Phase 1 : Plan\n  Phase 2 : Build\n  Phase 3 : Review\n```",
  };
  if (commandId === "tomorrow") {
    const next = new Date(now);
    next.setDate(next.getDate() + 1);
    return insert(localDate(next));
  }
  if (commandId === "task-summary") {
    const scope = selected || content;
    const excluded = fencedLines(scope);
    const states = scope.split(/\r?\n/).flatMap((line, i) => {
      const state = /^\s*[-+*]\s+\[([ xX-])\]\s/.exec(line)?.[1];
      return !excluded.has(i) && state ? [state] : [];
    });
    const completed = states.filter((state) => state.toLowerCase() === "x").length;
    const removed = states.filter((state) => state === "-").length;
    const text = `Tasks: ${completed}/${states.length} complete · ${states.length - completed - removed} open · ${removed} removed`;
    const suffix =
      end < content.length && !content.slice(end).startsWith(newline) ? newline + newline : "";
    return replace(end, end, newline + newline + text + suffix);
  }
  if (commandId === "iso-week") {
    const day = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
    const year = day.getUTCFullYear();
    const week = Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
    return insert(`${year}-W${String(week).padStart(2, "0")}`);
  }
  if (commandId === "table") {
    const count = (value: string | undefined, fallback: number) =>
      Math.min(20, Math.max(1, Math.floor(Number(value) || fallback)));
    const columns = count(values.columns, 3);
    const rows = count(values.rows, 3);
    const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
    return insert(
      [
        row(Array.from({ length: columns }, (_, i) => `Column ${i + 1}`)),
        row(Array.from({ length: columns }, () => "---")),
        ...Array.from({ length: rows }, () => row(Array.from({ length: columns }, () => " "))),
      ].join("\n"),
      true,
    );
  }
  if (commandId === "code-block") {
    const fence = "`".repeat(
      Math.max(3, ...Array.from(selected.matchAll(/`+/g), (m) => m[0].length + 1)),
    );
    return insert(
      `${fence}${(values.language || "").replace(/[^\w+-]/g, "")}\n${selected}\n${fence}`,
      true,
    );
  }
  if (
    ["link", "attachment", "audio-link", "video-link", "citation", "image", "pdf-link"].includes(
      commandId,
    )
  ) {
    const label = (
      selected ||
      values.alt ||
      values.label ||
      (commandId === "image" ? "Image" : "Link")
    ).replace(/([[\]])/g, "\\$1");
    const url = (values.url || "https://").replace(/[\s<>]/g, (char) => encodeURIComponent(char));
    return insert(
      `${commandId === "image" ? "!" : ""}[${label}](<${url}${commandId === "pdf-link" ? `#page=${Math.max(1, Number(values.page) || 1)}` : ""}>)`,
    );
  }
  if (commandId === "callout")
    return insert(
      `> [!${(values.type || "note").replace(/[^a-z]/gi, "").toUpperCase()}]\n${(
        selected || "Your note"
      )
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n")}`,
      true,
    );
  if (commandId === "details")
    return insert(
      `<details>\n<summary>${(values.title || "Details").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</summary>\n\n${selected || "Content"}\n\n</details>`,
      true,
    );
  if (commandId === "footnote") {
    const base = (values.label || "note").replace(/[^\w-]/g, "") || "note";
    let label = base;
    let i = 2;
    while (content.includes(`[^${label}]`)) label = `${base}-${i++}`;
    const reference = `[^${label}]`;
    const next = content.slice(0, start) + selected + reference + content.slice(end);
    return {
      content:
        next +
        (next.endsWith(newline + newline)
          ? ""
          : next.endsWith(newline)
            ? newline
            : newline + newline) +
        `[^${label}]: ${(values.text || "Footnote text").replace(/\r?\n/g, " ")}`,
      start: start + selected.length,
      end: start + selected.length + reference.length,
    };
  }
  if (commandId === "table-of-contents") {
    const counts = new Map<string, number>();
    const headings = content.split(/\r?\n/).flatMap((line, i) => {
      const match = /^(#{1,6})\s+(.+?)(?:\s+#+)?$/.exec(line);
      if (!match || fenced.has(i)) return [];
      const text = match[2]!;
      const base = slug(text);
      const count = counts.get(base) || 0;
      counts.set(base, count + 1);
      return [
        `${"  ".repeat(match[1]!.length - 1)}- [${text}](#${base}${count ? `-${count}` : ""})`,
      ];
    });
    return headings.length ? insert(headings.join("\n"), true) : unchanged;
  }
  if (templates[commandId]) return insert(templates[commandId]!.replaceAll("{date}", date), true);
  if (simple[commandId] !== undefined)
    return insert(
      simple[commandId]!,
      [
        "divider",
        "definition-list",
        "checklist",
        "equation",
        "flowchart",
        "sequence-diagram",
        "timeline",
      ].includes(commandId),
    );
  return unchanged;
}

/** Split only unescaped pipes outside inline-code runs. */
function tableCells(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let ticks = 0;
  const source = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (char === "\\" && i + 1 < source.length) {
      cell += char + source[++i]!;
      continue;
    }
    if (char === "`") {
      let count = 1;
      while (source[i + count] === "`") count++;
      if (!ticks) ticks = count;
      else if (ticks === count) ticks = 0;
      cell += "`".repeat(count);
      i += count - 1;
      continue;
    }
    if (char === "|" && !ticks) {
      cells.push(cell.trim());
      cell = "";
    } else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

function editTable(
  id: string,
  content: string,
  start: number,
  end: number,
  newline: string,
): MarkdownCommandResult {
  const unchanged = { content, start, end };
  const all = content.split(/\r?\n/);
  const index = content.slice(0, start).split(/\r?\n/).length - 1;
  if (fencedLines(content).has(index) || !all[index]?.includes("|")) return unchanged;
  let first = index;
  let last = index;
  while (first > 0 && all[first - 1]?.trim() && all[first - 1]?.includes("|")) first--;
  while (last + 1 < all.length && all[last + 1]?.trim() && all[last + 1]?.includes("|")) last++;
  let rows = all.slice(first, last + 1).map(tableCells);
  if (rows.length < 2 || !rows[1]?.every((cell) => /^:?-{3,}:?$/.test(cell))) return unchanged;
  const width = rows[0]!.length;
  if (rows.some((row) => row.length !== width)) return unchanged;
  const lineStart = all
    .slice(0, index)
    .reduce((sum, line) => sum + line.length + newline.length, 0);
  const partial = all[index]!.slice(0, start - lineStart);
  const column = Math.min(width - 1, Math.max(0, tableCells(partial + "placeholder").length - 1));
  const rowIndex = index - first;
  if (id === "table-row-above" || id === "table-row-below")
    rows.splice(
      Math.max(2, rowIndex + (id === "table-row-below" ? 1 : 0)),
      0,
      Array.from({ length: width }, () => ""),
    );
  if (id === "table-delete-row") {
    if (rowIndex < 2) return unchanged;
    rows.splice(rowIndex, 1);
  }
  if (id === "table-column-left" || id === "table-column-right")
    rows.forEach((row, i) => {
      row.splice(column + (id === "table-column-right" ? 1 : 0), 0, i === 1 ? "---" : "");
    });
  if (id === "table-delete-column") {
    if (width <= 1) return unchanged;
    rows.forEach((row) => {
      row.splice(column, 1);
    });
  }
  if (id.startsWith("table-align-"))
    rows[1]![column] =
      id === "table-align-center" ? ":---:" : id === "table-align-right" ? "---:" : ":---";
  if (id.startsWith("table-sort-")) {
    const numeric = (text: string) =>
      text.trim() && Number.isFinite(Number(text)) ? Number(text) : Number.POSITIVE_INFINITY;
    const date = (text: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text))
        ? Date.parse(text)
        : Number.POSITIVE_INFINITY;
    const body = rows
      .slice(2)
      .sort((a, b) =>
        id === "table-sort-text"
          ? (a[column] || "").localeCompare(b[column] || "", undefined, { numeric: true })
          : id === "table-sort-number"
            ? numeric(a[column] || "") - numeric(b[column] || "")
            : date(a[column] || "") - date(b[column] || ""),
      );
    rows = [...rows.slice(0, 2), ...body];
  }
  if (id === "table-transpose") {
    const data = rows.filter((_, i) => i !== 1);
    rows = Array.from({ length: width }, (_, column) => data.map((row) => row[column] || ""));
    rows.splice(
      1,
      0,
      data.map(() => "---"),
    );
  }
  const rendered =
    id === "table-to-list"
      ? rows
          .filter((_, i) => i > 1)
          .map((row) => `- ${row.map((cell, i) => `${rows[0]![i]}: ${cell}`).join("; ")}`)
          .join(newline)
      : rows.map((row) => `| ${row.join(" | ")} |`).join(newline);
  const offset = all.slice(0, first).reduce((sum, line) => sum + line.length + newline.length, 0);
  const length = all.slice(first, last + 1).join(newline).length;
  return {
    content: content.slice(0, offset) + rendered + content.slice(offset + length),
    start: offset,
    end: offset + rendered.length,
  };
}

export function searchMarkdownCommands(
  query: string,
  entry: "slash" | "plus" | "context",
  content: string,
  start: number,
  end: number,
): MarkdownCommand[] {
  const normalized = query.replace(/^\//, "").trim().toLowerCase();
  const terms = normalized.split(/\s+/).filter(Boolean);
  const [from, to] = lineBounds(content, start, end);
  const line = content.slice(from, to);
  return MARKDOWN_COMMANDS.map((item, index) => {
    const haystack =
      `${item.title} ${item.id} ${item.category} ${item.keywords.join(" ")} ${item.description}`.toLowerCase();
    if (
      !terms.every(
        (term) => haystack.includes(term) || (item.id === "table" && /^\d+x\d+$/.test(term)),
      )
    )
      return { item, score: -Infinity };
    let score = -index / 1000;
    if (normalized && (item.id === normalized || item.keywords.includes(normalized))) score += 200;
    else if (normalized && item.title.toLowerCase().startsWith(normalized)) score += 100;
    if (entry === "plus" && item.kind === "insert") score += 30;
    if (entry === "context" && end > start && item.kind === "transform") score += 30;
    if (/^\s*[-+*]\s+\[[ xX-]\]/.test(line) && item.category === "Tasks") score += 20;
    if (line.includes("|") && item.category === "Tables") score += 15;
    if (item.unavailable) score -= 300;
    return { item, score };
  })
    .filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}
