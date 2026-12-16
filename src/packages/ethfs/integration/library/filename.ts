// Filenames are one global, write-once namespace: whoever writes a name first owns it for good. A person's files go under a folder
// of their own so a name cannot be taken by someone else before they write it.

import { DEFAULT_LIMITS, type EthfsLimits } from './limits.js'
import { EthfsRefused } from './refused.js'

const CONTROL = /[\u0000-\u001f\u007f]/
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

function badName (what: string): EthfsRefused {
  return new EthfsRefused('bad-name', what)
}

/** A name the chain keeps exactly as written: non-empty, within the limit, no control character, and no lone surrogate, which UTF-8 would silently rewrite. */
export function checkFilename (filename: string, limits: EthfsLimits = DEFAULT_LIMITS): void {
  if (filename === '') throw badName('a filename cannot be empty')
  if (CONTROL.test(filename)) throw badName('a filename cannot hold a control character')
  if (LONE_SURROGATE.test(filename)) throw badName('a filename must be well-formed Unicode')
  if (new TextEncoder().encode(filename).length > limits.maxFilenameBytes) throw badName(`a filename is at most ${String(limits.maxFilenameBytes)} bytes`)
}

function checkPath (path: string, what: string): void {
  if (path.includes('\\')) throw badName(`${what} cannot hold a backslash`)
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') throw badName(`${what} cannot hold an empty, "." or ".." segment`)
  }
}

/** `<folder>/<path>`, with both parts checked: no empty, "." or ".." segment, no backslash, and a whole name the chain keeps as written. */
export function inFolder (folder: string, path: string, limits: EthfsLimits = DEFAULT_LIMITS): string {
  checkPath(folder, 'the folder')
  checkPath(path, 'the path')
  const filename = `${folder}/${path}`
  checkFilename(filename, limits)
  return filename
}
