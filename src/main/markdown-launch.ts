import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMarkdownPath } from "./markdown-files";

export interface MarkdownLaunch {
  requested: boolean;
  paths: string[];
}

export function markdownLaunchFromArguments(
  argv: readonly string[],
  directory: string,
): MarkdownLaunch {
  const paths = new Set<string>();
  let requested = false;
  let positionalOnly = false;
  for (let index = 1; index < argv.length; index++) {
    const value = argv[index];
    if (!value) continue;
    if (!positionalOnly && value === "--") {
      positionalOnly = true;
      continue;
    }
    if (!positionalOnly && value === "--markdown-editor") {
      requested = true;
      continue;
    }
    if (!positionalOnly && value === "--open-url") {
      index++;
      continue;
    }
    if (!positionalOnly && value.startsWith("-")) continue;
    let filename: string;
    try {
      if (/^file:/i.test(value)) filename = fileURLToPath(value);
      else if (/^[a-z][\w+.-]*:\/\//i.test(value)) continue;
      else filename = path.resolve(directory, value);
    } catch {
      continue;
    }
    if (isMarkdownPath(filename)) paths.add(filename);
  }
  return { requested: requested || paths.size > 0, paths: [...paths] };
}

export function forwardedMarkdownLaunch(data: unknown): MarkdownLaunch | null {
  if (!data || typeof data !== "object" || !("markdown" in data)) return null;
  const launch = data.markdown;
  if (!launch || typeof launch !== "object" || !("requested" in launch) || !launch.requested) {
    return null;
  }
  if (!("paths" in launch) || !Array.isArray(launch.paths)) return null;
  const paths = launch.paths.filter(
    (item): item is string =>
      typeof item === "string" && path.isAbsolute(item) && isMarkdownPath(item),
  );
  return { requested: true, paths: [...new Set(paths)] };
}

export class MarkdownLaunchInbox {
  private pending: MarkdownLaunch = { requested: false, paths: [] };

  enqueue(launch: MarkdownLaunch): void {
    if (!launch.requested) return;
    this.pending = {
      requested: true,
      paths: [...new Set([...this.pending.paths, ...launch.paths])],
    };
  }

  take(): MarkdownLaunch {
    const pending = this.pending;
    this.pending = { requested: false, paths: [] };
    return pending;
  }
}
