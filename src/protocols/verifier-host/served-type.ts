// The type a checked or unchecked file is served as when its path names none: the server's word only for the types a static site needs.

/** What a page of a site gets for a type, when its path says none: upstream's word, only for these. */
const SERVED_TYPES = /^(?:text\/(?:html|plain|css|javascript)|application\/(?:json|javascript)|image\/[a-z0-9.+-]+)$/
const UNKNOWN_TYPE = 'application/octet-stream'

/** The type to serve a path with no extension as: the server's own, when it is one of the types a static site needs. */
export function servedContentType (header: string | null): string {
  const [essence = '', ...parameters] = (header ?? '').split(';')
  const type = essence.trim().toLowerCase()
  if (!SERVED_TYPES.test(type)) return UNKNOWN_TYPE
  const charset = parameters.map((p) => /^\s*charset\s*=\s*"?([a-z0-9._-]{1,40})"?\s*$/i.exec(p)?.[1]).find((c) => c !== undefined)
  return charset === undefined ? type : `${type}; charset=${charset.toLowerCase()}`
}

/** A type that runs script when it is opened as a document. */
const ACTIVE_TYPE = /^(?:text\/(?:html|javascript)|application\/javascript|image\/svg\+xml)(?:;|$)/

/**
 * The type to serve a checked path with no extension as. The tree commits to the bytes and not to the server's header, so a type that runs script is never taken from
 * it: whoever can change the header could make a leaf's bytes a page of the name's origin.
 */
export function inertContentType (header: string | null): string {
  const type = servedContentType(header)
  return ACTIVE_TYPE.test(type) ? UNKNOWN_TYPE : type
}
