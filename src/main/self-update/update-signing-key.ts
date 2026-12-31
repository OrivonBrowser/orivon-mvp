// The public keys a release's file list may be signed with, as SPKI PEM, read at build time from
// build/update-signing-key.pub.pem (the same file the .deb carries for its helper). The file may hold several blocks, so
// a key can be rotated in before the other is retired. The private half is held offline, never in a repository.
import pem from '../../../build/update-signing-key.pub.pem?raw'

/** Each public key block of `text`. */
export function publicKeyBlocks (text: string): string[] {
  return [...text.matchAll(/-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----/g)].map((match) => `${match[0]}\n`)
}

export const TRUSTED_UPDATE_KEYS: readonly string[] = publicKeyBlocks(pem)
