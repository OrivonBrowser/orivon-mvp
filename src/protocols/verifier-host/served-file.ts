// What a read of a site's file answers beyond its bytes. A reply of the host (`protocol.ts`) and a read of code (`code-reads.ts`) both say it.

/** One file of a site as the host served it: the bytes, the path they were found at (`/index.html` for a request of `/`), and the content type when the source gave one. */
export interface ServedFile {
  readonly bytes: Uint8Array
  readonly servedPath?: string
  readonly contentType?: string
}
