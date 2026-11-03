import { describe, expect, it } from 'vitest'
import { installWebln } from '../webln.js'
import type { WeblnBridge, WeblnReply } from '../webln.js'

const SLOT = Symbol.for('orivon.internal-net')
const INVOICE = `lnbc21u1${'q'.repeat(60)}`

type Webln = Record<string, (...args: unknown[]) => Promise<unknown>>

/** A page's window as far as the installer touches it. */
function pageWindow (options: { callerIsPage?: (exclude: unknown) => boolean, slot?: boolean } = {}): Record<string | symbol, unknown> {
  const target: Record<string | symbol, unknown> = {}
  if (options.slot !== false) target[SLOT] = Object.freeze({ callerIsPage: options.callerIsPage ?? (() => true) })
  return target
}

function bridgeOf (reply: WeblnReply | (() => Promise<WeblnReply>)): WeblnBridge & { sent: string[] } {
  const sent: string[] = []
  return { sent, sendPayment: async (invoice) => { sent.push(invoice); return typeof reply === 'function' ? await reply() : reply } }
}

const PAID: WeblnReply = { ok: true, result: { preimage: 'ab'.repeat(32) } }

describe('installWebln', () => {
  it('defines window.webln writable and configurable, with the methods of the standard it answers and the ones it does not', () => {
    const target = pageWindow()
    installWebln(bridgeOf(PAID), target)
    expect(Object.getOwnPropertyDescriptor(target, 'webln')).toMatchObject({ writable: true, configurable: true, enumerable: true })
    const webln = target['webln'] as Webln
    for (const name of ['enable', 'sendPayment', 'getInfo', 'keysend', 'makeInvoice', 'signMessage', 'verifyMessage', 'lnurl']) expect(typeof webln[name]).toBe('function')
    expect(Object.isExtensible(webln)).toBe(true)
  })

  it('lets another wallet take the name', () => {
    const target = pageWindow()
    installWebln(bridgeOf(PAID), target)
    expect(() => { target['webln'] = { enable: async () => 'someone else' } }).not.toThrow()
  })

  it('resolves enable with nothing and asks nobody anything', async () => {
    const bridge = bridgeOf(PAID)
    const target = pageWindow()
    installWebln(bridge, target)
    await expect((target['webln'] as Webln)['enable']?.()).resolves.toBeUndefined()
    expect(bridge.sent).toEqual([])
  })

  it('rejects every other method with not supported, and sends nothing', async () => {
    const bridge = bridgeOf(PAID)
    const target = pageWindow()
    installWebln(bridge, target)
    const webln = target['webln'] as Webln
    for (const name of ['getInfo', 'keysend', 'makeInvoice', 'signMessage', 'verifyMessage', 'lnurl']) {
      await expect(webln[name]?.({ amount: 1 }), name).rejects.toThrow(new Error('not supported'))
    }
    expect(bridge.sent).toEqual([])
  })

  it('answers sendPayment with the preimage of the payment, as a plain object', async () => {
    const bridge = bridgeOf(PAID)
    const target = pageWindow()
    installWebln(bridge, target)
    const result = await (target['webln'] as Webln)['sendPayment']?.(INVOICE)
    expect(result).toEqual({ preimage: 'ab'.repeat(32) })
    expect(bridge.sent).toEqual([INVOICE])
  })

  it('rejects sendPayment with the words main gave, and with the one set of words when the bridge itself fails', async () => {
    const target = pageWindow()
    installWebln(bridgeOf({ ok: false, message: 'The payment was not made.' }), target)
    await expect((target['webln'] as Webln)['sendPayment']?.(INVOICE)).rejects.toThrow('The payment was not made.')
    const broken = pageWindow()
    installWebln({ sendPayment: async () => { throw new Error('/home/person/secret') } }, broken)
    const failure = await (broken['webln'] as Webln)['sendPayment']?.(INVOICE).catch((error: Error) => error) as Error
    expect(failure.message).toBe('The payment did not complete.')
  })

  it('rejects a request that is no string, an empty one and an over-long one before the bridge', async () => {
    const bridge = bridgeOf(PAID)
    const target = pageWindow()
    installWebln(bridge, target)
    const webln = target['webln'] as Webln
    for (const bad of [undefined, null, 42, {}, [], '', 'x'.repeat(4097)]) await expect(webln['sendPayment']?.(bad)).rejects.toThrow(/BOLT 11 payment request/)
    expect(bridge.sent).toEqual([])
  })

  it('refuses sendPayment when the caller is not the page\'s own script, and when there is no check to ask', async () => {
    const bridge = bridgeOf(PAID)
    const foreign = pageWindow({ callerIsPage: () => false })
    installWebln(bridge, foreign)
    await expect((foreign['webln'] as Webln)['sendPayment']?.(INVOICE)).rejects.toThrow(/could not be attributed/)
    const bare = pageWindow({ slot: false })
    installWebln(bridge, bare)
    await expect((bare['webln'] as Webln)['sendPayment']?.(INVOICE)).rejects.toThrow(/could not be attributed/)
    expect(bridge.sent).toEqual([])
  })

  it('does not read the page-caller check again: a slot planted later changes nothing', async () => {
    const bridge = bridgeOf(PAID)
    const target = pageWindow({ callerIsPage: () => false })
    installWebln(bridge, target)
    target[SLOT] = { callerIsPage: () => true }
    await expect((target['webln'] as Webln)['sendPayment']?.(INVOICE)).rejects.toThrow(/could not be attributed/)
  })
})
