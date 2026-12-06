// How a lookup of a name ended is counted for the report by the router, whoever answered it: once for each call a provider was asked, as answered, as refused because the
// name is answered off the chain and the chain follows no gateway, or as failed. A call refused before any provider was asked, and a function that looks nothing up, count none.

import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { NameLookupEnding } from '../../diagnostics/name-lookup-hook.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'
import { failedSaying } from '../failure-words.js'

const SITE = 'https://shop.example'
const NAME = 'shop.fixturens'
const LOWER = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const never = new AbortController().signal
const provenance = { by: 'Fixture names', proven: false }
const records = { ownerDefault: null, records: [], provenance }

/** A provider of the names codes for `.fixturens` whose answer is `answer`, or the failure it throws when `answer` is a function. */
function resolver (id: string, answer: unknown): CodeProvider {
  return {
    id, name: id, where: 'this computer', codes: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'], keys: ['.fixturens'],
    call: async () => typeof answer === 'function' ? await (answer as () => Promise<unknown>)() : answer
  }
}

function world (providers: readonly CodeProvider[]) {
  const endings: NameLookupEnding[] = []
  const router = createStandardRouter({
    registry: createStandardRegistry(OFFICIAL_MODULES).asView(),
    providers: { providersFor: () => providers, coreFor: () => [] },
    now: Date.now,
    noteLookup: () => (ending) => { endings.push(ending) }
  })
  const call = async (code: string, fn: string, args: readonly unknown[]): Promise<unknown> =>
    await router.forBroker.call({ ...topLevel(SITE, Date.now(), 10_000), code, fn, args }, never).then((value) => value, (error: unknown) => error)
  /** A read main makes for work no tab caused, as an install's publisher is read. */
  const background = async (code: string, fn: string, args: readonly unknown[]): Promise<unknown> =>
    await router.callInternal('internal:payments', code, fn, args, { onBehalfOf: SITE, background: true }).then((value) => value, (error: unknown) => error)
  return { endings, call, background }
}

describe('the lookups of a name', () => {
  it('counts a lookup of records, of the account a name is paid to and of the account that controls it as answered, each once', async () => {
    // A walk that misses the first provider and is answered by the second counts one ending, never the miss.
    const answering = world([resolver('first', async () => { throw fail('unavailable', 'down') }), resolver('second', records)])
    await answering.call('NAMES_0_1', 'resolve', [NAME])
    expect(answering.endings).toEqual(['answered'])
    const paid = world([resolver('only', { recipient: LOWER, provenance })])
    await paid.call('NAMES_PAY_0_1', 'payTo', [NAME, 60])
    expect(paid.endings).toEqual(['answered'])
    const owned = world([resolver('only', { owner: null, provenance })])
    await owned.call('NAMES_OWNER_0_1', 'owner', [NAME])
    expect(owned.endings).toEqual(['answered'])
  })

  it('counts a lookup no provider answered as failed, and one a resolver refused for the gateway it names as refused off the chain', async () => {
    const down = world([resolver('only', async () => { throw fail('unavailable', 'down') })])
    expect(await down.call('NAMES_0_2', 'resolve', [NAME])).toMatchObject({ code: 'unavailable' })
    expect(down.endings).toEqual(['failed'])
    // An installed resolver's words are said under its name.
    const offchain = world([resolver('only', async () => { throw failedSaying(`Some resolver: ${OFFCHAIN_NOT_FOLLOWED}`) })])
    expect(await offchain.call('NAMES_0_1', 'resolve', [NAME])).toMatchObject({ code: 'unavailable' })
    expect(offchain.endings).toEqual(['refusedOffchain'])
    const words = world([resolver('only', async () => { throw failedSaying('Some resolver: the server is down') })])
    await words.call('NAMES_0_1', 'resolve', [NAME])
    expect(words.endings).toEqual(['failed'])
  })

  it('counts nothing for a read main makes for work no tab caused', async () => {
    const reading = world([resolver('only', { owner: null, provenance })])
    expect(await reading.background('NAMES_OWNER_0_1', 'owner', [NAME])).toMatchObject({ owner: null })
    expect(reading.endings).toEqual([])
  })

  it('counts nothing for a call refused before any provider was asked, or for a function that looks nothing up', async () => {
    const refused = world([resolver('only', { recipient: LOWER, provenance })])
    expect(await refused.call('NAMES_PAY_0_1', 'payTo', [NAME, 0x80000001])).toMatchObject({ code: 'invalid' })
    expect(await refused.call('NAMES_0_1', 'resolve', [42])).toMatchObject({ code: 'invalid' })
    expect(refused.endings).toEqual([])
    const unasked = world([])
    await unasked.call('NAMES_0_1', 'resolve', [NAME])
    expect(unasked.endings).toEqual([])
  })
})
