// Writes text to the clipboard. false when the Clipboard API is missing or refuses: an insecure
// page, a denied permission, or a browser that blocks it. The caller then offers the text to
// copy by hand.
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
