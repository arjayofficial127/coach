# Unified Markdown commands

The `/`, `+`, and right-click entry points use one searchable catalog in View and Code modes. Normal `/` opens at an empty block prefix; Ctrl+/ opens explicitly anywhere. Paths and fenced code retain ordinary slashes.

Use arrows to choose, Enter or Apply to execute, and Escape to dismiss (restoring literal `/query` when opened by typing). The bar includes categories, pinned commands, recent commands, parameter fields, preview, and explicit availability reasons. Pins and recent commands are local to this browser profile.

`+` ranks insertion commands first. Basic headings, lists, quotes, and tasks create a new block before the target; slash and context commands transform the current block. Right-click preserves a text selection. Commands participate in an editor-local undo/redo history; saved version history remains separate. View selections spanning multiple lines open Code mode for precise selection. Advanced Markdown syntax remains editable source when a rich renderer is unavailable.

## Catalog

172 entries: 124 source/selection operations, 11 host actions, and 37 explicitly unavailable integrations. Host actions depend on their editor context (for example, connections). Unavailable features are visible but cannot be applied.

### Editing

| Command | Behavior / availability |
| --- | --- |
| Split line at caret | Insert a new line at the current caret. |
| Indent | Indent in the selection, or the current line when nothing is selected. |
| Outdent | Outdent in the selection, or the current line when nothing is selected. |
| Move up | Move up in the selection, or the current line when nothing is selected. |
| Move down | Move down in the selection, or the current line when nothing is selected. |
| Move to top | Move to top in the selection, or the current line when nothing is selected. |
| Move to bottom | Move to bottom in the selection, or the current line when nothing is selected. |
| Duplicate | Duplicate in the selection, or the current line when nothing is selected. |
| Delete | Delete in the selection, or the current line when nothing is selected. |
| Join lines | Join lines in the selection, or the current line when nothing is selected. |
| Sort lines | Sort lines in the selection, or the current line when nothing is selected. |
| Reverse lines | Reverse lines in the selection, or the current line when nothing is selected. |
| Remove duplicate lines | Remove duplicate lines in the selection, or the current line when nothing is selected. |
| UPPERCASE | UPPERCASE in the selection, or the current line when nothing is selected. |
| lowercase | lowercase in the selection, or the current line when nothing is selected. |
| Title Case | Title Case in the selection, or the current line when nothing is selected. |
| Trim trailing whitespace | Trim trailing whitespace in the selection, or the current line when nothing is selected. |
| Normalize blank lines | Normalize blank lines in the selection, or the current line when nothing is selected. |
| Move to another section | Unavailable: This command needs an editor integration that is not available yet. |
| Extract selection to note | Unavailable: This command needs an editor integration that is not available yet. |
| Find and replace | Unavailable: This command needs an editor integration that is not available yet. |

### Tasks

| Command | Behavior / availability |
| --- | --- |
| Sort tasks by label | Sort selected parent tasks alphabetically with their subtasks attached. |
| Insert task progress summary | Append a snapshot of task counts for the selection or document. |
| Task | Turn selected lines into unchecked tasks. |
| Checklist | Insert three unchecked tasks. |
| Priority task | Turn selected lines into starred tasks. |
| Complete tasks | Mark selected task lines complete. |
| Remove tasks | Mark selected task lines removed with a dash. |
| Reopen tasks | Mark selected task lines unchecked. |
| Toggle priority | Toggle stars on selected task lines. |
| Subtask | Indent selected task lines one level. |
| Due date | Insert a plain-text due-date marker; this does not schedule a reminder. |
| Start date | Insert a plain-text start-date marker. |
| Owner label | Insert an @owner label. |
| Effort estimate | Insert a plain-text effort estimate. |
| Move completed tasks below | Reorder a selection containing only task lines; keep each task's subtasks attached. |
| Recurring task | Unavailable: This command needs an editor integration that is not available yet. |
| Reminder | Unavailable: This command needs an editor integration that is not available yet. |
| Carry unfinished tasks forward | Unavailable: This command needs an editor integration that is not available yet. |
| Live task progress | Unavailable: This command needs an editor integration that is not available yet. |
| Filter tasks | Unavailable: This command needs an editor integration that is not available yet. |

### Code

| Command | Behavior / availability |
| --- | --- |
| Set code block language | Change the language of the fenced code block at the caret. |
| Format code language | Unavailable: This command needs an editor integration that is not available yet. |

### Tables

| Command | Behavior / availability |
| --- | --- |
| Sort table by text | Sort body rows by the column at the caret. |
| Sort table by number | Sort body rows numerically by the column at the caret; nonnumeric cells stay last. |
| Sort table by ISO date | Sort body rows by YYYY-MM-DD values in the current column; other cells stay last. |
| Transpose table | Swap table rows and columns, using the first resulting row as the header. |
| Insert table row above | Insert table row above in the Markdown table at the caret. |
| Insert table row below | Insert table row below in the Markdown table at the caret. |
| Delete table row | Delete table row in the Markdown table at the caret. |
| Insert table column left | Insert table column left in the Markdown table at the caret. |
| Insert table column right | Insert table column right in the Markdown table at the caret. |
| Delete table column | Delete table column in the Markdown table at the caret. |
| Align table column left | Align table column left in the Markdown table at the caret. |
| Align table column center | Align table column center in the Markdown table at the caret. |
| Align table column right | Align table column right in the Markdown table at the caret. |
| Format table source | Format table source in the Markdown table at the caret. |
| Convert table to list | Convert table to list in the Markdown table at the caret. |
| Pasted text to table | Convert selected tab-separated lines into a Markdown table. |

### Writing

| Command | Behavior / availability |
| --- | --- |
| Paragraph | Turn the current lines into plain paragraphs. |
| Heading 1 | Turn the current lines into level 1 headings. |
| Heading 2 | Turn the current lines into level 2 headings. |
| Heading 3 | Turn the current lines into level 3 headings. |
| Heading 4 | Turn the current lines into level 4 headings. |
| Heading 5 | Turn the current lines into level 5 headings. |
| Heading 6 | Turn the current lines into level 6 headings. |
| Bullet list | Turn selected lines into bullet items. |
| Numbered list | Number the selected lines. |
| Quote | Turn selected lines into a blockquote. |
| Line break | Insert a Markdown hard line break. |
| Nonbreaking space | Insert a nonbreaking space. |
| Source comment | Wrap selected text in an HTML source comment. |
| Definition list | Insert a term and definition (renderer support varies). |
| Emoji or symbol | Insert an emoji or symbol. |

### Formatting

| Command | Behavior / availability |
| --- | --- |
| Bold | Apply or remove bold around the selection. |
| Italic | Apply or remove italic around the selection. |
| Strikethrough | Apply or remove strikethrough around the selection. |
| Inline code | Apply or remove inline code around the selection. |
| Highlight | Apply or remove highlight around the selection. |
| Superscript | Apply or remove superscript around the selection. |
| Subscript | Apply or remove subscript around the selection. |
| Clear formatting | Remove common inline Markdown markers from selected text. |
| Escape Markdown | Escape Markdown punctuation in selected text. |

### Blocks

| Command | Behavior / availability |
| --- | --- |
| Divider | Insert a horizontal rule. |
| Table | Insert a Markdown table. |
| Code block | Wrap selected text in a fenced code block. |
| Embed note | Insert Obsidian note embed syntax. |
| Callout | Insert an Obsidian-style callout. |
| Collapsible section | Insert an HTML details section; source fallback depends on the renderer. |
| Equation | Insert a display-math source block. |
| Table of contents | Insert links to Markdown headings outside fenced code. |
| Embed board | Unavailable: This command needs an editor integration that is not available yet. |

### Links

| Command | Behavior / availability |
| --- | --- |
| Web link | Insert a link around selected text. |
| Note link | Insert an Obsidian-style wiki link. |
| Footnote | Insert a reference and matching definition. |
| Heading link | Insert a local heading link. |
| Block link | Insert an Obsidian block reference. |
| Unlink | Remove simple Markdown links while preserving their labels. |
| Source citation | Insert a Markdown source link. |
| Rich bookmark | Unavailable: This command needs an editor integration that is not available yet. |
| Create linked note | Unavailable: This command needs an editor integration that is not available yet. |
| Check local note links | Unavailable: This command needs an editor integration that is not available yet. |

### Media

| Command | Behavior / availability |
| --- | --- |
| Image | Insert an image using its URL or relative path. |
| Attachment link | Link an existing file by its relative path. |
| Audio link | Insert a Markdown link to an audio file. |
| Video link | Insert a Markdown link to a video file. |
| PDF page reference | Insert a PDF link with a page fragment. |

### Diagrams

| Command | Behavior / availability |
| --- | --- |
| Flowchart | Insert an editable Mermaid flowchart source block. |
| Sequence diagram | Insert an editable Mermaid sequence diagram source block. |
| Timeline | Insert an editable Mermaid timeline source block. |

### Dates

| Command | Behavior / availability |
| --- | --- |
| Today | Insert today using your local date and time. |
| Tomorrow | Insert tomorrow using your local date and time. |
| Current time | Insert current time using your local date and time. |
| Timestamp | Insert timestamp using your local date and time. |
| ISO week | Insert iso week using your local date and time. |
| Date picker | Insert a date in YYYY-MM-DD format. |
| Date range | Insert a start and end date. |
| Daily-note link | Insert a wiki link for a date. |
| Natural-language date | Unavailable: This command needs an editor integration that is not available yet. |

### Templates

| Command | Behavior / availability |
| --- | --- |
| Daily plan | Insert a daily plan template. |
| Meeting notes | Insert a meeting notes template. |
| Weekly review | Insert a weekly review template. |
| Project brief | Insert a project brief template. |
| Decision record | Insert a decision record template. |
| Journal | Insert a journal template. |
| Research notes | Insert a research notes template. |
| Stand-up | Insert a stand-up template. |
| Call log | Insert a call log template. |
| One-on-one | Insert a one-on-one template. |
| Retrospective | Insert a retrospective template. |
| Bug report | Insert a bug report template. |
| Reading notes | Insert a reading notes template. |
| Personal templates | Unavailable: This command needs an editor integration that is not available yet. |
| Save selection as template | Unavailable: This command needs an editor integration that is not available yet. |
| Manage templates | Unavailable: This command needs an editor integration that is not available yet. |

### Selection

| Command | Behavior / availability |
| --- | --- |
| Select line | Select line without changing the document. |
| Select block | Select block without changing the document. |
| Select section | Select section without changing the document. |
| Select all | Select all without changing the document. |
| Select above | Select above without changing the document. |
| Select below | Select below without changing the document. |

### Document

| Command | Behavior / availability |
| --- | --- |
| Undo | Undo using the editor. |
| Redo | Redo using the editor. |
| Copy Markdown | Copy Markdown using the editor. |
| Copy plain text | Copy plain text using the editor. |
| Paste plain text | Paste plain text using the editor. |
| Switch View / Code | Switch View / Code using the editor. |
| Version history | Version history using the editor. |
| Connections and backlinks | Connections and backlinks using the editor. |
| Rename note | Rename note using the editor. |
| Word count | Word count using the editor. |
| Go to source line | Go to source line using the editor. |
| Edit frontmatter properties | Unavailable: This command needs an editor integration that is not available yet. |
| Manage tags | Unavailable: This command needs an editor integration that is not available yet. |
| Export document | Unavailable: This command needs an editor integration that is not available yet. |
| Fold section | Unavailable: This command needs an editor integration that is not available yet. |
| Focus section | Unavailable: This command needs an editor integration that is not available yet. |
| Workspace search | Unavailable: This command needs an editor integration that is not available yet. |

### AI

| Command | Behavior / availability |
| --- | --- |
| Rewrite | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Summarize | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Extract action items | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Fix spelling and grammar | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Translate | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Continue writing | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Explain selection | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Ask about this note | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Change tone | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Shorten or expand | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Organize rough notes | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Draft meeting agenda | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Review clarity | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |
| Choose AI context | Unavailable: AI provider and preview-before-apply integration are not connected. No note content is sent. |

## Verification

- `vitest run`: engine, source targeting, existing editor and repository regression tests.
- `tsc --noEmit` and production build.
- `node scripts/verify-markdown-commands.mjs`: isolated real Electron/Chromium DOM interaction smoke using the production editor components. This does not replace a packaged-app save/reopen test.

Service-dependent AI, reminders, rich embeds, and external integrations are not silently simulated. They require their own implementation and authorization.

