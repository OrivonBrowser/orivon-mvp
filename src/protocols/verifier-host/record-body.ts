// Helpers for a response body that is read whole: what length it declares, and the chunks joined into one buffer.

/** The length a reply declares when its bytes are what it says (no content encoding to undo), else undefined. */
export function declaredLength (response: Response): number | undefined {
  const identity = (response.headers.get('content-encoding') ?? 'identity').toLowerCase() === 'identity'
  const declared = Number(response.headers.get('content-length'))
  return identity && response.headers.has('content-length') && Number.isFinite(declared) ? declared : undefined
}

export function joinChunks (chunks: readonly Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}
