/** A decoder that ships in the browser: a payload in, the plain facts of a confirmation out, or null when the payload is not one it understands. */
export type BuiltinDecoder = (payload: Uint8Array) => string | null
