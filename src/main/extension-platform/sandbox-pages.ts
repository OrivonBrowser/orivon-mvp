// Which of an extension's pages its manifest declares as sandboxed.

/** Whether `url` is one of `pages`, a manifest's `sandbox.pages`. */
export function isSandboxPageUrl (pages: readonly string[] | undefined, url: string, platform: NodeJS.Platform = process.platform): boolean {
  void pages; void url; void platform
  throw new Error('not built yet')
}
