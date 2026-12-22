// The byte work the model code needs that a page has no `Buffer` or `node:crypto` for: text as UTF-8, base64, and SHA-256 and HMAC through Web Crypto.

const encoder = new TextEncoder()

export const utf8 = (text: string): Uint8Array => encoder.encode(text)

/** The chunks of a body as one array. */
export function joined (chunks: readonly Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
  let at = 0
  for (const chunk of chunks) {
    whole.set(chunk, at)
    at += chunk.byteLength
  }
  return whole
}

export function base64 (bytes: Uint8Array): string {
  let binary = ''
  // In pieces: an image is longer than the arguments one call may take.
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

export const base64url = (bytes: Uint8Array): string => base64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

export const randomKey = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32))

export async function sha256 (text: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(text) as BufferSource)))
}

export async function hmac (key: Uint8Array, text: string): Promise<string> {
  const imported = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', imported, utf8(text) as BufferSource)))
}
