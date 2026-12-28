// What the host's launch arguments name, with no Electron in it: the entry the host is declared to run and the codes it may provide. Read once, in the isolated world, before any page script runs.

/** The address the launch argument names, or undefined when there is none. */
export function declaredEntry (argv: readonly string[], prefix: string): string | undefined {
  const argument = argv.find((candidate) => candidate.startsWith(prefix))
  return argument === undefined ? undefined : argument.slice(prefix.length)
}

/** Whether this document is exactly the entry the host was declared to run; anything else gets no surface. */
export function isDeclaredEntry (href: string, entry: string | undefined): boolean {
  if (entry === undefined || entry === '') return false
  try {
    return new URL(entry).href === href
  } catch {
    return false
  }
}

/** What the host may provide: each code its declaration provides, with the functions the official module defines for the groups the page answers (never a group the browser answers itself). */
export type HostProvides = Readonly<Record<string, readonly string[]>>

/** The provides the launch argument names; anything unreadable is nothing, so the host provides nothing. */
export function declaredProvides (argv: readonly string[], prefix: string): HostProvides {
  const text = declaredEntry(argv, prefix)
  if (text === undefined) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const read: Record<string, readonly string[]> = Object.create(null) as Record<string, readonly string[]>
    for (const [code, names] of Object.entries(parsed)) {
      if (Array.isArray(names) && names.every((name) => typeof name === 'string')) read[code] = Object.freeze([...names as string[]])
    }
    return read
  } catch {
    return {}
  }
}
