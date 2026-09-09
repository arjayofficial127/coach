export interface NumberedName {
  stem: string;
  number: number;
  extension: string;
}

const MAX_NUMBER = 999;

/** Splits "note 3.md" into stem "note", number 3 and extension ".md". */
export function splitNumberedName(name: string, kind: "file" | "folder" = "file"): NumberedName {
  const dot = kind === "file" ? name.lastIndexOf(".") : -1;
  const extension = dot > 0 ? name.slice(dot) : "";
  const base = dot > 0 ? name.slice(0, dot) : name;
  const numbered = /^(.*\S)\s+(\d{1,3})$/.exec(base);
  const parsed = Number(numbered?.[2]);
  return numbered && parsed >= 1
    ? { stem: numbered[1] as string, number: parsed, extension }
    : { stem: base, number: 0, extension };
}

/**
 * Keeps the name it was given when nothing else claims it, and otherwise takes the lowest free
 * number after its own: "note" beside note 1 and note 2 becomes "note 3", and "note 2" pasted
 * beside itself becomes "note 3". Numbers are plain — a space and a digit, no parentheses.
 */
export function nextAvailableName(
  desiredName: string,
  taken: Iterable<string>,
  kind: "file" | "folder" = "file",
): string {
  const claimed = new Set([...taken].map((name) => name.toLocaleLowerCase()));
  if (!claimed.has(desiredName.toLocaleLowerCase())) return desiredName;

  const { stem, number, extension } = splitNumberedName(desiredName, kind);
  for (let candidate = number + 1; candidate <= MAX_NUMBER; candidate += 1) {
    const name = `${stem} ${candidate}${extension}`;
    if (!claimed.has(name.toLocaleLowerCase())) return name;
  }
  throw new Error(`Too many files are already named "${stem}". Rename one, then try again.`);
}
