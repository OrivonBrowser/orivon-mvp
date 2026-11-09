// The hash every part of the build is held to before it is used: the SHA-256 of its bytes, as lower-case hexadecimal.
const encoder = new TextEncoder()

export async function sha256Hex (data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? encoder.encode(data) : data
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
