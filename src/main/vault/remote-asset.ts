import { net } from "electron";
import type { RemoteAsset } from "./canvas-assets";

const FETCH_TIMEOUT_MS = 20_000;

/**
 * Downloads one HTTPS image or PDF for a board. The response is read in chunks and abandoned the
 * moment it passes the byte cap, so a hostile or merely huge address cannot fill memory first.
 */
export async function fetchRemoteAsset(url: string, maxBytes: number): Promise<RemoteAsset> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password)
    throw new Error("Only HTTPS images can be saved to a board.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await net.fetch(parsed.href, {
      signal: controller.signal,
      redirect: "follow",
      headers: { Accept: "image/*,application/pdf;q=0.9,*/*;q=0.1" },
    });
    if (!response.ok)
      throw new Error(`The image could not be downloaded (HTTP ${response.status}).`);
    const finalUrl = response.url || parsed.href;
    if (!finalUrl.startsWith("https://"))
      throw new Error("The image redirected to an address Coach does not fetch.");
    const mime = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
    if (!mime.startsWith("image/") && mime !== "application/pdf")
      throw new Error("That address is not an image or PDF.");
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes)
      throw new Error("That image is too large for a board.");
    if (!response.body) throw new Error("The image could not be downloaded.");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("That image is too large for a board.");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes, mime, finalUrl };
  } catch (error) {
    if ((error as Error).name === "AbortError")
      throw new Error("The image took too long to download.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
