import { useEffect, useState } from "react";
import type { ReadWorkspaceAssetInput, WorkspaceAsset } from "../shared/contracts";

const MAX_CACHED_BYTES = 160 * 1024 * 1024;
const cache = new Map<string, WorkspaceAsset>();
const inFlight = new Map<string, Promise<WorkspaceAsset>>();
let cachedBytes = 0;

function cacheKey(input: ReadWorkspaceAssetInput): string {
  return `${input.desktopId}\0${input.scope}\0${input.path}`;
}

function remember(key: string, asset: WorkspaceAsset): void {
  const existing = cache.get(key);
  if (existing) cachedBytes -= existing.size;
  cache.delete(key);
  cache.set(key, asset);
  cachedBytes += asset.size;
  for (const [oldKey, old] of cache) {
    if (cachedBytes <= MAX_CACHED_BYTES) break;
    cache.delete(oldKey);
    cachedBytes -= old.size;
  }
}

/** Bytes for an image or PDF, fetched once per session and shared by every card that shows it. */
export function loadWorkspaceAsset(input: ReadWorkspaceAssetInput): Promise<WorkspaceAsset> {
  const key = cacheKey(input);
  const cached = cache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const request = window.lattice.localWorkspace
    .readAsset(input)
    .then((asset) => {
      remember(key, asset);
      return asset;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

/** Drops cached bytes for a path, for example after the file was replaced on disk. */
export function forgetWorkspaceAsset(input: ReadWorkspaceAssetInput): void {
  const key = cacheKey(input);
  const existing = cache.get(key);
  if (existing) cachedBytes -= existing.size;
  cache.delete(key);
}

export function forgetAllWorkspaceAssets(): void {
  cache.clear();
  cachedBytes = 0;
}

export interface WorkspaceAssetState {
  asset: WorkspaceAsset | null;
  error: string;
  loading: boolean;
}

const publicAssetErrors = new Set([
  "Coach can show images and PDFs here.",
  "This file is too large to show inside Coach.",
  "That file is unavailable.",
  "That workspace path is not allowed.",
  "Linked workspace items are not supported.",
  "Coach could not open that local file.",
  "That preview file is unavailable.",
]);

export function assetErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return "This file could not be opened.";
  const message = error.message.split("Error: ").at(-1) ?? "";
  return publicAssetErrors.has(message) ? message : "This file could not be opened.";
}

export function useWorkspaceAsset(input: ReadWorkspaceAssetInput | null): WorkspaceAssetState {
  const key = input ? cacheKey(input) : "";
  const [state, setState] = useState<WorkspaceAssetState>(() => {
    const cached = input ? cache.get(cacheKey(input)) : null;
    return { asset: cached ?? null, error: "", loading: Boolean(input && !cached) };
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key captures every field of the input.
  useEffect(() => {
    if (!input) {
      setState({ asset: null, error: "", loading: false });
      return;
    }
    const cached = cache.get(key);
    if (cached) {
      setState({ asset: cached, error: "", loading: false });
      return;
    }
    let current = true;
    setState({ asset: null, error: "", loading: true });
    loadWorkspaceAsset(input)
      .then((asset) => {
        if (current) setState({ asset, error: "", loading: false });
      })
      .catch((error) => {
        if (current) setState({ asset: null, error: assetErrorMessage(error), loading: false });
      });
    return () => {
      current = false;
    };
  }, [key]);
  return state;
}

/** Natural pixel size of an image data URL, decoded off the DOM. */
export function measureImage(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error("The image could not be decoded."));
    image.src = dataUrl;
  });
}

export function dataUrlBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}
