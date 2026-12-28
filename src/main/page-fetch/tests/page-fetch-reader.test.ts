// What `orivon.fetch` tells a page about bytes an installed reader's word checked: the verifier's word is repeated, and no rating is asked about on the way.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOADED_UNDER_HEADER } from '../../../loader/fetch/content-root.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { errorPageHeaders } from '../../../protocols/verifier-host/serve/error-pages.js'
import { setSiteRoutes } from '../../route/site-routes.js'
import { CID, page, text, world } from './page-fetch-world.test-helpers.js'

vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: () => false }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))

beforeEach(() => {
  setSiteRoutes({ profileFor: () => undefined })
  NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }])
})
afterEach(() => {
  setSiteRoutes(undefined)
  NAME_ROUTER.setGroups([])
})

describe('orivon.fetch and bytes an installed reader checked on its word', () => {
  it('is checked as the verifier said, for the bytes and for the 404 of a path they lack', async () => {
    const web = world(() => page('bytes', { headers: { [LOADED_UNDER_HEADER]: 'checked' } }))
    const result = await web.pageFetch({ input: 'vitalik.eth' })
    expect(result.head).toMatchObject({ status: 200, checked: true })
    expect(await text(result.body)).toBe('bytes')
    const gone = world(() => new Response('gone', { status: 404, headers: errorPageHeaders('not-found', { servedRoot: CID, loadedUnder: 'checked' }) }))
    expect((await gone.pageFetch({ input: 'vitalik.eth/missing' })).head).toMatchObject({ status: 404, checked: true })
  })

  it('is not checked where the verifier said nothing checked, nor for an answer the front did not decide content', async () => {
    const gone = world(() => new Response('gone', { status: 404, headers: errorPageHeaders('not-found', { servedRoot: CID, loadedUnder: 'unchecked-https' }) }))
    expect((await gone.pageFetch({ input: 'vitalik.eth/missing' })).head).toMatchObject({ status: 404, checked: false })
    const thirdParty = world(() => page('x', { headers: { [LOADED_UNDER_HEADER]: 'checked' } }))
    thirdParty.decision = 'address'
    expect((await thirdParty.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(false)
  })
})
