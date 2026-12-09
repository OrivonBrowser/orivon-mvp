// The check the Swarm package makes of the files a site handed over, before anything is sent: the rules the browser's check before publishing applies (secrets, the
// position and details inside photos, source maps, the other servers a page loads from), read over the archive's files in memory. The package decides what a finding means for
// its own upload: a file it can name is told to the site as a path to leave out, a finding with no file of its own as the kind. There is no sheet to the person here: nothing a
// finding blocks is published, and the asker is told what to change.

import { scanContent } from '../../../main/publish-scan/walk.js'
import type { FileAnswer, FolderAnswer, FolderListing, ScanSource } from '../../../main/publish-scan/types.js'
import type { TarFile } from '../../../protocols/swarm-node/site-tar.js'
import type { NotUploaded } from './ports.js'

const MAX_VERDICT_PATHS = 100
const MAX_VERDICT_PATH = 1024
const MAX_KINDS = 8

/** The files as a folder a scan reads: each folder lists the names under it, a file its size. */
export function scanSourceOf (files: readonly TarFile[]): ScanSource {
  const folders = new Map<string, Map<string, FolderListing>>([['', new Map()]])
  const bytes = new Map<string, Uint8Array>()
  for (const file of files) {
    bytes.set(file.path, file.bytes)
    const parts = file.path.split('/')
    for (let at = 0; at < parts.length; at++) {
      const parent = parts.slice(0, at).join('/')
      const full = parts.slice(0, at + 1).join('/')
      const kind = at === parts.length - 1 ? 'file' : 'folder'
      if (kind === 'folder' && !folders.has(full)) folders.set(full, new Map())
      folders.get(parent)?.set(parts[at] as string, { name: parts[at] as string, kind, size: kind === 'file' ? file.bytes.length : 0 })
    }
  }
  return {
    folder: async (path): Promise<FolderAnswer> => {
      const listed = folders.get(path)
      return listed === undefined ? { ok: false, failure: 'not-found' } : { ok: true, kind: 'folder', entries: [...listed.values()], more: false }
    },
    file: async (path): Promise<FileAnswer> => {
      const found = bytes.get(path)
      return found === undefined ? { ok: false, failure: 'not-found' } : { ok: true, bytes: found }
    }
  }
}

/** What the check says of `files`: undefined when nothing blocks, else the verdict the asker is told. A check that fails is never a pass. */
export async function checkStaged (files: readonly TarFile[], signal: AbortSignal): Promise<NotUploaded | undefined> {
  let findings
  try {
    findings = (await scanContent(scanSourceOf(files), { signal })).findings
  } catch {
    return { verdict: 'unscanned', reason: 'unavailable' }
  }
  const blocking = findings.filter((finding) => finding.severity === 'block')
  if (blocking.length === 0) return undefined
  const paths = [...new Set(blocking.map((finding) => finding.path))]
  if (!paths.includes('') && paths.every((path) => path.length <= MAX_VERDICT_PATH)) return { verdict: 'exclude', paths: paths.sort().slice(0, MAX_VERDICT_PATHS) }
  return { verdict: 'ask-agent', kinds: [...new Set(blocking.map((finding) => finding.kind))].slice(0, MAX_KINDS) }
}
