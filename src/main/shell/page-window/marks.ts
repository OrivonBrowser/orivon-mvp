// Which windows are an app's second window. No Electron import, so code that only asks can be tested without it.
const pageWindows = new WeakSet<object>()

export function markPageWindow (win: object): void { pageWindows.add(win) }
export function isPageWindow (win: object): boolean { return pageWindows.has(win) }
