import { useEffect, useState } from "react";
import type { WorkspaceAsset } from "../shared/contracts";

interface MarkdownLocalImageProps {
  target: string;
  alt: string;
  nativeId?: string;
  desktopId?: string;
  documentPath?: string;
}

function localPath(target: string, documentPath: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(target.split(/[?#]/, 1)[0] ?? "");
  } catch {
    return null;
  }
  if (!path || /^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(path) || path.includes("\\")) return null;
  const segments = documentPath.split("/");
  segments.pop();
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!segments.length) return null;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join("/") || null;
}

export function MarkdownLocalImage({
  target,
  alt,
  nativeId,
  desktopId,
  documentPath,
}: MarkdownLocalImageProps) {
  const [asset, setAsset] = useState<WorkspaceAsset | null>(null);
  useEffect(() => {
    let current = true;
    setAsset(null);
    const path = nativeId ? null : localPath(target, documentPath ?? "");
    const request = nativeId
      ? window.lattice.markdownFiles?.readImage({ id: nativeId, relativePath: target })
      : desktopId && path
        ? window.lattice.localWorkspace.readAsset({ desktopId, path, scope: "desktop" })
        : undefined;
    void request?.then(
      (result) => {
        if (current && result?.mime.startsWith("image/")) setAsset(result);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [nativeId, desktopId, documentPath, target]);

  return asset ? (
    <img className="ws-markdown-local-image" src={asset.dataUrl} alt={alt} />
  ) : (
    <span className="ws-markdown-image-fallback">{alt || target}</span>
  );
}
