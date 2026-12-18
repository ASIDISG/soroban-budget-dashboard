import type { ClipboardEvent } from 'react';

// Copying part of the page copies the exact numbers, not the compact ones shown. Each shown
// number carries its exact value in data-copy; table rows and cells keep their layout as tabs
// and line breaks, as a spreadsheet expects.
export function copyExactNumbers(event: ClipboardEvent<HTMLElement>): void {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
  const fragment = selection.getRangeAt(0).cloneContents();
  const numbers = fragment.querySelectorAll('[data-copy]');
  if (numbers.length === 0) return;
  numbers.forEach(element => {
    element.textContent = element.getAttribute('data-copy');
  });
  const rows = fragment.querySelectorAll('tr');
  const text = rows.length > 0
    ? [...rows].map(row => [...row.children].map(cell => cell.textContent?.trim() ?? '').join('\t')).join('\n')
    : fragment.textContent ?? '';
  event.clipboardData.setData('text/plain', text);
  event.preventDefault();
}
