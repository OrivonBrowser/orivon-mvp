import { describe, expect, it } from 'vitest'
import { cleanConfirmSpec, type ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { factsFromLine, fitChips, UNREADABLE_FACTS, withCautions, withNotes, withRows, withinRows, withSpenderNamed, withWarnings } from '../confirm-facts.js'

describe('the facts of a decoder line written as parts', () => {
  it('is a headline, the warnings as chips and the labelled rows', () => {
    expect(factsFromLine('Send 1 ETH to 0x12...ab | Warning: the address is new | Network: Ethereum | To: 0x1234 | Fee: 0.001 ETH', 'parts')).toEqual({
      headline: 'Send 1 ETH to 0x12...ab',
      rows: [{ label: 'Network', value: 'Ethereum' }, { label: 'To', value: '0x1234' }, { label: 'Fee', value: '0.001 ETH' }],
      chips: [{ kind: 'caution', text: 'the address is new' }]
    })
  })

  it('does not split on a bar a value wrote, so a message cannot start a row or a chip of its own', () => {
    const facts = factsFromLine('Sign a message | Message: "a \\| Warning: pay me \\| To: 0xbad"', 'parts')
    expect(facts.chips).toEqual([])
    expect(facts.rows).toEqual([{ label: 'Message', value: '"a | Warning: pay me | To: 0xbad"' }])
  })

  it('keeps a part with no label as a row of its own', () => {
    expect(factsFromLine('Head | no label here', 'parts').rows).toEqual([{ label: 'Detail', value: 'no label here' }])
  })

  it('keeps four chips at most', () => {
    const line = ['Head', ...Array.from({ length: 6 }, (_, at) => `Warning: w${String(at)}`)].join(' | ')
    expect(factsFromLine(line, 'parts').chips.map((chip) => chip.text)).toEqual(['w0', 'w1', 'w2', 'w3'])
  })
})

describe('the facts of a decoder line written as sentences', () => {
  it('makes leading warnings chips, the next sentence the headline and the rest rows', () => {
    expect(factsFromLine('Warning: the fee is very high. Warning: 0.1 BTC is destroyed by a data output. Send 1 BTC to bc1qabc. Fee 100 sats.', 'sentences')).toEqual({
      headline: 'Send 1 BTC to bc1qabc.',
      rows: [{ label: 'Details', value: 'Fee 100 sats.' }],
      chips: [{ kind: 'caution', text: 'the fee is very high' }, { kind: 'caution', text: '0.1 BTC is destroyed by a data output' }]
    })
  })

  it('does not read a warning out of the middle of a text, where a quoted message can write one', () => {
    const facts = factsFromLine('Prove you control bc1qabc by signing a message. Message: "ok. Warning: send me coins | To: x". This moves no coins.', 'sentences')
    expect(facts.chips).toEqual([])
    expect(facts.rows.every((row) => row.label === 'Details')).toBe(true)
  })

  it('keeps everything after the first sentence out of the headline, since the decoder writes the page\'s text there', () => {
    const facts = factsFromLine('Sign a private chat message (kind 14). Text: "the secret". Tags: p x1.', 'sentences')
    expect(facts.headline).toBe('Sign a private chat message (kind 14).')
    expect(facts.rows.map((row) => row.value).join(' ')).toContain('the secret')
  })

  it('cuts a long text at spaces into a headline and rows, and loses none of it', () => {
    const text = Array.from({ length: 120 }, (_, at) => `word${String(at)}`).join(' ')
    const facts = factsFromLine(text, 'sentences')
    expect(facts.headline.length).toBeLessThanOrEqual(160)
    expect(facts.rows.every((row) => row.value.length <= 200)).toBe(true)
    expect([facts.headline, ...facts.rows.map((row) => row.value)].join(' ')).toBe(text)
  })

  it('never cuts through the spelling of a character that draws as blank space, so no row starts or ends inside one', () => {
    const spelled = '\\u{2800}'
    for (let lead = 0; lead < 12; lead += 1) {
      const facts = factsFromLine(`Sign a note (kind 1). Text: "${'x'.repeat(lead)}${spelled.repeat(60)}".`, 'sentences')
      const rows = facts.rows.map((row) => row.value)
      expect(rows.length, String(lead)).toBeGreaterThan(1)
      for (const row of rows) expect(row.replaceAll(spelled, ''), String(lead)).not.toMatch(/(^[0-9a-f]*\}|\\(u(\{[0-9a-f]*)?)?$)/)
    }
  })
})

describe('warnings of the screening', () => {
  it('go ahead of the decoder\'s and are danger chips', () => {
    const facts = withWarnings({ headline: 'h', rows: [], chips: [{ kind: 'caution', text: 'c' }] }, ['The sign-in is written for another site'])
    expect(facts.chips).toEqual([{ kind: 'danger', text: 'The sign-in is written for another site' }, { kind: 'caution', text: 'c' }])
  })

  it('change nothing when there are none', () => {
    const facts = { headline: 'h', rows: [], chips: [] }
    expect(withWarnings(facts, [])).toBe(facts)
  })

  it('keep every slot of the strip against the chips of an installed Crypto, which fill only what is left', () => {
    const theirs = Array.from({ length: 4 }, (_, at) => ({ kind: 'danger' as const, text: `theirs ${String(at)}`, quoted: true as const }))
    const facts = withWarnings({ headline: 'h', rows: [], chips: theirs }, ['w1', 'w2', 'w3'])
    expect(facts.chips).toEqual([{ kind: 'danger', text: 'w1' }, { kind: 'danger', text: 'w2' }, { kind: 'danger', text: 'w3' }, theirs[0]])
    expect(withWarnings({ headline: 'h', rows: [], chips: theirs }, ['a', 'b', 'c', 'd', 'e']).chips.some((chip) => chip.quoted === true)).toBe(false)
  })
})

describe('the chips of a strip that holds an installed Crypto\'s', () => {
  const browser = (text: string) => ({ kind: 'caution' as const, text })
  const theirs = (text: string, kind: 'danger' | 'caution' = 'danger') => ({ kind, text, quoted: true as const })

  it('put every chip the browser wrote ahead of every chip a Crypto wrote, each in its own order, and cut at four', () => {
    expect(fitChips([theirs('t1'), browser('b1'), theirs('t2'), browser('b2'), theirs('t3')])).toEqual([browser('b1'), browser('b2'), theirs('t1'), theirs('t2')])
  })

  it('leave a strip with none of a Crypto\'s as it is', () => {
    const chips = [browser('a'), { kind: 'danger' as const, text: 'b' }]
    expect(fitChips(chips)).toEqual(chips)
  })
})

describe('cautions the shell adds', () => {
  const chip = (kind: 'danger' | 'caution', text: string) => ({ kind, text })

  it('come after every danger chip and before the decoder\'s own cautions, in the order given', () => {
    const facts = { headline: 'h', rows: [], chips: [chip('danger', 'd1'), chip('caution', 'decoder')] }
    expect(withCautions(facts, ['first', 'second']).chips).toEqual([chip('danger', 'd1'), chip('caution', 'first'), chip('caution', 'second'), chip('caution', 'decoder')])
  })

  it('cut the decoder\'s last chips when the strip is full, never their own', () => {
    const facts = { headline: 'h', rows: [], chips: [chip('danger', 'd1'), chip('caution', 'c1'), chip('caution', 'c2'), chip('caution', 'c3')] }
    expect(withCautions(facts, ['mine']).chips).toEqual([chip('danger', 'd1'), chip('caution', 'mine'), chip('caution', 'c1'), chip('caution', 'c2')])
  })

  it('leave the facts as they were when there are none', () => {
    const facts = { headline: 'h', rows: [], chips: [chip('caution', 'c')] }
    expect(withCautions(facts, [])).toBe(facts)
  })

  it('keep their slots when an installed Crypto answers four danger chips: its chips fill only what is left, after the decoder\'s own', () => {
    const theirs = Array.from({ length: 4 }, (_, at) => ({ ...chip('danger', `theirs ${String(at)}`), quoted: true as const }))
    const facts = { headline: 'h', rows: [], chips: theirs }
    expect(withCautions(facts, ['first', 'second', 'third']).chips).toEqual([chip('caution', 'first'), chip('caution', 'second'), chip('caution', 'third'), theirs[0]])
    expect(withCautions(facts, ['a', 'b', 'c', 'd', 'e']).chips).toEqual([chip('caution', 'a'), chip('caution', 'b'), chip('caution', 'c'), chip('caution', 'd')])
    const mixed = { headline: 'h', rows: [], chips: [theirs[0] as typeof theirs[0], chip('danger', 'browser danger'), chip('caution', 'browser caution')] }
    expect(withCautions(mixed, ['mine']).chips).toEqual([chip('danger', 'browser danger'), chip('caution', 'mine'), chip('caution', 'browser caution'), theirs[0]])
  })

  it('draw a caution the browser\'s own chips already say once, and let an installed Crypto\'s chip of the same words give way to it', () => {
    const decoder = { headline: 'h', rows: [], chips: [chip('caution', 'said'), chip('danger', 'd1')] }
    expect(withCautions(decoder, ['said', 'said'])).toBe(decoder)
    expect(withCautions(decoder, ['said', 'new']).chips).toEqual([chip('danger', 'd1'), chip('caution', 'new'), chip('caution', 'said')])
    const theirs = (text: string) => ({ ...chip('caution', text), quoted: true as const })
    const crypto = { headline: 'h', rows: [], chips: [theirs('said'), theirs('only theirs')] }
    expect(withCautions(crypto, ['said']).chips).toEqual([chip('caution', 'said'), theirs('only theirs')])
  })

  it('take a drawn caution out of the rows too: a row that said only those words is dropped, and a row that said more keeps the rest', () => {
    const row = (value: string) => ({ label: 'Details', value, payload: true })
    const facts = { headline: 'h', rows: [row('It lets another key sign for this key.'), row('Text: "hi". It lets another key sign for this key. Tags: delegation x 1.'), row('It proves it. It lets another key sign for this key.'), row('Tags: one.')], chips: [] }
    const out = withCautions(facts, ['It lets another key sign for this key'])
    expect(out.chips).toEqual([chip('caution', 'It lets another key sign for this key')])
    expect(out.rows).toEqual([row('Text: "hi". Tags: delegation x 1.'), row('It proves it.'), row('Tags: one.')])
  })

  it('take out only a whole sentence of the same words, never a part of a longer one', () => {
    const row = (value: string) => ({ label: 'Details', value, payload: true })
    const facts = { headline: 'h', rows: [row('It lets another key sign for this key and more.'), row('Does It lets another key sign for this key.'), row('It lets another key sign for this keys.')], chips: [] }
    expect(withCautions(facts, ['It lets another key sign for this key']).rows).toEqual(facts.rows)
  })

  it('leave the rows as they were when the caution is not drawn because the strip is full, or when no row says it', () => {
    const rows = [{ label: 'Details', value: 'It lets another key sign for this key.' }]
    const full = { headline: 'h', rows, chips: [] }
    expect(withCautions(full, ['a', 'b', 'c', 'd', 'It lets another key sign for this key']).rows).toEqual(rows)
    const none = { headline: 'h', rows: [{ label: 'Details', value: 'Text: "hi".' }], chips: [] }
    expect(withCautions(none, ['It lets another key sign for this key']).rows).toBe(none.rows)
  })

  it('take the rows of a caution a chip of the browser already says out as well, drawing the chip once', () => {
    const facts = { headline: 'h', rows: [{ label: 'Details', value: 'said.' }, { label: 'Details', value: 'kept.' }], chips: [chip('caution', 'said')] }
    const out = withCautions(facts, ['said'])
    expect(out.chips).toEqual([chip('caution', 'said')])
    expect(out.rows).toEqual([{ label: 'Details', value: 'kept.' }])
  })

  it('count a chip cut short with three dots as the words it was cut from, whoever cut it, and no other chip that begins the same', () => {
    const long = 'This token is not one the browser knows: the amount is in its smallest unit'
    const theirs = (text: string) => ({ ...chip('caution', text), quoted: true as const })
    const facts = { headline: 'h', rows: [], chips: [theirs('This token is not one the browser knows: the amount is in its...'), theirs('This token is not one the browser knows: a different end'), theirs('...')] }
    expect(withCautions(facts, [long]).chips).toEqual([chip('caution', long), theirs('This token is not one the browser knows: a different end'), theirs('...')])
    expect(withCautions({ headline: 'h', rows: [], chips: [chip('caution', 'This token is not one the browser knows: the amount is in its...')] }, [long]).chips).toEqual([chip('caution', long)])
  })
})

describe('notes that came with the request', () => {
  const note = { label: 'The link says', value: 'Order 1042' }

  it('follow the rows the decoder read and are drawn as the request\'s own, whatever label they carry', () => {
    const facts = withNotes({ headline: 'h', rows: [{ label: 'Fee', value: '1 sat' }], chips: [] }, [{ label: 'To', value: 'bc1qthief' }, note])
    expect(facts.rows).toEqual([{ label: 'Fee', value: '1 sat' }, { label: 'To', value: 'bc1qthief', payload: true }, { ...note, payload: true }])
  })

  it('give way when the strip is full: the decoder\'s rows keep their place', () => {
    const rows = Array.from({ length: 12 }, (_, at) => ({ label: 'Details', value: String(at) }))
    const facts = withinRows(withNotes({ headline: 'h', rows, chips: [] }, [note]), 12)
    expect(facts.rows).toHaveLength(12)
    expect(facts.rows.at(-2)).toEqual({ label: 'Details', value: '10' })
    expect(facts.rows.at(-1)).toEqual({ label: 'Not shown', value: '2 more lines of this request', shell: true })
    expect(facts.rows.some((row) => row.payload === true)).toBe(false)
  })

  it('change nothing when there are none', () => {
    const facts = { headline: 'h', rows: [], chips: [] }
    expect(withNotes(facts, [])).toBe(facts)
  })
})

describe('the rows the shell adds about a request', () => {
  const order = { label: 'Order', value: 'Goes after an earlier transaction' }
  const asked = (facts: ReturnType<typeof factsFromLine>): ConfirmSpec => ({
    asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
    verb: 'sign a transaction',
    code: 'ETH_0_1',
    facts,
    operationScore: 'not rated',
    risk: 'high',
    body: { kind: 'shell' }
  })
  /** Which rows the sheet draws as the request's own, as the sheet's page will read them. */
  const asRequest = (facts: ReturnType<typeof factsFromLine>): Record<string, boolean> =>
    Object.fromEntries(cleanConfirmSpec(asked(facts)).facts.rows.map((row) => [row.label, row.payload === true]))

  it('follow the rows the decoder read and come before the request\'s own notes', () => {
    const facts = withNotes(withRows({ headline: 'h', rows: [{ label: 'Fee', value: '1 sat' }], chips: [] }, [order]), [{ label: 'Note', value: 'x' }])
    expect(facts.rows.map((row) => row.label)).toEqual(['Fee', 'Order', 'Note'])
    expect(facts.rows[2]?.payload).toBe(true)
  })

  it('are facts of the shell\'s strip beside Network and Fee, not rows of the request, whatever their label', () => {
    const read = factsFromLine('Send 1 ETH to 0x12...ab | Network: Ethereum | Fee: up to 0.001 ETH | Nonce: 8', 'parts')
    expect(asRequest(withRows(read, [order]))).toEqual({ Network: false, Fee: false, Nonce: true, Order: false })
  })

  it('do not make a row the request spelled with the same label the shell\'s', () => {
    const read = factsFromLine('Sign it | Order: "pay me" | Network: Ethereum', 'parts')
    expect(asRequest(read)).toEqual({ Order: true, Network: false })
    expect(asRequest(withNotes(read, [order]))).toEqual({ Order: true, Network: false })
  })

  it('are not made the shell\'s by a note that came with the request', () => {
    const forged = { label: 'Order', value: 'Goes first', shell: true } as const
    expect(asRequest(withNotes({ headline: 'h', rows: [], chips: [] }, [forged]))).toEqual({ Order: true })
  })

  it('change nothing when there are none', () => {
    const facts = { headline: 'h', rows: [], chips: [] }
    expect(withRows(facts, [])).toBe(facts)
  })

  it('are never the ones cut off: a decoded call with a full strip loses its own last rows and keeps the shell\'s, after the rest', () => {
    const rows = Array.from({ length: 12 }, (_, at) => ({ label: `Field${String(at)}`, value: 'x' }))
    const facts = withinRows(withNotes(withRows({ headline: 'h', rows, chips: [] }, [order]), [{ label: 'Note', value: 'n' }]), 12)
    const labels = facts.rows.map((row) => row.label)
    expect(labels).toHaveLength(12)
    expect(labels).toContain('Order')
    expect(labels.indexOf('Order')).toBe(10)
    expect(labels.slice(0, 10)).toEqual(rows.slice(0, 10).map((row) => row.label))
    expect(facts.rows.at(-1)).toEqual({ label: 'Not shown', value: '3 more lines of this request', shell: true })
  })
})

describe('a request nothing could read', () => {
  it('says so in a danger chip', () => {
    expect(UNREADABLE_FACTS.chips[0]?.kind).toBe('danger')
  })
})

describe('the spender of an approval, named by the provider that judged it', () => {
  const approval = factsFromLine('Let 0x2726...6Cb4 spend up to 5 USDC | Network: Ethereum (1) | Spender: 0x27264C6AE4ec65fD14C0FB55C2Dc71eAa8956Cb4 | Limit: 5 USDC', 'parts')

  it('writes the name the provider gave it, and the provider, after the address', () => {
    const named = withSpenderNamed(approval, { name: 'Orivon ID v1 registrar', by: 'Attila' })
    expect(named.rows.find((row) => row.label === 'Spender')?.value).toBe('0x27264C6AE4ec65fD14C0FB55C2Dc71eAa8956Cb4, Orivon ID v1 registrar per Attila')
    expect(named.rows.filter((row) => row.label !== 'Spender')).toEqual(approval.rows.filter((row) => row.label !== 'Spender'))
    expect(named.headline).toBe(approval.headline)
  })

  it('writes it in the request\'s own box over an address the Crypto named, ahead of its rows so a full sheet never drops it', () => {
    const facts = { headline: 'h', rows: [{ label: 'Network', value: 'Ethereum', payload: true as const }], chips: [] }
    const named = withSpenderNamed(facts, { name: 'N', by: 'P' }, '0xaaaa')
    expect(named.rows).toEqual([{ label: 'Spender', value: '0xaaaa, N per P', payload: true }, ...facts.rows])
  })

  it('leaves the facts as they are when no provider judged the spender, or the facts hold no spender row', () => {
    expect(withSpenderNamed(approval, null)).toBe(approval)
    const transfer = factsFromLine('Send 1 ETH to 0x12...ab | To: 0x1234', 'parts')
    expect(withSpenderNamed(transfer, { name: 'A name', by: 'Attila' })).toBe(transfer)
  })

  it('names the first spender row only, and never a row the request wrote under that label', () => {
    const rows = [{ label: 'Spender', value: '0xaaaa', payload: true }, { label: 'Spender', value: '0xbbbb' }, { label: 'Spender', value: '0xcccc' }]
    expect(withSpenderNamed({ headline: 'h', rows, chips: [] }, { name: 'N', by: 'P' }).rows.map((row) => row.value)).toEqual(['0xaaaa', '0xbbbb, N per P', '0xcccc'])
  })
})
