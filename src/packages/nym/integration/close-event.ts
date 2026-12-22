/** A `CloseEvent`, made by hand where the runtime has none. */
export function closeEvent (code: number, reason: string, wasClean: boolean): Event {
  return typeof CloseEvent === 'function' ? new CloseEvent('close', { code, reason, wasClean }) : Object.assign(new Event('close'), { code, reason, wasClean })
}
