// The text of `read_file` and `list_files`: what the model is shown of the workspace, bounded in lines and bytes, always saying where it stopped.
import { DEFAULT_READ_LINES, MAX_READ_BYTES, MAX_READ_LINES } from './bounds.js'

export interface Words {
  readonly ok: boolean
  readonly words: string
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const bytesOf = (text: string): number => encoder.encode(text).length

/** `text` cut to `max` bytes at a character boundary. */
function cutBytes (text: string, max: number): string {
  const bytes = encoder.encode(text)
  if (bytes.length <= max) return text
  let end = max
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1
  return decoder.decode(bytes.subarray(0, end))
}

const whole = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback

/** The lines of a file; a last line break ends the last line and does not start another. */
const linesOf = (text: string): string[] => {
  if (text === '') return []
  const lines = text.split('\n')
  if (text.endsWith('\n')) lines.pop()
  return lines
}

/** The lines `from` (the first is 1) on, as many as `count`, as far as one read may show. */
export function readRange (path: string, text: string, from: unknown, count: unknown): Words {
  if (text === '') return { ok: true, words: `${path} is empty.` }
  const lines = linesOf(text)
  const start = Math.max(1, whole(from, 1))
  if (start > lines.length) return { ok: false, words: `${path} has only ${String(lines.length)} lines, so there is nothing from line ${String(start)}.` }
  const wanted = Math.min(MAX_READ_LINES, Math.max(1, whole(count, DEFAULT_READ_LINES)))
  const shown: string[] = []
  let size = 0
  let cut = false
  for (let at = start - 1; at < lines.length && shown.length < wanted; at += 1) {
    const line = lines[at] ?? ''
    const room = MAX_READ_BYTES - size
    if (bytesOf(line) + 1 > room) {
      if (shown.length === 0) { shown.push(cutBytes(line, room - 1)); cut = true }
      break
    }
    shown.push(line)
    size += bytesOf(line) + 1
  }
  const last = start + shown.length - 1
  const head = `${path} (${String(lines.length)} lines, ${String(bytesOf(text))} bytes), lines ${String(start)}-${String(last)}:`
  const note = cut ? `\n[line ${String(start)} is longer than one read and is cut]` : ''
  const tail = last < lines.length ? `[more: go on from line ${String(last + 1)}]` : '[end of file]'
  return { ok: true, words: `${head}\n${shown.join('\n')}${note}\n${tail}` }
}

/** The files of `files` under `folder` (all of them when none), by path, as far as one read may show. */
export function listFiles (files: ReadonlyArray<{ readonly path: string, readonly bytes: number }>, folder: string | undefined): string {
  const prefix = folder === undefined || folder === '' ? '' : `${folder.replace(/\/+$/, '')}/`
  const chosen = files.filter((file) => file.path.startsWith(prefix)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  if (chosen.length === 0) return prefix === '' ? 'The workspace holds no files.' : `No files in ${prefix}.`
  const total = chosen.reduce((sum, file) => sum + file.bytes, 0)
  const head = `${String(chosen.length)} files${prefix === '' ? '' : ` in ${prefix}`}, ${String(total)} bytes:`
  const lines: string[] = []
  let size = bytesOf(head)
  for (const file of chosen) {
    const line = `${file.path} (${String(file.bytes)} bytes)`
    if (size + bytesOf(line) + 1 > MAX_READ_BYTES) break
    lines.push(line)
    size += bytesOf(line) + 1
  }
  const left = chosen.length - lines.length
  return [head, ...lines, ...(left > 0 ? [`${String(left)} more ${left === 1 ? 'file' : 'files'} not shown: name a folder to see them.`] : [])].join('\n')
}
