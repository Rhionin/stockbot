/** Copies text when the browser exposes the clipboard; it does not on plain-HTTP pages. */
export function copyTextIfSupported(text: string): void {
  const clipboard = (navigator as { clipboard?: Clipboard }).clipboard;
  void clipboard?.writeText(text);
}
