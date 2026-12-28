// What a request's address tells the page that sent it: only what the browser can read of it by itself, which is the same in every window. Whether the address is one of its coin is the person's
// Crypto to say, after the call has answered, and a private window asks none; so an address that is refused, or that nobody could judge, ends for the page as a payment the person closed.
import { describe, expect, it } from 'vitest'
import type { PayGrant } from '../../../broker/transport/pay-host.js'
import type { PaymentAccept } from '../../../contracts/index.js'
import type { PayeeJudge } from '../../../payments/types.js'
import { createPayRequests, PAYMENTS_OFF_WORDS, PRIVATE_WORDS, REFUSED_PAYEE_WORDS, UNJUDGED_PAYEE_WORDS } from '../pay-request.js'
import type { PaymentSheetInput, PaymentSheetResult } from '../pay-sheet.js'
import { PAYEES } from './payees.js'

const SITE = 'https://shop.example'
const TAB = { name: 'tab' }
const BTC_TO = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ETH_TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const bitcoin = (to: string): PaymentAccept => ({ code: 'BTC_0_1', to })
const ether = (to: string): PaymentAccept => ({ code: 'ETH_0_1', to })
const NOBODY: PayeeJudge = async () => await Promise.resolve('unjudged')

const turn = async (): Promise<void> => { for (let at = 0; at < 4; at += 1) await new Promise((resolve) => setImmediate(resolve)) }

function setup (over: { readonly payee?: PayeeJudge, readonly privateSession?: boolean } = {}) {
  const seen = { spent: 0, given: 0, granted: 0, judged: 0 }
  const notices: string[] = []
  const logs: string[] = []
  const closing: Array<() => void> = []
  const sheets: Array<{ readonly input: PaymentSheetInput, readonly end: (result: PaymentSheetResult) => void }> = []
  const commits = new Set<() => void>()
  const switches = { off: false, told: new Set<() => void>() }
  let fresh = true
  let count = 0
  const judge = over.payee ?? PAYEES
  const requests = createPayRequests({
    isTab: (sender) => sender === TAB,
    personInput: () => fresh,
    holdInput: () => () => { fresh = false; seen.spent += 1; return () => { fresh = true; seen.given += 1 } },
    servedUnprotected: async () => await Promise.resolve(false),
    watchDocument: (_tab, onChange) => { commits.add(onChange); return () => { commits.delete(onChange) } },
    watchSwitches: (onChange) => { switches.told.add(onChange); return () => { switches.told.delete(onChange) } },
    sheet: { show: async (input) => await new Promise((resolve) => { sheets.push({ input, end: resolve }) }) },
    notify: async (_tab, _origin, words) => { notices.push(words); await new Promise<void>((resolve) => { closing.push(resolve) }) },
    privateSession: over.privateSession === true,
    payee: () => async (asset, to) => { seen.judged += 1; return await judge(asset, to) },
    now: () => 1_800_000_000_000,
    randomId: () => `pay_${String(++count)}`,
    log: (message) => { logs.push(message) }
  })
  const grant = async (): Promise<PayGrant> => { seen.granted += 1; return await Promise.resolve({ signal: new AbortController().signal, release: () => {}, standardOff: () => switches.off }) }
  const begin = async (...accepts: PaymentAccept[]) => await requests.begin({ origin: SITE, request: { amount: { value: '0.001', unit: 'BTC' }, accepts }, sender: TAB, stillOn: () => true, grant, abandoned: new AbortController().signal })
  const status = async (id: string) => await requests.status({ origin: SITE, id, abandoned: new AbortController().signal })
  const closeNotice = async (): Promise<void> => { for (const done of closing.splice(0)) done(); await turn() }
  return { seen, notices, logs, sheets, commits, switches, begin, status, closeNotice, click: () => { fresh = true } }
}

/** Everything a page can see of one call in one window, and what became of its click: the person closes whatever was shown. */
async function told (over: Parameters<typeof setup>[0], accept: PaymentAccept): Promise<unknown> {
  const w = setup(over)
  const begun = await w.begin(accept).then((payment) => ({ payment }), (error: { code?: string, message?: string }) => ({ error: [error.code, error.message] }))
  const statuses: unknown[] = []
  if ('payment' in begun) {
    statuses.push(await w.status(begun.payment.id))
    await turn()
    statuses.push(await w.status(begun.payment.id))
    await w.closeNotice()
    statuses.push(await w.status(begun.payment.id))
  }
  return { begun, statuses, spent: w.seen.spent, given: w.seen.given, granted: w.seen.granted, sheets: w.sheets.length }
}

describe('what a page is told of the address it asked to be paid at', () => {
  it.each<[string, PaymentAccept, PayeeJudge, 'an id' | 'invalid']>([
    ['no address of Bitcoin', bitcoin('x'), PAYEES, 'an id'],
    ['a Bitcoin address nobody here can judge', bitcoin(BTC_TO), NOBODY, 'an id'],
    ['an Ethereum address nobody here can judge', ether(ETH_TO), NOBODY, 'an id'],
    ['no address of Ethereum', ether('x'), PAYEES, 'invalid'],
    ['an Ethereum address with a mistyped digit', ether('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'), PAYEES, 'invalid']
  ])('is the same in a private window and in a normal one for %s', async (_name, accept, payee, answer) => {
    const normal = await told({ payee }, accept)
    expect(normal).toEqual(await told({ payee, privateSession: true }, accept))
    expect(normal).toMatchObject(answer === 'invalid'
      ? { begun: { error: ['invalid', expect.stringContaining('not in the form of ETH_0_1')] }, spent: 1, given: 1, granted: 0 }
      : { begun: { payment: { id: 'pay_1' } }, statuses: [{ status: 'asking' }, { status: 'asking' }, { status: 'denied' }], spent: 1, given: 0, granted: 1, sheets: 0 })
  })
})

describe('what the person is told when the address cannot be paid', () => {
  it('is that the address is none of its coin when their Crypto refuses it, and that it could not be checked when nobody judged it', async () => {
    const refused = setup()
    await refused.begin(bitcoin('x'))
    await turn()
    expect(refused.notices).toEqual([REFUSED_PAYEE_WORDS])
    expect(refused.logs.join('\n')).toContain('not in the form of BTC_0_1')
    const silent = setup({ payee: NOBODY })
    await silent.begin(bitcoin(BTC_TO))
    await turn()
    expect(silent.notices).toEqual([UNJUDGED_PAYEE_WORDS])
    expect(`${silent.logs.join('\n')} ${UNJUDGED_PAYEE_WORDS}`).not.toMatch(/form|malformed|not an address/)
  })

  it('is the notice of a private window there, where no Crypto is asked', async () => {
    const w = setup({ privateSession: true })
    await w.begin(bitcoin('x'))
    await turn()
    expect(w.notices).toEqual([PRIVATE_WORDS])
    expect(w.seen.judged).toBe(0)
  })
})

describe('the sheet of a request whose payees are being judged', () => {
  /** A judge that answers when the test says so. */
  function waiting () {
    const answers: Array<(verdict: 'payable' | 'refused') => void> = []
    const payee: PayeeJudge = async () => await new Promise((resolve) => { answers.push(resolve) })
    return { payee, answer: async (verdict: 'payable' | 'refused'): Promise<void> => { for (const say of answers.splice(0)) say(verdict); await turn() } }
  }

  it('opens once they are, with the ways that can be paid, and a receipt that names one of those by its place in the request reads paid', async () => {
    const w = setup({ payee: async (asset) => await Promise.resolve(asset.code === 'BTC_0_1' ? 'unjudged' : 'payable') })
    const { id } = await w.begin(bitcoin(BTC_TO), ether(ETH_TO))
    await turn()
    expect(w.sheets[0]?.input.offer.accepts.map(({ index, to }) => [index, to])).toEqual([[1, ETH_TO]])
    w.sheets[0]?.end({ kind: 'confirmed', completion: Promise.resolve({ kind: 'paid', receipt: { accepted: 1, txid: '0xabc' } }) })
    await turn()
    expect(await w.status(id)).toEqual({ status: 'paid', receipt: { accepted: 1, txid: '0xabc' } })
  })

  it('holds the tab meanwhile, and never opens for a page that left', async () => {
    const judge = waiting()
    const w = setup({ payee: judge.payee })
    const { id } = await w.begin(bitcoin(BTC_TO))
    await turn()
    w.click()
    await expect(w.begin(bitcoin(BTC_TO))).rejects.toMatchObject({ code: 'limit' })
    for (const commit of [...w.commits]) commit()
    await turn()
    expect(await w.status(id)).toEqual({ status: 'denied' })
    await judge.answer('payable')
    expect(w.sheets).toEqual([])
    expect(w.notices).toEqual([])
  })

  it('never opens once the person switched payments off, and they are told why', async () => {
    const judge = waiting()
    const w = setup({ payee: judge.payee })
    const { id } = await w.begin(bitcoin(BTC_TO))
    await turn()
    w.switches.off = true
    for (const tell of [...w.switches.told]) tell()
    await turn()
    expect(await w.status(id)).toEqual({ status: 'denied' })
    expect(w.notices).toEqual([PAYMENTS_OFF_WORDS])
    await judge.answer('refused')
    expect(w.sheets).toEqual([])
    expect(w.notices).toEqual([PAYMENTS_OFF_WORDS])
  })

  it('says one thing alone when the switch goes off under the notice of an address that cannot be paid', async () => {
    const w = setup()
    await w.begin(bitcoin('x'))
    await turn()
    w.switches.off = true
    for (const tell of [...w.switches.told]) tell()
    await w.closeNotice()
    expect(w.notices).toEqual([REFUSED_PAYEE_WORDS])
  })
})
