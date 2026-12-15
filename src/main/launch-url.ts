import { isAllowedRemoteNavigation } from "./policies/navigation";

/** An explicit launch destination, never a search query or executable URI. */
export function validatedLaunchUrl(value: string | undefined): string | null {
  if (!value || value.length > 8192) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.protocol !== "https:") return null;
    return isAllowedRemoteNavigation(url.href) ? url.href : null;
  } catch {
    return null;
  }
}

export function launchUrlFromArguments(argv: readonly string[]): string | null {
  const index = argv.indexOf("--open-url");
  return index < 0 ? null : validatedLaunchUrl(argv[index + 1]);
}

export const OPEN_TODAY_ARGUMENT = "--open-today";

/** The Coach Notes shortcut opens the Today page instead of a website. */
export function launchTodayFromArguments(argv: readonly string[]): boolean {
  return argv.includes(OPEN_TODAY_ARGUMENT);
}

export function forwardedLaunchToday(data: unknown): boolean {
  return Boolean(
    data && typeof data === "object" && "launchToday" in data && data.launchToday === true,
  );
}

/** Coalesce repeated shortcut clicks while the trusted shell restores its session. */
export class LaunchUrlInbox {
  private pending: string | null = null;

  enqueue(url: string): void {
    const validated = validatedLaunchUrl(url);
    if (validated) this.pending = validated;
  }

  take(): string | null {
    const url = this.pending;
    this.pending = null;
    return url;
  }
}

export function forwardedLaunchUrl(data: unknown): string | null {
  if (!data || typeof data !== "object" || !("launchUrl" in data)) return null;
  return typeof data.launchUrl === "string" ? validatedLaunchUrl(data.launchUrl) : null;
}
