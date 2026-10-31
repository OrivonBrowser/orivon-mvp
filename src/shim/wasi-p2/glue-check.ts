// What a logic component's glue may name. The glue is JavaScript from a site's bundle, so what keeps a component off the network is the
// host serving no wasi:sockets interface and the session being sealed; this check refuses the glue that asks, so a component built
// to reach the network is turned away at install and again at each start, and never run in the hope that nothing is served.

const INTERFACE = /wasi:(?:sockets|http)\/[a-z][a-z0-9-]*/g

/**
 * Every wasi:sockets and wasi:http interface the text of `glue` names, whatever the form: a trampoline of jco's own output, a name
 * with no version, a bare read of `imports[...]` in instantiate(), or a trampoline line with its name stripped. The scan is of the
 * text, not of the trampolines, because a pattern for jco's output is exactly what a hand edit steps around.
 */
export function socketInterfacesIn (glue: string): string[] {
  return [...new Set(glue.match(INTERFACE) ?? [])].sort()
}

/** What the component's type may be given: sockets of the browser's, only when it is an egress type holding its grant. */
export interface GlueGrant {
  readonly egress: boolean
}

/**
 * Why `glue` may not run for a component with `grant`, in words for the person, or null. wasi:http is never served, so it is refused
 * whatever the grant; wasi:sockets only where the type holds the egress grant.
 */
export function glueRefusal (glue: string, grant: GlueGrant): string | null {
  const refused = socketInterfacesIn(glue).filter((name) => name.startsWith('wasi:http/') || !grant.egress)
  if (refused.length === 0) return null
  return `its code asks for ${refused.join(', ')}, which a component of this type is never given`
}

const WASI_INTERFACE = /wasi:([a-z][a-z0-9-]*)\/[a-z][a-z0-9-]*/g
const BROWSER_INTERFACE = /orivon:integration\/[a-z][a-z0-9-]*/g

/**
 * The `wasi:` packages a library may be given, and may name: they reach nothing outside the component's own memory. Everything else a
 * host serves (the file system, the command line, sockets, http) is a way out, and a library has no way out of its own.
 */
export const LIBRARY_WASI_PACKAGES: ReadonlySet<string> = new Set(['io', 'clocks', 'random'])

/**
 * Why `glue` may not run as a library, in words for the person, or null. A library runs with what its caller passes it and holds no
 * grant, so the glue is refused when it names any interface beyond `LIBRARY_WASI_PACKAGES`, or the codes of the browser. Read from the
 * text for the same reason `socketInterfacesIn` is.
 */
export function libraryGlueRefusal (glue: string): string | null {
  const refused = new Set<string>()
  for (const [name, wasiPackage] of glue.matchAll(WASI_INTERFACE)) if (!LIBRARY_WASI_PACKAGES.has(wasiPackage as string)) refused.add(name)
  for (const [name] of glue.matchAll(BROWSER_INTERFACE)) refused.add(name)
  if (refused.size === 0) return null
  return `its code asks for ${[...refused].sort().join(', ')}, which a library is never given: it runs with only what its caller passes`
}
