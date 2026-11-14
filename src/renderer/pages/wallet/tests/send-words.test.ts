import { describe, expect, it } from 'vitest'
import { readRecipient } from '../../../../main/wallet/send-recipient.js'
import type { RecipientRefusal } from '../../../../main/wallet/send-recipient.js'
import { sendAssets } from '../../../../main/wallet/send-assets.js'
import type { SendAsset } from '../../../../main/wallet/send-assets.js'
import {
  NAME_CAUTION, SEND_PRIVATE_WORDS, SEND_RECHECK_NOTE, TYPED_CARD_WORDS, answererWords, beginRefusalWords, drawnText, lookupRefusalWords, nameCaution, proofWords, readAmount, sendStatusWords, thousands
} from '../views/send-words.js'
import type { AnswerFace } from '../views/send-words.js'

const asset = (id: string): SendAsset => {
  const found = sendAssets(true).find((candidate) => candidate.id === id)
  if (found === undefined) throw new Error(`no asset ${id}`)
  return found
}
const ETH = asset('ETH')
const USDC = asset('USDC')
const BTC = asset('BTC')
const SEPOLIA = asset('ETH@sepolia')

const answer = (over: Partial<AnswerFace> = {}): AnswerFace => ({ text: 'alice.eth', by: 'fixture', proven: false, kind: 'orivon', ...over })

describe('thousands', () => {
  it.each([[7, '7'], [999, '999'], [1000, '1,000'], [21345678, '21,345,678'], [1234567890, '1,234,567,890'], [0, '0']])('writes %d as %s, whatever the language of the computer', (block, words) => {
    expect(thousands(block)).toBe(words)
  })
})

describe('what the card says of who answered and whether it is proven', () => {
  it('says a proven answer was read from Ethereum, at a block written in groups of three', () => {
    expect(proofWords(answer({ proven: true, block: 21345678, by: "Orivon's ENS resolver", kind: 'orivon' }))).toBe('Proven: Orivon read it from Ethereum at block 21,345,678.')
    expect(proofWords(answer({ proven: true, block: 7 }))).toBe('Proven: Orivon read it from Ethereum at block 7.')
    expect(proofWords(answer({ proven: true }))).toBe('Proven: Orivon read it from Ethereum.')
  })

  it('says an answer an installed name resolver gave is not proven, and that Orivon cannot check it', () => {
    expect(proofWords(answer({ by: 'Fixture names', kind: 'installed' }))).toBe('Not proven. Fixture names, a name resolver you installed, answered, and Orivon cannot check its answer.')
  })

  it("says an answer Orivon's ENS gave without the light client is not proven", () => {
    expect(proofWords(answer({ by: 'fixture', kind: 'orivon' }))).toBe("Not proven. Orivon's ENS read it from fixture without the light client.")
  })

  it('says only what it knows when nothing says who answers the ending, and never calls that answer proven', () => {
    const words = proofWords(answer({ by: 'Somebody', kind: 'unknown' }))
    expect(words).toBe('Not proven. Somebody answered, and Orivon cannot check its answer.')
    expect(words).not.toMatch(/Proven:/)
  })

  it('never calls an answer proven unless main said so, whatever the kind or the block', () => {
    for (const kind of ['orivon', 'installed', 'unknown'] as const) expect(proofWords(answer({ kind, block: 5, proven: false }))).toMatch(/^Not proven\./)
  })

  it('has no proof line for an address the person typed: no one answered it', () => {
    expect(proofWords(answer({ kind: 'typed' }))).toBeNull()
  })

  it('names who answered with the kind of answerer beside it', () => {
    expect(answererWords(answer({ by: 'fixture', kind: 'orivon' }))).toBe("fixture (Orivon's ENS)")
    expect(answererWords(answer({ by: 'Fixture names', kind: 'installed' }))).toBe('Fixture names (a name resolver you installed)')
    expect(answererWords(answer({ by: 'Somebody', kind: 'unknown' }))).toBe('Somebody')
    expect(answererWords(answer({ kind: 'typed' }))).toBeNull()
  })

  it('spells a character that draws as blank in the name of an answerer', () => {
    expect(proofWords(answer({ by: 'Fix​ture', kind: 'installed' }))).toContain('Fix\\u{200b}ture')
    expect(answererWords(answer({ by: 'Fix‮ture', kind: 'orivon' }))).toBe("Fix\\u{202e}ture (Orivon's ENS)")
  })
})

describe('the name as the card shows it', () => {
  it('spells every character that draws as blank, so a name cannot hide what it holds', () => {
    expect(drawnText('al​ice.eth')).toBe('al\\u{200b}ice.eth')
    expect(drawnText('a‮b.eth')).toBe('a\\u{202e}b.eth')
    expect(drawnText('alice.eth')).toBe('alice.eth')
  })

  it('cautions about a name with a character outside a to z, 0 to 9, the hyphen and the dot', () => {
    expect(NAME_CAUTION).toBe('This name has characters outside a to z, 0 to 9 and the hyphen. Some look like others: check every letter.')
    for (const name of ['alice.eth', 'a-b.c0.eth', 'shop.fixturens', '0.eth']) expect(nameCaution(name), name).toBeNull()
    // A Cyrillic a, a zero-width space, a capital I that reads as an l, an emoji and an accent.
    for (const name of ['аlice.eth', 'al​ice.eth', 'Alice.eth', 'ali\u{1F600}ce.eth', 'café.eth']) expect(nameCaution(name), name).toBe(NAME_CAUTION)
  })
})

describe('the sentence for a lookup that gave no account', () => {
  it('says a name with no account for the coin of the asset, in the name of the coin', () => {
    expect(lookupRefusalWords('no-account', 'nobody.eth', ETH)).toBe('nobody.eth has no Ethereum account, so nothing can be sent to it.')
    expect(lookupRefusalWords('no-account', 'nobody.eth', SEPOLIA)).toBe('nobody.eth has no Sepolia account, so nothing can be sent to it.')
    expect(lookupRefusalWords('no-account', 'nobody.eth', BTC)).toBe('nobody.eth has no Bitcoin account, so nothing can be sent to it.')
  })

  it('says an invalid answer is a name the resolver does not take, or an answer that is no account of the coin', () => {
    expect(lookupRefusalWords('invalid', 'odd.eth', USDC)).toBe('Orivon cannot pay odd.eth: its name resolver does not take it as a name, or answered something that is not an Ethereum account.')
  })

  it('says nobody answered, and for which ending, in lower case with its dot', () => {
    const words = lookupRefusalWords('unavailable', 'Shop.Nothing', ETH)
    expect(words).toBe('Nobody answered which account Shop.Nothing is paid to. No resolver you have answers names ending in .nothing, or the first one is off or not working.')
  })

  it('says a slow resolver did not answer in time, and that too many lookups are asked at once', () => {
    expect(lookupRefusalWords('timeout', 'a.eth', ETH)).toBe('Your name resolver did not answer in time. Try again.')
    expect(lookupRefusalWords('limit', 'a.eth', ETH)).toBe('Orivon is answering too many lookups right now. Try again in a moment.')
  })

  it('has a sentence for a lookup that was cut short, and a plain one for a code it does not know', () => {
    expect(lookupRefusalWords('closed', 'a.eth', ETH)).toBe('The lookup ended before it was answered. Try again.')
    expect(lookupRefusalWords('toString', 'a.eth', ETH)).toBe('Orivon could not look this up, so nothing can be sent.')
  })

  it('spells a hidden character of the name in every sentence that repeats it', () => {
    for (const code of ['no-account', 'invalid', 'unavailable']) expect(lookupRefusalWords(code, 'al​ice.eth', ETH), code).toContain('al\\u{200b}ice.eth')
  })
})

/** One text for each code main gives a typed address it refuses, and the asset it is typed for. */
const TYPED: Record<RecipientRefusal, { text: string, asset: SendAsset }> = {
  checksum: { text: '0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045', asset: ETH },
  zero: { text: '0x0000000000000000000000000000000000000000', asset: ETH },
  'token-contract': { text: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', asset: USDC },
  'other-coin': { text: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', asset: ETH },
  testnet: { text: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', asset: ETH },
  'no-coin': { text: 'shop.alt', asset: { ...ETH, coinType: undefined } },
  unreadable: { text: 'qq zz', asset: ETH }
}

describe('the sentence for a typed address that is refused', () => {
  it.each(Object.entries(TYPED))('says %s in the words main gives it', (code, { text, asset: sent }) => {
    const reading = readRecipient(text, sent)
    expect(reading.kind).toBe('refused')
    if (reading.kind !== 'refused') return
    expect(reading.reason).toBe(code)
    expect(lookupRefusalWords(code, text, sent)).toBe(reading.words)
  })

  it('says an address of the other coin in both directions, and a contract of a token that is not the one being sent', () => {
    const toBitcoin = readRecipient('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', BTC)
    expect(toBitcoin).toMatchObject({ kind: 'refused', reason: 'other-coin' })
    if (toBitcoin.kind === 'refused') expect(lookupRefusalWords('other-coin', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', BTC)).toBe(toBitcoin.words)
    const dai = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
    const ofDai = readRecipient(dai, USDC)
    expect(ofDai).toMatchObject({ kind: 'refused', reason: 'token-contract' })
    if (ofDai.kind === 'refused') {
      expect(lookupRefusalWords('token-contract', dai, USDC)).toBe(ofDai.words)
      expect(ofDai.words).toContain('DAI')
    }
    const ofEther = readRecipient('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', ETH)
    if (ofEther.kind === 'refused') expect(lookupRefusalWords('token-contract', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', ETH)).toBe(ofEther.words)
  })

  it('never repeats the typed text, which may be an account of someone', () => {
    for (const [code, { text, asset: sent }] of Object.entries(TYPED)) expect(lookupRefusalWords(code, text, sent), code).not.toContain(text)
  })
})

describe('the words of a send that went on', () => {
  it('says each stage of the payment, and what was paid', () => {
    expect(sendStatusWords({ status: 'asking' }, null)).toBe('Waiting for your answer in the payment sheet.')
    expect(sendStatusWords({ status: 'paying' }, null)).toBe('Sending. This can take a moment.')
    expect(sendStatusWords({ status: 'paid', txid: 'abc123' }, null)).toBe('Sent. Transaction abc123.')
    expect(sendStatusWords({ status: 'denied' }, null)).toBe('The send was cancelled. Nothing was sent.')
    expect(sendStatusWords({ status: 'failed' }, null)).toBe('The send did not finish. Look at Activity before you try again.')
  })

  it('says a payment whose end could not be read may have been sent, never that it failed, and where to look before sending again', () => {
    const words = sendStatusWords({ status: 'unknown' }, 'alice.eth')
    expect(words).toBe('Orivon could not read how the payment ended, so it may have been sent. Check Payments in progress, under the wallet button in the toolbar, before you send again.')
    expect(words).toContain('could not read')
    expect(words).not.toMatch(/fail|did not finish|nothing was sent/i)
    expect(words).toContain('before you send again')
    expect(sendStatusWords({ status: 'unknown' }, null)).toBe(words)
  })

  it('says a name that changed, or could not be asked again, stopped the send with nothing sent', () => {
    expect(sendStatusWords({ status: 'changed' }, 'alice.eth')).toBe('The account alice.eth is paid to changed after you looked it up. Nothing was sent. Look the name up again before you send.')
    expect(sendStatusWords({ status: 'unread' }, 'alice.eth')).toBe('Orivon could not ask about alice.eth again, so nothing was sent. Try again when its name resolver answers.')
    expect(sendStatusWords({ status: 'expired' }, 'alice.eth')).toBe('This name was looked up too long ago: look it up again.')
  })

  it('spells a hidden character of the name, and says "the name" for a send with no name', () => {
    expect(sendStatusWords({ status: 'changed' }, 'al​ice.eth')).toContain('al\\u{200b}ice.eth')
    expect(sendStatusWords({ status: 'unread' }, null)).toBe('Orivon could not ask about the name again, so nothing was sent. Try again when its name resolver answers.')
  })

  it('has a plain line for a status it does not know, and never reads it as paid', () => {
    expect(sendStatusWords({ status: 'paid' } as never, null)).not.toMatch(/^Sent/)
    expect(sendStatusWords({ status: 'toString' } as never, null)).toBe('The send did not finish. Look at Activity before you try again.')
  })

  it('says why a send could not start', () => {
    expect(beginRefusalWords('stale')).toBe('This name was looked up too long ago: look it up again.')
    expect(beginRefusalWords('busy')).toBe('A payment is already waiting in this tab. Answer it first.')
    expect(beginRefusalWords('denied')).toBe('Orivon did not see you press Continue in this tab. Nothing was sent. Press it again.')
    expect(beginRefusalWords('invalid')).toBe('Orivon cannot send that amount. Nothing was sent.')
    expect(beginRefusalWords('unavailable')).toBe('Sending is not ready yet. Try again in a moment.')
    expect(beginRefusalWords('toString')).toBe('The send could not start. Nothing was sent.')
  })
})

describe('the amount', () => {
  it('is ready when it is a plain decimal of at most the asset\'s decimals, above zero', () => {
    expect(readAmount('0.01', ETH)).toEqual({ ok: true })
    expect(readAmount('1', USDC)).toEqual({ ok: true })
    expect(readAmount('0.000001', USDC)).toEqual({ ok: true })
    expect(readAmount('2.50', USDC)).toEqual({ ok: true })
  })

  it('says nothing for an amount not typed yet', () => {
    expect(readAmount('', ETH)).toEqual({ ok: false, words: null })
  })

  it('says what is wrong with an amount that is not one', () => {
    expect(readAmount('abc', ETH)).toEqual({ ok: false, words: 'Type the amount as a plain number, such as 0.5.' })
    for (const odd of ['-1', '1e3', '1,5', '0x10', ' 1', '1 ', '.5', '1.']) expect(readAmount(odd, ETH), odd).toEqual({ ok: false, words: 'Type the amount as a plain number, such as 0.5.' })
    expect(readAmount('0', ETH)).toEqual({ ok: false, words: 'The amount must be more than zero.' })
    expect(readAmount('0.0000001', USDC)).toEqual({ ok: false, words: 'USDC goes to 6 decimal places at most.' })
    expect(readAmount('1'.repeat(61), ETH)).toEqual({ ok: false, words: 'Type the amount as a plain number, such as 0.5.' })
    expect(readAmount('340282366920938463463374607431768211456', ETH)).toEqual({ ok: false, words: 'That amount is too large.' })
  })
})

describe('the notices', () => {
  it('says sending is not there in a private window, and what the card repeats under the form', () => {
    expect(SEND_PRIVATE_WORDS).toBe('Sending is not available in a private window. Open the wallet in a normal window to send.')
    expect(SEND_RECHECK_NOTE).toBe('Orivon looks the name up again right before you sign, and stops the send if the answer changed.')
    expect(TYPED_CARD_WORDS).toBe('An address you typed. Check every character before you send.')
  })
})
