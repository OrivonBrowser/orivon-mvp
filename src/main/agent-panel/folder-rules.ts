// What a save as a folder accepts from an agent's panel: the rule for a path, and the bounds on the files. A path is relative, in the composed
// form of its text, and made of plain names a file system on any computer keeps as they are. Every agent is held to the same rule, whatever it
// keeps in its own storage. The numbers are provisional: what agents save in use would settle them.

/** Files in one save. */
export const MAX_SAVE_FILES = 100
/** UTF-8 bytes of one save, over every file. */
export const MAX_SAVE_BYTES = 2 * 1024 * 1024
/** UTF-8 bytes of one file. */
export const MAX_FILE_BYTES = 128 * 1024

/** Characters in a whole path, and in one segment of it. */
export const MAX_PATH_CHARS = 120
export const MAX_SEGMENT_CHARS = 64
/** Segments in a path, the file's name included. */
export const MAX_PATH_DEPTH = 6

export type PathCheck =
  | { readonly ok: true, readonly path: string }
  | { readonly ok: false, readonly words: string }

const refusePath = (words: string): PathCheck => ({ ok: false, words })

const TOO_LONG = `A path may have at most ${String(MAX_PATH_CHARS)} characters.`
const SPECIAL_NAME = 'A name in a path may not end with a dot or a space, or be one a file system keeps for a device (CON, PRN, AUX, NUL, COM1 to COM9, LPT1 to LPT9).'

const HIDDEN_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const DRIVE = /^[A-Za-z]:/
const BAD_CHARACTER = /[<>:"|?*]/
/** The short name Windows gives a file or folder beside its long one (`GIT~1` is `.git`): at most 8 characters that end in `~` and digits, then an extension of at most 3. */
const SHORT_NAME = /^(?=[^.]{1,8}(?:\.|$))[^.]*~[0-9]+(?:\.[^.]{0,3})?$/
const DEVICE_NAME = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³])$/i

/** Whether Windows keeps `name` as a device: the part before the first dot decides, in any letter case. */
const isDeviceName = (name: string): boolean => DEVICE_NAME.test(name.split('.')[0] ?? '')

/** `input` as a path a save writes, or why it is none. The words never repeat the path. */
export function checkPath (input: string): PathCheck {
  // Asked first of the text as sent, so a page cannot make the browser compose a string of any length. A leading `./` is two more.
  if (input.length > MAX_PATH_CHARS * 4) return refusePath(TOO_LONG)
  const path = (input.startsWith('./') ? input.slice(2) : input).normalize('NFC')
  if (path === '') return refusePath('A path must name a file.')
  if (path.length > MAX_PATH_CHARS) return refusePath(TOO_LONG)
  if (HIDDEN_OR_CONTROL.test(path)) return refusePath('A path may not hold control characters, line breaks or characters that hide or reorder text.')
  if (path.includes('\\')) return refusePath('A path uses / between names, never a backslash.')
  if (path.startsWith('/')) return refusePath('A path is relative to the folder and may not start with /.')
  if (DRIVE.test(path)) return refusePath('A path is relative to the folder and may not start with a drive such as C:.')
  const segments = path.split('/')
  if (segments.length > MAX_PATH_DEPTH) return refusePath(`A path may have at most ${String(MAX_PATH_DEPTH)} names, the file's name included.`)
  for (const segment of segments) {
    if (segment === '') return refusePath('A path may not have an empty name: no // and no / at the end.')
    if (segment === '.' || segment === '..') return refusePath('A path may not use . or .. as a name.')
    if (segment.length > MAX_SEGMENT_CHARS) return refusePath(`A name in a path may have at most ${String(MAX_SEGMENT_CHARS)} characters.`)
    if (BAD_CHARACTER.test(segment)) return refusePath('A name in a path may not hold < > : " | ? *.')
    if (segment.endsWith('.') || segment.endsWith(' ') || isDeviceName(segment)) return refusePath(SPECIAL_NAME)
    if (SHORT_NAME.test(segment)) return refusePath('A name in a path may not look like the short name Windows gives another file, such as GIT~1.')
  }
  return { ok: true, path }
}

/** The paths that have a part a file system hides, one that starts with a dot. `.well-known` is a public folder of the web, so it is not one. */
export function hiddenFiles (paths: readonly string[]): string[] {
  return paths.filter((path) => path.split('/').some((segment) => segment.startsWith('.') && segment !== '.well-known'))
}

/** The key two names share when a file system folds letter case, so `A.txt` and `a.txt` cannot both be saved. */
const foldKey = (path: string): string => path.toLowerCase()

export type FilePlan =
  | { readonly ok: true, readonly bytes: number }
  | { readonly ok: false, readonly words: string }

const refuseFile = (words: string): FilePlan => ({ ok: false, words })

const TOO_BIG = `A file may hold at most ${String(MAX_FILE_BYTES / 1024)} KiB.`
const encoder = new TextEncoder()

/** Whether a file of `text` at `path` fits beside the files already `held` (path to bytes), which holds no file of that path. */
export function planFile (held: ReadonlyMap<string, number>, path: string, text: string): FilePlan {
  if (text.includes('\u0000')) return refuseFile('A file holds text, and this has a NUL character.')
  // A character is at least one byte, so a text far past the bound is refused before it is encoded.
  if (text.length > MAX_FILE_BYTES) return refuseFile(TOO_BIG)
  const bytes = encoder.encode(text).length
  if (bytes > MAX_FILE_BYTES) return refuseFile(TOO_BIG)
  const key = foldKey(path)
  let total = bytes
  for (const [other, size] of held) {
    const otherKey = foldKey(other)
    if (otherKey === key) return refuseFile('Another file has a name that differs from this one only in letter case, which many computers keep as one name.')
    if (key.startsWith(`${otherKey}/`)) return refuseFile('A file already has the name of a folder in this path.')
    if (otherKey.startsWith(`${key}/`)) return refuseFile('A folder already has the name of this file.')
    total += size
  }
  if (total > MAX_SAVE_BYTES) return refuseFile(`One save holds at most ${String(MAX_SAVE_BYTES / (1024 * 1024))} MiB in all.`)
  return { ok: true, bytes }
}
