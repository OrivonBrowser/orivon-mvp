/** The last script in the page: takes the setup's globals away, then locks `chrome`. */
export function closeWorld (): void {
  const g = globalThis as any
  const manifest = g.__crx?.manifest as { devtools_page?: unknown } | undefined
  for (const name of ['__crx', '__crxBridge']) {
    try {
      delete g[name]
    } catch {
      // The bridge may not be deletable; nothing rests on its being gone.
    }
  }
  const chrome = g.chrome
  if (typeof chrome !== 'object' || chrome === null) return

  // An extension may reach the same namespaces as `browser.*`.
  const browser = g.browser
  if (typeof browser === 'object' && browser !== null && browser !== chrome) {
    for (const name of Object.getOwnPropertyNames(chrome)) {
      try {
        if (browser[name] === chrome[name]) continue
        Reflect.defineProperty(browser, name, { value: chrome[name], enumerable: false, configurable: true, writable: true })
      } catch {
        // This member keeps what `browser` had.
      }
    }
  }

  // Locked: a page that hardens its own globals must not be able to swap `chrome` out from under the extension.
  if (Object.getOwnPropertyDescriptor(g, 'chrome')?.configurable === true) {
    // orivon:locked-global -- an extension's own page only; a hardening script there must not replace chrome
    Object.defineProperty(g, 'chrome', { value: chrome, writable: false, configurable: false })
  }

  // The devtools page stays open: the browser attaches `chrome.devtools` to it later.
  const devtools = manifest?.devtools_page
  if (typeof devtools === 'string') {
    let path: string = g.location?.pathname ?? ''
    try {
      path = decodeURI(path)
    } catch {
      // Compared as written.
    }
    if (path === '/' + (devtools.split(/[?#]/)[0] as string).replace(/^(?:\.?\/)+/, '')) return
  }
  Object.freeze(chrome)
}
