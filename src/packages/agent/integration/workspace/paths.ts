// The one rule for a path in the agent's workspace, applied by the tools, by the store and again by the browser when files leave as a folder.
// A path is relative, in the composed form of its text, and made of plain names a file system on any computer keeps as they are.
import { MAX_PATH_CHARS, MAX_PATH_DEPTH, MAX_SEGMENT_CHARS } from './bounds.js'

export type PathRefusal =
  | 'not-text' | 'empty' | 'too-long' | 'control' | 'backslash' | 'absolute' | 'drive' | 'too-deep'
  | 'empty-segment' | 'dot-segment' | 'segment-too-long' | 'bad-char' | 'special-name'

export type PathCheck =
  | { readonly ok: true, readonly path: string }
  | { readonly ok: false, readonly reason: PathRefusal, readonly words: string }

const WORDS: Readonly<Record<PathRefusal, string>> = {
  'not-text': 'A path must be text.',
  empty: 'A path must name a file.',
  'too-long': `A path may have at most ${String(MAX_PATH_CHARS)} characters.`,
  control: 'A path may not hold control characters, line breaks or characters that hide or reorder text.',
  backslash: 'A path uses / between names, never a backslash.',
  absolute: 'A path is relative to the workspace and may not start with /.',
  drive: 'A path is relative to the workspace and may not start with a drive such as C:.',
  'too-deep': `A path may have at most ${String(MAX_PATH_DEPTH)} names, the file's name included.`,
  'empty-segment': 'A path may not have an empty name: no // and no / at the end.',
  'dot-segment': 'A path may not use . or .. as a name.',
  'segment-too-long': `A name in a path may have at most ${String(MAX_SEGMENT_CHARS)} characters.`,
  'bad-char': 'A name in a path may not hold < > : " | ? *.',
  'special-name': 'A name in a path may not end with a dot or a space, or be one a file system keeps for a device (CON, PRN, AUX, NUL, COM1 to COM9, LPT1 to LPT9).'
}

const refuse = (reason: PathRefusal): PathCheck => ({ ok: false, reason, words: WORDS[reason] })

const HIDDEN_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const DRIVE = /^[A-Za-z]:/
const BAD_CHARACTER = /[<>:"|?*]/
const DEVICE_NAME = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³])$/i

/** Whether Windows keeps `name` as a device: the part before the first dot decides, in any letter case. */
const isDeviceName = (name: string): boolean => DEVICE_NAME.test(name.split('.')[0] ?? '')

/** `input` as a path of the workspace, or why it is none. The words never repeat the path. */
export function checkPath (input: unknown): PathCheck {
  if (typeof input !== 'string') return refuse('not-text')
  const path = (input.startsWith('./') ? input.slice(2) : input).normalize('NFC')
  if (path === '') return refuse('empty')
  if (path.length > MAX_PATH_CHARS) return refuse('too-long')
  if (HIDDEN_OR_CONTROL.test(path)) return refuse('control')
  if (path.includes('\\')) return refuse('backslash')
  if (path.startsWith('/')) return refuse('absolute')
  if (DRIVE.test(path)) return refuse('drive')
  const segments = path.split('/')
  if (segments.length > MAX_PATH_DEPTH) return refuse('too-deep')
  for (const segment of segments) {
    if (segment === '') return refuse('empty-segment')
    if (segment === '.' || segment === '..') return refuse('dot-segment')
    if (segment.length > MAX_SEGMENT_CHARS) return refuse('segment-too-long')
    if (BAD_CHARACTER.test(segment)) return refuse('bad-char')
    if (segment.endsWith('.') || segment.endsWith(' ') || isDeviceName(segment)) return refuse('special-name')
  }
  return { ok: true, path }
}

/** The key two names share when a file system folds letter case, so `A.txt` and `a.txt` cannot both be kept. */
export const foldKey = (path: string): string => path.toLowerCase()
