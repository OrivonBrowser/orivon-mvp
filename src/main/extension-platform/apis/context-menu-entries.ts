// What an extension's menu entries are, which of them a click offers, and how they nest. Pure.

export type MenuId = string | number

export interface Entry {
  readonly id: MenuId
  readonly type: 'normal' | 'checkbox' | 'radio' | 'separator'
  readonly title: string
  readonly enabled: boolean | undefined
  readonly visible: boolean
  readonly parentId: MenuId | undefined
  readonly contexts: readonly string[]
  readonly targetUrlPatterns: readonly string[]
  readonly documentUrlPatterns: readonly string[]
  checked: boolean
}

/** One entry with the entries that show under it. */
export interface Branch {
  readonly entry: Entry
  readonly children: Branch[]
}

const TYPES: ReadonlySet<unknown> = new Set(['normal', 'checkbox', 'radio', 'separator'])

const isId = (value: unknown): value is MenuId => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))

/** Undefined when the list is given but is no list: an entry meant for some addresses must not show on all. */
function patterns (value: unknown): readonly string[] | undefined {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return undefined
  return value.map((item) => typeof item === 'string' ? item : '')
}

/** The entry `create` asked for; undefined for one that cannot be shown. */
export function readEntry (props: unknown): Entry | undefined {
  if (typeof props !== 'object' || props === null) return undefined
  const { id, type = 'normal', title, enabled, visible, parentId, contexts = ['page'], targetUrlPatterns, documentUrlPatterns, checked } = props as Record<string, unknown>
  const target = patterns(targetUrlPatterns)
  const documents = patterns(documentUrlPatterns)
  if (!isId(id) || !TYPES.has(type) || target === undefined || documents === undefined) return undefined
  if (enabled !== undefined && typeof enabled !== 'boolean') return undefined
  if (title !== undefined && typeof title !== 'string') return undefined
  if (type !== 'separator' && (title === undefined || title === '')) return undefined
  return {
    id,
    type: type as Entry['type'],
    title: title ?? '',
    enabled,
    visible: visible !== false,
    parentId: isId(parentId) ? parentId : undefined,
    contexts: (Array.isArray(contexts) ? contexts : [contexts]).filter((item): item is string => typeof item === 'string'),
    targetUrlPatterns: target,
    documentUrlPatterns: documents,
    checked: checked === true && (type === 'checkbox' || type === 'radio')
  }
}

/** `*` is the one wildcard. Found piece by piece, never by a regular expression a pattern could make crawl. */
function matchesGlob (pattern: string, text: string): boolean {
  const pieces = pattern.split('*')
  if (pieces.length === 1) return pattern === text
  const first = pieces[0] ?? ''
  const last = pieces[pieces.length - 1] ?? ''
  if (!text.startsWith(first) || !text.endsWith(last) || text.length < first.length + last.length) return false
  let at = first.length
  for (const piece of pieces.slice(1, -1)) {
    const found = text.indexOf(piece, at)
    if (found < 0) return false
    at = found + piece.length
  }
  return at <= text.length - last.length
}

export type PatternMatcher = (pattern: string, url: string) => boolean | undefined

export function matchesAny (list: readonly string[], url: string, matcher: PatternMatcher): boolean {
  return list.some((pattern) => pattern === '<all_urls>' || (matcher(pattern, url) ?? matchesGlob(pattern, url)))
}

/** The entries of one extension as a tree of those `shows` accepts: a child only inside a parent that shows. */
export function buildTree (entries: readonly Entry[], shows: (entry: Entry) => boolean): Branch[] {
  const under = new Map<string, Entry[]>()
  for (const entry of entries) {
    if (entry.parentId === undefined) continue
    const key = String(entry.parentId)
    const list = under.get(key)
    if (list === undefined) under.set(key, [entry])
    else list.push(entry)
  }
  // Once each: ids that read alike, or parents in a circle, must not repeat an entry or loop.
  const placed = new Set<Entry>()
  const grow = (list: readonly Entry[]): Branch[] => {
    const branches: Branch[] = []
    for (const entry of list) {
      if (placed.has(entry) || !shows(entry)) continue
      placed.add(entry)
      branches.push({ entry, children: grow(under.get(String(entry.id)) ?? []) })
    }
    return branches
  }
  return grow(entries.filter((entry) => entry.parentId === undefined))
}

/** The radio entries that stand in one unbroken run with `entry` under the same parent; `entry` among them. */
export function radioRun (entries: readonly Entry[], entry: Entry): Entry[] {
  const parent = entry.parentId === undefined ? undefined : String(entry.parentId)
  let run: Entry[] = []
  for (const sibling of entries) {
    if ((sibling.parentId === undefined ? undefined : String(sibling.parentId)) !== parent) continue
    if (sibling.type === 'radio') { run.push(sibling); continue }
    if (run.includes(entry)) return run
    run = []
  }
  return run.includes(entry) ? run : [entry]
}

/** Whether a checkbox or radio entry is on. A run of radio entries with none chosen shows its first as chosen. */
export function isChecked (entries: readonly Entry[], entry: Entry): boolean {
  if (entry.type !== 'radio') return entry.checked
  const run = radioRun(entries, entry)
  return run.some((sibling) => sibling.checked) ? entry.checked : run[0] === entry
}

/** `entry` and every entry under it. */
export function withDescendants (entries: readonly Entry[], entry: Entry): Set<Entry> {
  const found = new Set<Entry>([entry])
  for (const parent of found) {
    for (const other of entries) {
      if (other.parentId !== undefined && String(other.parentId) === String(parent.id)) found.add(other)
    }
  }
  return found
}
