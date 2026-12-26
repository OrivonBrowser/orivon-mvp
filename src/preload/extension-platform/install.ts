// Gives an extension's pages and service workers `chrome.*`: the namespaces the main process answers, then the browser's
// own additions, then the lock. Runs in a session preload, for frames and workers alike.

/** `additions` are functions sent to the page as source text, run after the platform's own namespaces. Does nothing outside an extension's own page or worker. */
export function installExtensionApis (additions: ReadonlyArray<() => void>): void {
  void additions
  throw new Error('not built yet')
}
