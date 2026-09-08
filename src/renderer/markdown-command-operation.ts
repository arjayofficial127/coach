import { runMarkdownCommand } from "./markdown-commands";

/** + creates basic blocks before the target; slash/context transform the current block. */
export function executeMarkdownCommand(
  id: string,
  request: { content: string; start: number; end: number; entry: string; timestamp?: number },
  values: Record<string, string>,
) {
  let { content, start, end } = request;
  if (
    request.entry === "plus" &&
    /^(heading-[1-6]|paragraph|bullet-list|numbered-list|quote|task|priority-task)$/.test(id)
  ) {
    const newline = content.includes("\r\n") ? "\r\n" : "\n";
    start = start === 0 ? 0 : content.lastIndexOf("\n", start - 1) + 1;
    content = content.slice(0, start) + newline + content.slice(start);
    end = start;
  }
  return runMarkdownCommand(
    id,
    content,
    start,
    end,
    values,
    request.timestamp === undefined ? undefined : new Date(request.timestamp),
  );
}
