// A folder the person chose, read into what the install is handed: its real path, the origin it is served at, its files and the bundle hash its listed files give.
// Everything that can be wrong with the folder is answered here, in words for the developer who made it, before the install is asked anything.
import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import type { Manifest } from '../../contracts/index.js'
import { slugOf, unpackedOrigin } from '../../integrations/unpacked-origin.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import { readFolderFiles } from './folder-files.js'

export type FolderRead =
  | {
    readonly ok: true
    /** The folder's real path: what its origin is made from, so a folder that moves is a new one. */
    readonly path: string
    readonly origin: string
    /** Every file the folder holds that is not hidden, by canonical path. */
    readonly files: ReadonlyMap<string, Uint8Array>
    readonly manifest: Manifest
    /** The hash of the files the manifest lists, which is the hash the install pins when it pins the folder. */
    readonly bundleHash: string
  }
  /** `missing` is set when the folder is not there at all; `path` and `origin` are set once the folder's real path resolved, so a refusal can still be kept for the folder. */
  | { readonly ok: false, readonly reason: string, readonly missing?: true, readonly path?: string, readonly origin?: string }

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export async function readFolder (folderPath: string): Promise<FolderRead> {
  let path: string
  try {
    path = await realpath(folderPath)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { ok: false, reason: 'the folder is not there', missing: true } : { ok: false, reason: 'the folder could not be read' }
  }
  const origin = unpackedOrigin(slugOf(path, sha256(path)))
  const read = await readFolderFiles(path)
  if ('refused' in read) return { ok: false, reason: read.refused, path, origin }
  const listed = await listedFiles(origin, read.files)
  if (!listed.ok) return { ok: false, reason: listed.reason, path, origin }
  return { ok: true, path, origin, files: read.files, manifest: listed.manifest, bundleHash: listed.bundleHash }
}
