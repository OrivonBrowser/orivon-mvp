// What a read of a site's file answers beyond its bytes: `readSiteFile` (`code-reads.ts`) says it.

/** One file of a site as the host served it: the bytes, and the content type when the source gave one. */
export interface ServedFile {
  readonly bytes: Uint8Array
  readonly contentType?: string
}
