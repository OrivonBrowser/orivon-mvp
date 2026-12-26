// Which of an extension's pages its manifest declares as sandboxed.

/** Whether `url` is one of `pages`, a manifest's `sandbox.pages`. */
export function isSandboxPageUrl (pages: readonly string[] | undefined, url: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!Array.isArray(pages) || pages.length === 0) return false
  const path = decodedPath(url)
  if (path === undefined) return false
  // Windows and macOS serve the file whatever the case of the address.
  const folded = platform === 'win32' || platform === 'darwin'
    ? (text: string): string => text.toLowerCase()
    : (text: string): string => text
  const wanted = folded(oneSlash(path))
  return pages.some((page: unknown) => typeof page === 'string' && matches(folded(oneSlash(page)), wanted))
}

function decodedPath (url: string): string | undefined {
  try {
    return decodeURIComponent(new URL(url).pathname)
  } catch {
    return undefined
  }
}

/** Every run of separators reads as one `/`, and the leading one goes: the file served is the same for each spelling. */
function oneSlash (path: string): string {
  return path.replace(/[/\\]+/g, '/').replace(/^\//, '')
}

/** `*` matches any run. No regular expression and no backtracking: an extension writes the pattern. */
function matches (pattern: string, text: string): boolean {
  const parts = pattern.split('*')
  if (parts.length === 1) return pattern === text
  const head = parts[0] ?? ''
  const tail = parts[parts.length - 1] ?? ''
  if (text.length < head.length + tail.length || !text.startsWith(head) || !text.endsWith(tail)) return false
  const end = text.length - tail.length
  let from = head.length
  for (const part of parts.slice(1, -1)) {
    const at = text.indexOf(part, from)
    if (at < 0 || at + part.length > end) return false
    from = at + part.length
  }
  return true
}
