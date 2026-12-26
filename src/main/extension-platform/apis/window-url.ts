// The addresses `chrome.windows.create` is given: resolved against the extension, refused before any window opens.

/** Throws `Invalid URL` for what cannot be parsed and for the addresses no extension may open. */
function openedUrl (url: unknown, base: string): string {
  let resolved: URL
  try {
    if (typeof url !== 'string') throw new TypeError('not a string')
    resolved = new URL(url, base)
  } catch {
    throw new Error('Invalid URL')
  }
  if (resolved.protocol === 'chrome:' || resolved.protocol === 'javascript:') throw new Error('Invalid URL')
  return resolved.href
}

/** One address or a list of them, keeping the shape it came in; an empty one in a list is none. */
export function openedUrls (url: unknown, base: string): string | string[] {
  return Array.isArray(url) ? url.filter((one: unknown) => one !== '').map((one: unknown) => openedUrl(one, base)) : openedUrl(url, base)
}
