// Orivon patch (UPSTREAM.md patch 87): the address of the document a page holds. `getURL()` can read a navigation still
// in flight, and the active history entry is already the one a step back or forward is on its way to.

/** Undefined before the first document, and once the renderer is gone: Electron then throws for a read of the frame. */
export function committedUrl(contents: { readonly mainFrame?: { readonly url: string } | null }): string | undefined {
  try {
    return contents.mainFrame?.url || undefined
  } catch {
    return undefined
  }
}
