import { bytesToHex } from 'viem'
import type { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import { encodeContenthash } from '../../../protocols/ens/contenthash-encode.js'
import { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER } from '../../../protocols/ens/manager.js'
import { NAMES_PRINCIPAL } from '../../../broker/policy/principal.js'
import { calldata, KEY, ME, NAME, NEW_ADDRESS, OLD_HASH, OTHER, RESOLVER, SITE, TX_BLOCK, ZERO, rig, signedChange } from './name-records-rig.js'
import type { Rig } from './name-records-rig.js'

const encoded = encodeContenthash(NEW_ADDRESS)
const NEW_HASH: Hex = encoded.ok ? bytesToHex(encoded.bytes) : '0x'
const TXID = '0x' // replaced once a signed change exists

const set = async (r: Rig, over: { name?: string, type?: string, value?: string } = {}): Promise<Awaited<ReturnType<Rig['records']['setRecord']>>> =>
  await r.records.setRecord(r.call, over.name ?? NAME, over.type ?? 'contenthash', over.value ?? NEW_ADDRESS)

const rejection = async (promise: Promise<unknown>): Promise<{ code?: string, message?: string }> => {
  try {
    await promise
  } catch (error) {
    return error as { code?: string, message?: string }
  }
  throw new Error('it did not reject')
}

const signs = (r: Rig): Rig['routed'] => r.routed.filter((one) => one.fn === 'signTransaction')
const sends = (r: Rig): Rig['routed'] => r.routed.filter((one) => one.fn === 'sendRawTransaction')
const txid = async (): Promise<string> => {
  const { readSignedTransaction } = await import('../../../wallet/eth/eth-signed.js')
  return readSignedTransaction(await signedChange(calldata(NEW_HASH)))?.txid ?? TXID
}

describe('changing where a name points, when the account manages it', () => {
  it('signs the resolver\'s setContenthash as the main address, sends what was signed, and reads the name again from the block that holds it', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    const answer = await set(r)
    expect(answer).toEqual({ status: 'seen', transaction: await txid(), value: NEW_ADDRESS, previous: expect.stringMatching(/^ipfs:\/\/b/), block: r.chain.blockAfter, proven: true })
    expect(r.routed.map((one) => `${one.code}.${one.fn}`)).toEqual(['ETH_0_1.getAddresses', 'ETH_0_1.signTransaction', 'ETH_NET_0_1.sendRawTransaction'])
    expect(signs(r)[0]?.args[0]).toEqual({ from: ME, to: RESOLVER, data: Uint8Array.from(Buffer.from(calldata(NEW_HASH).slice(2), 'hex')), chainId: 1 })
    expect(sends(r)[0]?.args[0]).toBeInstanceOf(Uint8Array)
  })

  it('makes every call as the names caller on behalf of the site, in the tab that asked and inside the time the call has', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    await set(r)
    for (const one of r.routed) {
      expect(one.principal).toBe(NAMES_PRINCIPAL)
      expect(one.options['parent']).toEqual({ caller: SITE, onBehalfOf: SITE, sender: 4, depth: 0, deadlineAt: r.call.deadlineAt })
      expect(one.options['signal']).toBe(r.call.signal)
    }
    for (const read of r.reads) expect(read.options).toMatchObject({ caller: NAMES_PRINCIPAL, onBehalfOf: SITE })
  })

  it('asks every read of one judgement at the block the first was answered at, and the read after the change at the newest block again', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    await set(r)
    const firstReceipt = r.reads.findIndex((one) => one.fn === 'getTransactionReceipt')
    const calls = (reads: Rig['reads']): unknown[] => reads.filter((one) => one.fn === 'call').map((one) => one.block)
    const judging = calls(r.reads.slice(0, firstReceipt))
    expect(judging.length).toBeGreaterThan(2)
    expect(judging).toEqual(['latest', ...judging.slice(1).map(() => `0x${r.chain.block.toString(16)}`)])
    const after = calls(r.reads.slice(firstReceipt))
    expect(after.length).toBeGreaterThan(2)
    expect(after).toEqual(['latest', ...after.slice(1).map(() => `0x${r.chain.blockAfter.toString(16)}`)])
  })

  it('holds what the wallet shows only while it signs: the name, the resolver, the value the name held and the addresses published for the site', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    r.state.published = [NEW_ADDRESS, 'https://not-an-address.example', `ipns://${KEY.toUpperCase()}`]
    await set(r)
    expect(r.held).toHaveLength(1)
    expect(r.held[0]).toEqual({ name: NAME, resolver: RESOLVER, previous: Uint8Array.from(Buffer.from(OLD_HASH.slice(2), 'hex')), previousProven: true, published: [NEW_ADDRESS, NEW_ADDRESS] })
    expect(r.book.find(SITE, { to: RESOLVER, data: calldata(NEW_HASH) })).toBeUndefined()
  })

  it('says the value it held was not checked when the light client did not check it', async () => {
    const r = rig({ contenthashAfter: NEW_HASH, proven: false })
    const answer = await set(r)
    expect(r.held[0]?.previousProven).toBe(false)
    expect(answer).toMatchObject({ status: 'seen', proven: false })
  })

  it('says the change was not checked when only the receipt was not, and when only the name was not', async () => {
    expect(await set(rig({ contenthashAfter: NEW_HASH, receiptProven: false }))).toMatchObject({ status: 'seen', proven: false })
    expect(await set(rig({ contenthashAfter: NEW_HASH, proven: false }))).toMatchObject({ status: 'seen', proven: false })
  })

  it('goes on with no published addresses when the browser cannot list them', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    r.state.published = new Error('the node is down')
    expect(await set(r)).toMatchObject({ status: 'seen' })
    expect(r.held[0]?.published).toEqual([])
  })

  it('writes the value as the one spelling of the address, whatever spelling the site used', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    const answer = await set(r, { value: `ipns://${KEY.toUpperCase()}`.replace('IPNS://', 'ipns://') })
    expect(answer).toMatchObject({ value: NEW_ADDRESS })
  })

  it('drops the cached resolution of the name once the transaction is sent, and again once the name is seen', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    await set(r)
    expect(r.forgotten).toEqual([NAME, NAME])
  })

  it('answers the previous value as null when the name held none', async () => {
    const r = rig({ contenthash: '0x', contenthashAfter: NEW_HASH })
    expect(await set(r)).toMatchObject({ status: 'seen', previous: null })
  })

  it('reads the receipt every few seconds, and stops waiting early enough for the answer to arrive', async () => {
    const r = rig({ receipt: 'never' }, { deadlineMs: 20_000 })
    const answer = await set(r)
    expect(answer.status).toBe('sent')
    expect(r.waits).toEqual([3_000, 3_000, 3_000, 3_000, 3_000, 1_000])
    expect(r.clock.now).toBeLessThanOrEqual(r.call.deadlineAt - 4_000)
  })
})

describe('what the answer says of a transaction that is not seen', () => {
  it('is sent, with the hash and the value, while the transaction is in no block', async () => {
    const r = rig({ receipt: 'never' }, { deadlineMs: 10_000 })
    expect(await set(r)).toEqual({ status: 'sent', transaction: await txid(), value: NEW_ADDRESS, previous: expect.stringMatching(/^ipfs:\/\/b/) })
    expect(r.forgotten).toEqual([NAME])
  })

  it('is failed, with the hash, when the transaction was mined and reverted', async () => {
    const r = rig({ receipt: 'reverted' })
    const answer = await set(r)
    expect(answer).toMatchObject({ status: 'failed', transaction: await txid(), value: NEW_ADDRESS })
    expect(answer).not.toHaveProperty('block')
  })

  it('is sent when the name still reads as before, and keeps reading until the call has no time left', async () => {
    const r = rig({ contenthashAfter: OLD_HASH }, { deadlineMs: 15_000 })
    expect((await set(r)).status).toBe('sent')
    expect(r.waits.length).toBeGreaterThan(2)
  })

  it('is not seen by a read from before the block that holds the transaction, even when that read shows the value', async () => {
    const r = rig({ contenthash: NEW_HASH, contenthashAfter: NEW_HASH, blockAfter: TX_BLOCK - 5 }, { deadlineMs: 15_000 })
    // The name already held the value and the node's newest verified block is older than the transaction's: nothing can be said of it yet.
    const answer = await set(r)
    expect(answer.status).toBe('sent')
  })

  it('is sent when the receipt cannot be read, and never fails for it', async () => {
    const r = rig({ contenthashAfter: NEW_HASH, receiptFails: true }, { deadlineMs: 15_000 })
    expect((await set(r)).status).toBe('sent')
  })
})

describe('when the account may not change the name', () => {
  it('answers not-manager and signs nothing for a name another account owns', async () => {
    const r = rig({ owner: OTHER, allowed: [] })
    expect(await set(r)).toEqual({ status: 'not-manager' })
    expect(signs(r)).toEqual([])
    expect(sends(r)).toEqual([])
    expect(r.forgotten).toEqual([])
  })

  it('answers not-manager for a name nobody owns', async () => {
    const r = rig({ owner: ZERO })
    expect(await set(r)).toEqual({ status: 'not-manager' })
    expect(signs(r)).toEqual([])
  })

  it('answers no-resolver for the owner of a name that has no resolver', async () => {
    const r = rig({ resolver: ZERO })
    expect(await set(r)).toEqual({ status: 'no-resolver' })
    expect(signs(r)).toEqual([])
  })

  it('signs for a manager the owner approved, as the resolver accepts the change from it', async () => {
    const r = rig({ owner: OTHER, allowed: [ME], contenthashAfter: NEW_HASH })
    expect(await set(r)).toMatchObject({ status: 'seen' })
    expect(signs(r)).toHaveLength(1)
  })

  it('answers unavailable in the words of the reason, and signs nothing, for a resolver whose change cannot be tried', async () => {
    const r = rig({ refuses: true })
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable', message: CANNOT_JUDGE_RESOLVER })
    expect(signs(r)).toEqual([])
  })

  it('answers unavailable in the words of the reason for a resolver that does not give its contenthash', async () => {
    const r = rig({ contenthash: 'reverts' })
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable', message: CANNOT_READ_RESOLVER })
    expect(signs(r)).toEqual([])
  })

  it('answers unavailable when the light client cannot read the chain, and asks the person nothing', async () => {
    const r = rig({ readsFail: true })
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable' })
    expect(signs(r)).toEqual([])
  })
})

describe('when the person does not confirm', () => {
  it('answers declined for Not now, with nothing sent and the name left as it was', async () => {
    const r = rig()
    r.router.sign = async () => { throw Object.assign(new Error('this call is not allowed'), { code: 'denied' }) }
    expect(await set(r)).toEqual({ status: 'declined' })
    expect(sends(r)).toEqual([])
    expect(r.forgotten).toEqual([])
    expect(r.book.find(SITE, { to: RESOLVER, data: calldata(NEW_HASH) })).toBeUndefined()
  })

  it.each(['closed', 'timeout', 'unavailable'])('passes on %s when the wallet ends that way, and sends nothing', async (code) => {
    const r = rig()
    r.router.sign = async () => { throw Object.assign(new Error('x'), { code }) }
    expect(await rejection(set(r))).toMatchObject({ code })
    expect(sends(r)).toEqual([])
    expect(r.book.find(SITE, { to: RESOLVER, data: calldata(NEW_HASH) })).toBeUndefined()
  })

  it('answers unavailable when the wallet gives no address, or one that is none', async () => {
    for (const addresses of [[], 'x', [42], ['0x12']]) {
      const r = rig()
      r.router.addresses = addresses
      expect(await rejection(set(r))).toMatchObject({ code: 'unavailable' })
      expect(signs(r)).toEqual([])
    }
  })

  it('answers unavailable when the wallet cannot be shown what the change is, and signs nothing', async () => {
    const r = rig()
    r.state.bookMissing = true
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable' })
    expect(signs(r)).toEqual([])
  })
})

describe('what the wallet gives back is checked before it is sent', () => {
  const cases: Array<[string, (data: Hex) => Promise<Uint8Array>]> = [
    ['another contract', async (data) => await signedChange(data, OTHER)],
    ['another call', async () => await signedChange(calldata(OLD_HASH))],
    ['another chain', async (data) => await signedChange(data, RESOLVER, { chainId: 5 })],
    ['a transfer of coins', async (data) => await signedChange(data, RESOLVER, { value: 1n })]
  ]
  it.each(cases)('refuses a transaction to %s', async (_label, make) => {
    const r = rig()
    r.router.sign = async (transaction) => await make(`0x${Buffer.from(transaction['data'] as Uint8Array).toString('hex')}`)
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable' })
    expect(sends(r)).toEqual([])
  })

  it.each([undefined, 'not bytes', Uint8Array.of(1, 2, 3)])('refuses %s', async (answer) => {
    const r = rig()
    r.router.sign = async () => answer
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable' })
    expect(sends(r)).toEqual([])
  })
})

describe('when the network does not take the transaction', () => {
  it.each(['unavailable', 'invalid', 'denied', 'limit'])('answers unavailable for a send that says %s: nothing was sent', async (code) => {
    const r = rig()
    r.router.send = async () => { throw Object.assign(new Error('x'), { code }) }
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable' })
    expect(r.forgotten).toEqual([])
  })

  it.each(['timeout', 'closed'])('goes on as sent for a send that ends %s, since the network may have it', async (code) => {
    const r = rig({ receipt: 'never' }, { deadlineMs: 10_000 })
    r.router.send = async () => { throw Object.assign(new Error('x'), { code }) }
    expect(await set(r)).toMatchObject({ status: 'sent', transaction: await txid() })
  })
})

describe('the wallet is told how the send of the bytes it signed ended', () => {
  it('hears sent, with the main address and the bytes it signed, once the network took them', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    await set(r)
    expect(r.told).toEqual([{ address: ME, raw: sends(r)[0]?.args[0], outcome: 'sent' }])
  })

  it.each(['unavailable', 'invalid', 'limit'])('hears not-sent for a send that says %s, because the network certainly did not take it', async (code) => {
    const r = rig()
    r.router.send = async () => { throw Object.assign(new Error('x'), { code }) }
    await rejection(set(r))
    expect(r.told.map((one) => one.outcome)).toEqual(['not-sent'])
  })

  it.each(['timeout', 'closed'])('hears unknown for a send that ends %s, because the network may have the bytes', async (code) => {
    const r = rig({ receipt: 'never' }, { deadlineMs: 10_000 })
    r.router.send = async () => { throw Object.assign(new Error('x'), { code }) }
    await set(r)
    expect(r.told.map((one) => one.outcome)).toEqual(['unknown'])
  })

  it('hears unknown for a send that ends denied, because a grant withdrawn while the call ran does not undo what the network took', async () => {
    const r = rig()
    r.router.send = async () => { throw Object.assign(new Error('x'), { code: 'denied' }) }
    await rejection(set(r))
    expect(r.told.map((one) => one.outcome)).toEqual(['unknown'])
  })

  it('hears not-sent, and sends nothing, for bytes that are not the change that was asked', async () => {
    const r = rig()
    r.router.sign = async () => await signedChange(calldata(NEW_HASH), OTHER)
    await rejection(set(r))
    expect(sends(r)).toEqual([])
    expect(r.told.map((one) => one.outcome)).toEqual(['not-sent'])
  })

  it('hears nothing when nothing was signed', async () => {
    const r = rig()
    r.router.sign = async () => { throw Object.assign(new Error('x'), { code: 'denied' }) }
    expect(await set(r)).toEqual({ status: 'declined' })
    expect(r.told).toEqual([])
  })
})

describe('a request that is none', () => {
  it.each([
    ['a record that is not the contenthash', { type: 'text' }],
    ['a value that is no address of the three kinds', { value: 'https://example.com' }],
    ['an address with a path', { value: 'ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8/index.html' }],
    ['an empty value', { value: '' }],
    ['a name that is not a .eth name', { name: 'example.com' }],
    ['a name that is not in normal form', { name: 'Site.eth' }]
  ])('is refused as invalid before anything is asked of anyone: %s', async (_label, over) => {
    const r = rig()
    expect((await rejection(set(r, over))).code).toBe('invalid')
    expect(r.routed).toEqual([])
    expect(r.reads).toEqual([])
    expect(r.lines).toEqual(['[names] record change: invalid'])
  })
})

describe('the count of changes in the report', () => {
  it('counts each ending once, by its outcome', async () => {
    const seen = rig({ contenthashAfter: NEW_HASH })
    await set(seen)
    const sentOnly = rig({ receipt: 'never' }, { deadlineMs: 8_000 })
    await set(sentOnly)
    const failed = rig({ receipt: 'reverted' })
    await set(failed)
    const refused = rig({ owner: OTHER, allowed: [] })
    await set(refused)
    const noResolver = rig({ resolver: ZERO })
    await set(noResolver)
    const declined = rig()
    declined.router.sign = async () => { throw Object.assign(new Error('x'), { code: 'denied' }) }
    await set(declined)
    expect([seen, sentOnly, failed, refused, noResolver, declined].map((one) => one.stats.reading())).toEqual([
      expect.objectContaining({ seen: 1 }), expect.objectContaining({ sent: 1 }), expect.objectContaining({ failed: 1 }),
      expect.objectContaining({ 'not-manager': 1 }), expect.objectContaining({ 'no-resolver': 1 }), expect.objectContaining({ declined: 1 })
    ])
    for (const one of [seen, sentOnly, failed, refused, noResolver, declined]) {
      expect(Object.values(one.stats.reading()).reduce((sum, count) => sum + count, 0)).toBe(1)
    }
  })

  it('counts a change that could not be judged, one the wallet could not sign and one the network did not take, each apart', async () => {
    const unjudged = rig({ refuses: true })
    await rejection(set(unjudged))
    const walletless = rig()
    walletless.router.addresses = []
    await rejection(set(walletless))
    const broken = rig()
    broken.router.send = async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }) }
    await rejection(set(broken))
    const unreachable = rig({ readsFail: true })
    await rejection(set(unreachable))
    expect(unjudged.stats.reading()).toMatchObject({ unjudged: 1 })
    expect(walletless.stats.reading()).toMatchObject({ wallet: 1 })
    expect(broken.stats.reading()).toMatchObject({ unreachable: 1 })
    expect(unreachable.stats.reading()).toMatchObject({ unreachable: 1 })
  })

  it('counts a call that ended before the person answered as stopped', async () => {
    const r = rig()
    const controller = new AbortController()
    r.call = { ...r.call, signal: controller.signal }
    r.router.sign = async () => { controller.abort(); throw Object.assign(new Error('x'), { code: 'closed' }) }
    await rejection(set(r))
    expect(r.stats.reading()).toMatchObject({ stopped: 1 })
  })

  it('counts a call that ended while a stage failed as stopped, whatever the stage', async () => {
    const r = rig()
    const controller = new AbortController()
    r.call = { ...r.call, signal: controller.signal }
    r.router.send = async () => { controller.abort(); throw Object.assign(new Error('x'), { code: 'unavailable' }) }
    await rejection(set(r))
    expect(r.stats.reading()).toMatchObject({ stopped: 1, unreachable: 0 })
  })

  it('counts what the judgement found of a name it let through: the registry, the entry, the setter and the resolver it met', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    await set(r)
    expect(r.stats.judgements()).toMatchObject({ registry: { v1: 1, v2: 0 }, entry: { own: 1, ancestor: 0 }, setter: { name: 0, node: 1 }, resolver: { direct: 0, mirrored: 1 }, records: { inherited: 0, unknown: 0 } })
    expect(Object.values(r.stats.judgements().unjudged).every((count) => count === 0)).toBe(true)
  })

  it('counts a name that is not the person\'s as judged only when it could be changed', async () => {
    const r = rig({ owner: OTHER })
    await set(r)
    expect(r.stats.judgements().registry).toEqual({ v1: 0, v2: 0 })
  })

  it('counts the reason a name could not be judged, in the fixed word of it', async () => {
    const refused = rig({ refuses: true })
    await rejection(set(refused))
    const unread = rig({ contenthash: 'reverts' })
    await rejection(set(unread))
    expect(refused.stats.judgements().unjudged).toMatchObject({ 'resolver-not-judged': 1, 'v2-refuses': 0 })
    expect(unread.stats.judgements().unjudged).toMatchObject({ 'resolver-not-read': 1 })
    expect(refused.lines).toContain('[names] record judged: not judged, resolver-not-judged')
  })

  it.each([
    ['owner', 'a registry that does not answer', { interfere: ({ fn }: { fn: string }) => fn === 'owner' ? 'revert' as const : undefined }, CANNOT_READ_OWNER],
    ['resolver-not-found', 'resolution that cannot say which resolver reads the name', { interfere: ({ fn }: { fn: string }) => fn === 'requireResolver' ? 'lookup' as const : undefined }, CANNOT_FIND_RESOLVER],
    ['resolver-not-judged', 'a resolver that refuses the owner', { refuses: true }, CANNOT_JUDGE_RESOLVER],
    ['resolver-not-read', 'a resolver that does not give its contenthash', { contenthash: 'reverts' as const }, CANNOT_READ_RESOLVER]
  ])('counts %s for %s, and no other reason', async (reason, _what, over, words) => {
    const r = rig(over)
    expect(await rejection(set(r))).toMatchObject({ code: 'unavailable', message: words })
    const counted = Object.entries(r.stats.judgements().unjudged).filter(([, count]) => count > 0)
    expect(counted).toEqual([[reason, 1]])
  })

  it('writes no name, address, value or transaction in the log', async () => {
    const r = rig({ contenthashAfter: NEW_HASH })
    await set(r)
    const text = r.lines.join('\n')
    for (const secret of [NAME, KEY, ME, RESOLVER, SITE, NEW_ADDRESS, await txid()]) expect(text.toLowerCase()).not.toContain(secret.toLowerCase())
    expect(r.lines).toEqual(['[names] record judged: registry v1, entry own, setter node, resolver mirrored', '[names] record change: seen'])
  })
})
