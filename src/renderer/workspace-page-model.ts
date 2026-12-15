export interface NotePage {
  prefix: string;
  body: string;
}

const leadingNoteHeading = /^(?:[\t ]*\r?\n)*#[\t ]+([^\r\n]+)(?:\r?\n|$)(?:[\t ]*\r?\n)*/;
const inboxCapture = /^coach_type:\s*["']?inbox-item["']?\s*$/m;

function noteMetadata(source: string) {
  return /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(source)?.[0] ?? "";
}

function titleOnlyParagraph(source: string, title: string) {
  const paragraph = /^([^\r\n]+)(?:\r?\n[\t ]*\r?\n|\s*$)/.exec(source);
  return paragraph?.[1]?.trim() === title ? paragraph : null;
}

export function noteViewLayout(source: string) {
  const metadata = noteMetadata(source);
  const viewStart = metadata.length;
  if (!inboxCapture.test(metadata)) return { viewStart };

  const heading = leadingNoteHeading.exec(source.slice(viewStart));
  if (!heading?.[1]) return { viewStart };
  const start = viewStart + heading[0].length;
  const duplicate = titleOnlyParagraph(source.slice(start), heading[1].trim());
  if (!duplicate?.[1]) return { viewStart };

  return {
    viewStart,
    hiddenViewLines: new Set([source.slice(viewStart, start).split("\n").length - 1]),
    hiddenSourceRange: { start, end: start + duplicate[1].length },
  };
}

export function addNoteHeading(source: string, title: string) {
  const metadata = noteMetadata(source);
  const newline = /\r\n|\n/.exec(source)?.[0] ?? "\n";
  const escaped = title.trim().replace(/[\\`*_[\]<>#~&]/g, "\\$&");
  const separator = metadata && !metadata.endsWith("\n") ? newline : "";
  const prefix = `${metadata}${separator}# ${escaped}${newline}${newline}`;
  return { content: prefix + source.slice(metadata.length), bodyStart: prefix.length };
}

// A reversible view over the source, not a Markdown serializer. The prefix remains
// byte-for-byte intact, including frontmatter, line endings and generated headings.
export function notePage(source: string, title: string): NotePage {
  const metadata = noteMetadata(source);
  let offset = metadata.length;
  const heading = leadingNoteHeading.exec(source.slice(offset));
  if (heading?.[1]?.trim() === title) {
    offset += heading[0].length;
    // Only generated Inbox captures get a collapsed title-only first paragraph.
    // Ordinary prose, repeated sentences and user-authored notes are never deduped.
    if (inboxCapture.test(metadata)) {
      const paragraph = titleOnlyParagraph(source.slice(offset), title);
      if (paragraph) offset += paragraph[0].length;
    }
  }
  return { prefix: source.slice(0, offset), body: source.slice(offset) };
}

export function writeNotePage(page: NotePage, body: string): string {
  if (body === page.body) return page.prefix + page.body;
  const newline = page.prefix.includes("\r\n") ? "\r\n" : "\n";
  const separator = page.prefix && !/\r?\n$/.test(page.prefix) && body ? newline + newline : "";
  return page.prefix + separator + body;
}
