import type { IBufferLine, Terminal } from "@xterm/xterm";

function hasNonDimText(line: IBufferLine, startCol: number): boolean {
  for (let col = startCol; col < line.length; col++) {
    const cell = line.getCell(col);
    if (!cell) break;
    const ch = cell.getChars();
    if (!ch || !ch.trim()) continue;
    // Codex renders SGR 2 (dim) placeholder text right of the cursor when the composer is empty.
    if (cell.isDim() === 0) return true;
  }
  return false;
}

/** Only recognize an empty prompt at the live cursor, never a prompt in scrollback. */
export function reviewComposerEmpty(term: Pick<Terminal, "buffer">): boolean {
  const buffer = term.buffer.active;
  const row = buffer.baseY + buffer.cursorY;
  const line = buffer.getLine(row);
  if (!line || line.isWrapped) return false;
  const before = line.translateToString(false, 0, buffer.cursorX);
  if (!/^\s*[›❯>]\s*$/.test(before)) return false;
  if (hasNonDimText(line, buffer.cursorX)) return false;
  // Inspect the whole remaining composer, including blank lines before a draft.
  for (let y = row + 1; y < buffer.length; y++) {
    const next = buffer.getLine(y);
    if (!next) break;
    if (next.isWrapped) return false;
    const text = next.translateToString(true);
    if (!text.trim()) continue;
    if (/^[\s─━╰╯└┘]+$/.test(text)) return true;
    // Codex's footer / status line sits below its borderless composer.
    if (/^\s*\? for shortcuts(?:\s+.*)?$/.test(text)) return true;
    if (/^\s*(?:gpt-|o[134]-|codex\b).*(?:·|%|\bleft\b)/i.test(text)) return true;
    if (!hasNonDimText(next, 0)) return true;
    return false;
  }
  return true;
}
