// What a spec of `window.nostr` needs from a real page: the page's own call, settled as a client library would read it, and the check of a
// signed event against NIP-01 and BIP-340.
import { schnorr } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import type { Page } from 'playwright'
import { expect } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { publicKeyAt } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'

/** The event the specs ask to have signed. */
export const EVENT = { created_at: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr' }

/** The words a page reads from a person who said no. */
export const DECLINED = 'User rejected the request.'

/** The key the published test phrase gives at the first NIP-06 path, x-only and in hexadecimal: the key a site that was given the shared one is told. */
export const OWN_KEY = bytesToHex(publicKeyAt('m/44\'/1237\'/0\'/0/0').slice(1))

export interface Where {
  readonly server: AppServer
  readonly view: Page
}

/** What a request came to: the result, or the code and words of the error the page was thrown. */
export type Reply = { readonly ok: true, readonly result: unknown } | { readonly ok: false, readonly code: string | undefined, readonly message: string | undefined }

/** A request refused with this error code, whatever its words. */
export const refused = (code: string): Reply => ({ ok: false, code, message: expect.any(String) as unknown as string })

/** The page's own `window.nostr` call, `path` being `getPublicKey`, `signEvent` or `nip44.encrypt`, run as a script the page loaded itself. */
export async function nostr (where: Where, path: string, ...args: readonly unknown[]): Promise<Reply> {
  return await pageCall(where.server, where.view, async (name: string, given: unknown[]): Promise<Reply> => {
    const parts = name.split('.')
    const method = parts.pop() as string
    const holder = parts.reduce<Record<string, unknown>>((object, part) => object[part] as Record<string, unknown>, (window as unknown as { nostr: Record<string, unknown> }).nostr)
    try {
      return { ok: true, result: await (holder[method] as (...rest: unknown[]) => Promise<unknown>)(...given) }
    } catch (error) {
      const thrown = error as { code?: string, message?: string }
      return { ok: false, code: thrown.code, message: thrown.message }
    }
  }, path, [...args])
}

/** The id and the signature of a signed event, held against NIP-01 and BIP-340: returns the key it was signed under. */
export function checkSigned (signed: unknown, asked: typeof EVENT): string {
  const event = signed as { id: string, pubkey: string, created_at: number, kind: number, tags: string[][], content: string, sig: string }
  expect(Object.keys(event).sort()).toEqual(['content', 'created_at', 'id', 'kind', 'pubkey', 'sig', 'tags'])
  expect({ created_at: event.created_at, kind: event.kind, tags: event.tags, content: event.content }).toEqual(asked)
  const id = bytesToHex(sha256(utf8ToBytes(JSON.stringify([0, event.pubkey, asked.created_at, asked.kind, asked.tags, asked.content]))))
  expect(event.id).toBe(id)
  expect(schnorr.verify(hexToBytes(event.sig), hexToBytes(id), hexToBytes(event.pubkey))).toBe(true)
  return event.pubkey
}
