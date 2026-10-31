// The files of a Web3site that carries a browser extension: a page, its manifest declaring one `extension` integration, and the
// package it points at. The spec builds the package (it holds the developer key) and hands the bytes in, so one site can be built
// at several versions, or declare a hash other than the bytes it serves.
import { createHash } from 'node:crypto'

/** The SHA-256 of `bytes` as the declaration writes it. */
export const sha256Of = (bytes) => createHash('sha256').update(bytes).digest('hex')

/**
 * @param {{ version?: string, crx: Uint8Array, crxPath?: string, id?: string, name?: string, declaredHash?: string, declare?: boolean }} options
 *   `crx`: the package the site serves at `crxPath`; `declaredHash`: what the declaration pins, by default the hash of `crx`;
 *   `declare`: false builds a version of the site that declares no extension
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function extensionCarrierFiles (options) {
  const { version = '1.0.0', crx, crxPath = 'blocker.crx', id = 'blocker', name = 'Carried blocker', declaredHash = sha256Of(crx), declare = true } = options
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>Extension carrier</title><body>Extension carrier ${version}</body>`,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'carrier.site.example',
      name: 'Extension carrier',
      version,
      entry: 'index.html',
      assets: declare ? [crxPath] : [],
      capabilities: {},
      integrations: declare ? [{ type: 'extension', id, name, crx: crxPath, hash: declaredHash }] : []
    }),
    ...(declare ? { [crxPath]: crx } : {})
  }
}
