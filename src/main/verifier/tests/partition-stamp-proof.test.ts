// What the stamp puts on a request to the verifier beside its partition (the browser's proof), and what it takes off (the cookies).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { browserProof, isBrowserProof } from '../../../loader/fetch/browser-proof.js'
import { BROWSER_PROOF_HEADER } from '../../../loader/fetch/content-root.js'
import { ownReadToken } from '../../../loader/fetch/own-read.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

type Stamp = (details: { url: string, resourceType: string, frame?: { top: { url: string } } }, current: { requestHeaders: Record<string, string> }) => Promise<{ requestHeaders: Record<string, string> }>
const captured = vi.hoisted(() => ({ stamp: undefined as Stamp | undefined }))
vi.mock('electron', () => ({ webContents: { fromId: () => undefined } }))
vi.mock('../../sessions/web-request-owner.js', () => ({
  RUN_LAST: 0,
  webRequestOwnerFor: () => ({
    onBeforeSendHeaders: (_order: number, _filter: unknown, _matches: unknown, run: Stamp) => { captured.stamp = run },
    onCompleted: () => {},
    onErrorOccurred: () => {},
    onBeforeRedirect: () => {}
  })
}))
const { installPartitionStamp } = await import('../partition-stamp.js')

const OWN_ROAD = (): { readonly route: undefined } => ({ route: undefined })

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

/** The headers a script of the page at `url`'s own origin leaves with, once the front answered its host with `decision`. */
async function send (url: string, headers: Record<string, string>, decision: 'content' | 'address' | 'engine' = 'content'): Promise<Record<string, string>> {
  NAME_ROUTER.record(new URL(url).hostname, decision, undefined)
  installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
  const answered = await captured.stamp?.({ url, resourceType: 'script', frame: { top: { url } } }, { requestHeaders: headers })
  return answered?.requestHeaders ?? {}
}

describe('the cookies of a request to the verifier', () => {
  it('are never sent: a content site reads its own from the browser, and the verifier reads none', async () => {
    const request = await send('https://abc.fixproto.orivon/app.js', { Cookie: 'a=1', Accept: '*/*' })
    expect(request['Cookie']).toBeUndefined()
    expect(request['Accept']).toBe('*/*')
  })

  it.each(['address', 'engine'] as const)('go to a name of the integration path that an ordinary server answers (%s), as they do to any site, with no proof', async (decision) => {
    expect(await send('https://server.eth/', { Cookie: 'a=1', [BROWSER_PROOF_HEADER]: 'given' }, decision)).toEqual({ Cookie: 'a=1' })
  })
})

describe('the proof that the browser made a request', () => {
  it('is put for the host of the request, in place of whatever the page put there', async () => {
    const request = await send('https://abc.fixproto.orivon/app.js', { 'X-Orivon-Proof': browserProof(ownReadToken(), 'other.fixproto.orivon') })
    expect(Object.keys(request).filter((name) => name.toLowerCase() === BROWSER_PROOF_HEADER)).toEqual([BROWSER_PROOF_HEADER])
    expect(isBrowserProof(ownReadToken(), 'abc.fixproto.orivon', request[BROWSER_PROOF_HEADER])).toBe(true)
  })
})
