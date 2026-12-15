// The address of a copy of a kept folder that a site opens in a tab, `ipfskept://<name>`, and the space the node keeps that copy in. The node's page makes the copy and answers the address (`../node/kept-copies.ts`); the
// protocol row serves it (`row.ts`). The name is 128 random bits written as one lower-case base32 label, which is never a content id's spelling, so an address names neither the folder nor the site that keeps it, and
// the copy's space is the SHA-256 of the name under a fixed prefix, in the shape of a space the browser stamps: it is no site's space, and a name that is not known reaches nothing. Plain TypeScript for a Chromium page, for the row and for plain vitest.
import { base32 } from 'multiformats/bases/base32'
import { base64url } from 'multiformats/bases/base64'

/** The scheme the copy is opened by. */
export const KEPT_SCHEME = 'ipfskept'
/** A name: 26 lower-case base32 characters, the 128 bits a copy is made under. */
export const KEPT_NAME = /^[a-z2-7]{26}$/
/** What is hashed in front of a name to make the copy's space. */
const SPACE_PREFIX = 'orivon-kept\n'
const NAME_BYTES = 16

/**
 * A new name from 128 random bits. One that begins with `b`, the letter a base32 content id begins with, is drawn again, so a name is never taken for a content id by anything that reads both; a draw
 * loses one bit in thirty-two to that.
 */
export function newKeptName (): string {
  for (;;) {
    const name = base32.baseEncode(crypto.getRandomValues(new Uint8Array(NAME_BYTES)))
    if (!name.startsWith('b')) return name
  }
}

/** Whether `text` is spelled as a name. A name nobody was given is still a name: it reaches a copy only if one was made under it. */
export const isKeptName = (text: string): boolean => KEPT_NAME.test(text)

/** The space the copy under `name` is kept in: the base64url of a SHA-256, 43 characters, the shape of the spaces the browser stamps, and the same for one name every time. */
export async function keptSpaceOf (name: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${SPACE_PREFIX}${name}`))
  return base64url.baseEncode(new Uint8Array(digest))
}

/** The address a site opens the copy at. */
export const keptAddressOf = (name: string): string => `${KEPT_SCHEME}://${name}`
