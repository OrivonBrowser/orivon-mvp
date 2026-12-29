import { describe, expect, it } from 'vitest'
import { isOwnSendRoot, ownSendPayer, ownSendRootOf, ownSendTokenOf } from '../own-send-origin.js'
import { createSendBook, OWN_SEND_ORIGIN } from '../send-book.js'
import type { PaidAsset, SendEntry } from '../send-book.js'

const PAYEE = '0x2222222222222222222222222222222222222222'
const ELSEWHERE = '0x3333333333333333333333333333333333333333'
const BITCOIN_ACCOUNT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

const TOKEN = 'send-token-1'
/** The payer a payment of the entry made by `entry()` carries to the signature. */
const PAYER = ownSendPayer(TOKEN)

const ETHER: PaidAsset = { kind: 'ether', chainId: 1 }
const BITCOIN: PaidAsset = { kind: 'bitcoin' }
/** An entry of an account the person typed, paid 5 wei of Ether unless a test says otherwise. */
const entry = (account: string, over: Record<string, unknown> = {}): SendEntry =>
  ({ kind: 'typed', token: TOKEN, account, asset: ETHER, amount: 5n, rows: [{ label: 'Paid to', value: 'alice.example' }], cautions: ['Not proven'], ...over }) as SendEntry
const held = (book: ReturnType<typeof createSendBook>, value: SendEntry): { release: () => void } => {
  const result = book.hold(value)
  if (!result.ok) throw new Error(result.reason)
  return result
}

describe('what holds an entry, and what releases it', () => {
  it('finds nothing for another origin', () => {
    const book = createSendBook()
    held(book, entry(PAYEE))
    expect(book.find('https://shop.example', 'ETH_0_1')).toBeUndefined()
    expect(book.find('orivon://wallet/', 'ETH_0_1')).toBeUndefined()
    expect(book.find('internal:wallet', 'ETH_0_1')).toBeUndefined()
    expect(book.find(`https://shop.example#${TOKEN}`, 'ETH_0_1')).toBeUndefined()
  })

  it('finds nothing once the entry is released, and releasing twice is harmless', () => {
    const book = createSendBook()
    const first = held(book, entry(PAYEE))
    expect(book.find(PAYER, 'ETH_0_1')).toBeDefined()
    first.release()
    expect(book.find(PAYER, 'ETH_0_1')).toBeUndefined()
    first.release()
    const second = held(book, entry(PAYEE, { cautions: ['Second'] }))
    first.release()
    expect(book.find(PAYER, 'ETH_0_1')?.cautions).toEqual(['Second'])
    second.release()
    expect(book.find(PAYER, 'ETH_0_1')).toBeUndefined()
  })

  it('says whether an entry is held now: while it is, never after its release, and never of an entry another one replaced', () => {
    const book = createSendBook()
    const mine = entry(PAYEE)
    expect(book.holds(mine)).toBe(false)
    const first = held(book, mine)
    expect(book.holds(mine)).toBe(true)
    expect(book.holds(entry(PAYEE))).toBe(false)
    first.release()
    expect(book.holds(mine)).toBe(false)
    const again = entry(PAYEE)
    held(book, again)
    expect(book.holds(mine)).toBe(false)
    expect(book.holds(again)).toBe(true)
  })

  it('refuses a second hold of an account already held, until the first is released', () => {
    const book = createSendBook()
    const first = held(book, entry(PAYEE))
    expect(book.hold(entry(PAYEE))).toEqual({ ok: false, reason: 'busy' })
    first.release()
    expect(book.hold(entry(PAYEE)).ok).toBe(true)
  })

  it('holds two accounts at once, and one account of each coin', () => {
    const book = createSendBook()
    const one = held(book, entry(PAYEE))
    expect(book.hold(entry(ELSEWHERE)).ok).toBe(true)
    expect(book.hold(entry(BITCOIN_ACCOUNT, { asset: BITCOIN })).ok).toBe(true)
    one.release()
  })

  it('keeps what the entry carried, and the recheck a name entry was given', () => {
    const book = createSendBook()
    const recheck = async (): Promise<string | undefined> => undefined
    const mine = entry(PAYEE, { kind: 'name', recheck, rows: [{ label: 'Account', value: PAYEE }] })
    held(book, mine)
    const found = book.find(PAYER, 'ETH_0_1')
    expect(found?.kind === 'name' ? found.recheck : undefined).toBe(recheck)
    expect(found?.rows).toEqual([{ label: 'Account', value: PAYEE }])
  })
})

describe('an entry belongs to the payment its send began', () => {
  it('is found for the payer that carries its token, and for no other payer of the wallet page', () => {
    const book = createSendBook()
    const mine = entry(PAYEE)
    held(book, mine)
    expect(book.find(ownSendPayer(TOKEN), 'ETH_0_1')).toBe(mine)
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1')).toBeUndefined()
    expect(book.find(ownSendPayer('another-send'), 'ETH_0_1')).toBeUndefined()
    expect(book.find(`${OWN_SEND_ORIGIN}#`, 'ETH_0_1')).toBeUndefined()
  })

  it('is not found for the payment of another send that pays the same account, the same asset and the same amount', () => {
    const book = createSendBook()
    const first = held(book, entry(PAYEE))
    first.release()
    const second = entry(PAYEE, { token: 'second-send' })
    held(book, second)
    expect(book.find(ownSendPayer(TOKEN), 'ETH_0_1')).toBeUndefined()
    expect(book.find(ownSendPayer('second-send'), 'ETH_0_1')).toBe(second)
  })

  it('is read as a payer of the wallet page only when the token follows the mark', () => {
    expect(ownSendTokenOf(ownSendPayer(TOKEN))).toBe(TOKEN)
    expect(ownSendTokenOf(OWN_SEND_ORIGIN)).toBeUndefined()
    expect(ownSendTokenOf(`${OWN_SEND_ORIGIN}#`)).toBeUndefined()
    expect(ownSendTokenOf('https://shop.example')).toBeUndefined()
    expect(isOwnSendRoot(ownSendPayer(TOKEN))).toBe(true)
    expect(isOwnSendRoot(OWN_SEND_ORIGIN)).toBe(true)
    expect(isOwnSendRoot('orivon://wallet-two')).toBe(false)
    expect(isOwnSendRoot('https://wallet')).toBe(false)
    expect(ownSendRootOf(ownSendPayer(TOKEN))).toBe(OWN_SEND_ORIGIN)
    expect(ownSendRootOf('https://shop.example')).toBe('https://shop.example')
  })
})

describe('an entry is a typed account or a name that is read again', () => {
  const base = { token: TOKEN, account: PAYEE, asset: ETHER, amount: 5n, rows: [], cautions: [] }

  it('takes a name entry only with the check that reads the name again, and a typed entry with none', () => {
    const book = createSendBook()
    // @ts-expect-error a name entry must carry its recheck
    book.hold({ ...base, kind: 'name' })
    // @ts-expect-error a typed entry has nothing to read again
    book.hold({ ...base, account: ELSEWHERE, kind: 'typed', recheck: async () => undefined })
    expect(book.hold({ ...base, account: '0x5555555555555555555555555555555555555555', kind: 'name', recheck: async () => undefined }).ok).toBe(true)
    expect(book.hold({ ...base, account: '0x6666666666666666666666666666666666666666', kind: 'typed' }).ok).toBe(true)
  })
})

describe('the send book alone', () => {
  it('finds an entry by the payer\'s token and the coin of its asset, reading no byte', () => {
    const book = createSendBook()
    const mine = entry(PAYEE)
    held(book, mine)
    expect(book.find(PAYER, 'ETH_0_1')).toBe(mine)
    expect(book.find(PAYER, 'BTC_0_1')).toBeUndefined()
    expect(book.find(ownSendPayer('another-send'), 'ETH_0_1')).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1')).toBeUndefined()
  })
})
