/** Selector for elements Tab can reach inside the conversation preview dialog. */
export const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Where Tab should go to stay inside a dialog. Wraps from the last focusable item to the first (and the reverse
 * with Shift); if focus has somehow left the dialog, pulls it back to the first (or last) item. Returns null
 * when the browser's default move already stays inside, e.g. from the focused heading to the next control.
 */
export function focusTrapTarget<T>(
  items: readonly T[],
  active: unknown,
  shiftKey: boolean,
  activeIsInDialog: boolean,
): T | null {
  if (items.length === 0) return null
  const first = items[0]
  const last = items[items.length - 1]
  if (!activeIsInDialog) return shiftKey ? last : first
  if (shiftKey) return active === first ? last : null
  return active === last ? first : null
}
