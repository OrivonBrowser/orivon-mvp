// Which of an extension's pages its manifest declares as sandboxed.
import { wildcardMatches } from './wildcard.js'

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
  return pages.some((page: unknown) => typeof page === 'string' && wildcardMatches(folded(oneSlash(page)), wanted))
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
