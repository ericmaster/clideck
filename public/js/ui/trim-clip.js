// Spec: docs/specs/antigravity-upgrade.md — native replacement for enabled v1 Trim Clip.
import { toast } from "./toast.js";

// Spec: docs/specs/antigravity-upgrade.md
export function trimClip(text) {
  return String(text).split("\n").map((line) => line.trimEnd()).join("\n")
    .replace(/^\n+/, "").replace(/\n+$/, "");
}

// Spec: docs/specs/antigravity-upgrade.md
export async function copyTrimmedSelection(text) {
  if (!text || !text.trim()) {
    toast({ type: "warn", body: "Select text to copy & trim" });
    return false;
  }
  try {
    await navigator.clipboard.writeText(trimClip(text));
    toast({ type: "success", body: "Copied & trimmed" });
    return true;
  } catch {
    toast({ type: "error", body: "Clipboard access denied — allow it in browser site settings" });
    return false;
  }
}
