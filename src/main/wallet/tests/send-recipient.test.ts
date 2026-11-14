import { describe, expect, it } from 'vitest'
import type { RecipientReading } from '../send-recipient.js'
import { readRecipient } from '../send-recipient.js'
import type { SendAsset } from '../send-assets.js'
import { sendAssets } from '../send-assets.js'

function asset (id: string): SendAsset {
  const found = sendAssets(true).find((candidate) => candidate.id === id)
  if (found === undefined) throw new Error(`no asset ${id}`)
  return found
}

const ETH = asset('ETH')
const USDC = asset('USDC')
const USDC_SEPOLIA = asset('USDC@sepolia')
const ETH_SEPOLIA = asset('ETH@sepolia')
const BTC = asset('BTC')
const USDT = asset('USDT')
const WETH = asset('WETH')
/** An asset added later that no name can be paid on: its addresses are read by the kind of coin it is. */
const NO_COIN_EVM: SendAsset = { ...ETH, id: 'GOLD', ref: { code: 'ETH_0_1', asset: 'GOLD' }, unit: 'GOLD', label: 'GOLD · Ethereum', coinType: undefined }
const NO_COIN_BITCOIN: SendAsset = { ...BTC, coinType: undefined }
/** An asset whose chain is not known: a contract the wallet pins on any chain is then refused, never taken. */
const NO_CHAIN_EVM: SendAsset = { ...NO_COIN_EVM, chainId: undefined }

const ZERO = '0x0000000000000000000000000000000000000000'
/** The five addresses EIP-55 gives as its checksum vectors, and the one vitalik.eth holds. */
const CHECKSUMMED = [
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
  '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
]
const MAINNET_BITCOIN = ['bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH', '3CNHUhP3uyB9EUtRLsmvFUmvGdjGdkTxJw']
const TESTNET_BITCOIN = [
  'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx',
  'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r',
  'n137PpDPcDCo1Fw8PVAkocbpHLPeWo9yZH',
  '2N3vVYSK5XRgVSGWy21PnsRmBUywSQNdCsf',
  'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
]
const USDC_CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const USDC_SEPOLIA_CONTRACT = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'
/** Every token contract the wallet pins on Ethereum mainnet, with the symbol the table names it by. */
const MAINNET_CONTRACTS = [
  { symbol: 'USDC', contract: USDC_CONTRACT },
  { symbol: 'USDT', contract: '0xdAC17F958D2ee523a2206206994597C13D831ec7' },
  { symbol: 'DAI', contract: '0x6B175474E89094C44Da98b954EedeAC495271d0F' },
  { symbol: 'WETH', contract: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' }
]
const SPELLINGS = (contract: string): string[] => [contract, contract.toLowerCase(), `0x${contract.slice(2).toUpperCase()}`]

const address = (text: string): RecipientReading => ({ kind: 'address', address: text })
const name = (text: string, ending: string, nonAscii = false): RecipientReading => ({ kind: 'name', name: text, ending, nonAscii })

/** The refusal's reason, or what was read instead, so that a table of refusals shows the reading when it fails. */
function reasonOf (text: string, sending: SendAsset): string {
  const reading = readRecipient(text, sending)
  return reading.kind === 'refused' ? reading.reason : `${reading.kind}: ${JSON.stringify(reading)}`
}

/** One letter of the address in the other case, which breaks its checksum while it keeps the digits. */
function miscased (checksummed: string): string {
  const at = checksummed.slice(2).search(/[a-fA-F]/) + 2
  const letter = checksummed.charAt(at)
  return `${checksummed.slice(0, at)}${letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase()}${checksummed.slice(at + 1)}`
}

describe('an Ethereum address typed as the recipient', () => {
  it('is taken in EIP-55 case from all lower case and from capital digits', () => {
    for (const checksummed of CHECKSUMMED) {
      expect(readRecipient(checksummed.toLowerCase(), ETH), checksummed).toEqual(address(checksummed))
      expect(readRecipient(`0x${checksummed.slice(2).toUpperCase()}`, ETH), checksummed).toEqual(address(checksummed))
    }
  })

  it('is taken as it is when its mixed case is the right one', () => {
    for (const checksummed of CHECKSUMMED) expect(readRecipient(checksummed, ETH), checksummed).toEqual(address(checksummed))
  })

  it.each([ETH, USDC, ETH_SEPOLIA, USDC_SEPOLIA, NO_COIN_EVM])('is read the same when sending $label', (sending) => {
    expect(readRecipient(CHECKSUMMED[4]?.toLowerCase() ?? '', sending)).toEqual(address(CHECKSUMMED[4] ?? ''))
  })

  it('is refused with the reason checksum when the capitals do not match, by one letter', () => {
    for (const checksummed of CHECKSUMMED) {
      expect(miscased(checksummed)).not.toBe(checksummed)
      expect(reasonOf(miscased(checksummed), ETH), miscased(checksummed)).toBe('checksum')
      expect(reasonOf(miscased(checksummed), USDC), miscased(checksummed)).toBe('checksum')
    }
  })

  it('is refused as the zero address, for every asset that takes an address of Ethereum', () => {
    for (const sending of [ETH, USDC, ETH_SEPOLIA, USDC_SEPOLIA, NO_COIN_EVM]) expect(reasonOf(ZERO, sending), sending.label).toBe('zero')
  })

  it('is refused when it is the contract of the token being sent, in any case', () => {
    for (const text of SPELLINGS(USDC_CONTRACT)) expect(reasonOf(text, USDC), text).toBe('token-contract')
    for (const text of SPELLINGS(USDC_SEPOLIA_CONTRACT)) expect(reasonOf(text, USDC_SEPOLIA), text).toBe('token-contract')
  })

  it('is refused when it is the contract of any other token the wallet pins on the chain being sent on, whichever token is sent', () => {
    for (const sending of [USDC, USDT, WETH]) {
      for (const { symbol, contract } of MAINNET_CONTRACTS) {
        for (const text of SPELLINGS(contract)) expect(reasonOf(text, sending), `${sending.unit} to the ${symbol} contract ${text}`).toBe('token-contract')
      }
    }
  })

  it('is refused when it is the contract of a token and ether is being sent, which is lost or reverted', () => {
    for (const { symbol, contract } of MAINNET_CONTRACTS) {
      for (const text of SPELLINGS(contract)) expect(reasonOf(text, ETH), `ETH to the ${symbol} contract ${text}`).toBe('token-contract')
    }
    for (const text of SPELLINGS(USDC_SEPOLIA_CONTRACT)) expect(reasonOf(text, ETH_SEPOLIA), text).toBe('token-contract')
  })

  it('is taken when the contract is the pinned one of another chain, which is no contract on the chain being sent on', () => {
    expect(readRecipient(USDC_CONTRACT, ETH_SEPOLIA)).toEqual(address(USDC_CONTRACT))
    expect(readRecipient(USDC_CONTRACT, USDC_SEPOLIA)).toEqual(address(USDC_CONTRACT))
    expect(readRecipient(USDC_SEPOLIA_CONTRACT, ETH)).toEqual(address(USDC_SEPOLIA_CONTRACT))
    expect(readRecipient(USDC_SEPOLIA_CONTRACT, USDT)).toEqual(address(USDC_SEPOLIA_CONTRACT))
  })

  it('is refused as a contract of any chain when the asset names no chain', () => {
    for (const text of [...SPELLINGS(USDC_CONTRACT), ...SPELLINGS(USDC_SEPOLIA_CONTRACT)]) expect(reasonOf(text, NO_CHAIN_EVM), text).toBe('token-contract')
    expect(readRecipient(CHECKSUMMED[4] ?? '', NO_CHAIN_EVM)).toEqual(address(CHECKSUMMED[4] ?? ''))
  })

  it('is refused as a mistake in the capitals before it is looked at as a contract, when the capitals are wrong', () => {
    expect(reasonOf(miscased(USDC_CONTRACT), USDC)).toBe('checksum')
  })

  it('is taken, trimmed of the spaces around it and of nothing else', () => {
    expect(readRecipient(`  ${CHECKSUMMED[0]?.toLowerCase() ?? ''}   `, ETH)).toEqual(address(CHECKSUMMED[0] ?? ''))
  })
})

describe('a Bitcoin address typed as the recipient', () => {
  it.each(MAINNET_BITCOIN)('is taken as it is when sending BTC: %s', (text) => {
    expect(readRecipient(text, BTC)).toEqual(address(text))
  })

  it('is written in lower case from the capitals of a QR code', () => {
    expect(readRecipient('BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4', BTC)).toEqual(address('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'))
  })

  it('is read by the kind of coin when the asset has no coin type', () => {
    expect(readRecipient(MAINNET_BITCOIN[0] ?? '', NO_COIN_BITCOIN)).toEqual(address(MAINNET_BITCOIN[0] ?? ''))
  })

  it.each(MAINNET_BITCOIN)('is refused as the address of another coin when sending ETH, USDC or any token: %s', (text) => {
    for (const sending of [ETH, USDC, ETH_SEPOLIA, NO_COIN_EVM]) expect(reasonOf(text, sending), sending.label).toBe('other-coin')
  })

  it.each(TESTNET_BITCOIN)('is refused as a test network address, sending BTC or ETH: %s', (text) => {
    for (const sending of [BTC, ETH, USDC, NO_COIN_BITCOIN]) expect(reasonOf(text, sending), sending.label).toBe('testnet')
  })

  it('is refused when one character is wrong, a capital among lower case, or a mark of another coin', () => {
    for (const text of ['Bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMh', 'LVuDpNCSSj6pQ7t9Pv6d6sUkLKoqDEVUnJ', 'DFpN6QqFfUm3gKNaxN6tNcab1FArL9cZLE']) {
      expect(reasonOf(text, BTC), text).toBe('unreadable')
    }
  })
})

describe('an Ethereum address typed while sending BTC', () => {
  it('is refused as the address of another coin, whatever its capitals, and so is the zero address', () => {
    for (const text of [...CHECKSUMMED, CHECKSUMMED[0]?.toLowerCase() ?? '', miscased(CHECKSUMMED[0] ?? ''), ZERO]) {
      for (const sending of [BTC, NO_COIN_BITCOIN]) expect(reasonOf(text, sending), text).toBe('other-coin')
    }
  })
})

describe('a name typed as the recipient', () => {
  it.each([
    ['alice.eth', 'eth', false],
    ['Shop.FixtureNS', 'fixturens', false],
    ['a.b.c', 'c', false],
    ['bücher.eth', 'eth', true],
    ['alice.bücher', 'bücher', true],
    ['münchen.example', 'example', true],
    ['EXAMPLE.ALT', 'alt', false],
    ['1.2.3.4', '4', false]
  ])('is shaped as %s with the ending %s and non-ASCII %s, its capitals kept', (text, ending, nonAscii) => {
    for (const sending of [ETH, USDC, BTC, ETH_SEPOLIA]) expect(readRecipient(text, sending), sending.label).toEqual(name(text, ending, nonAscii))
  })

  it('is trimmed of the spaces around it and of nothing else', () => {
    expect(readRecipient('  Alice.Eth ', ETH)).toEqual(name('Alice.Eth', 'eth'))
  })

  it('is shaped when it is 253 characters and refused as unreadable at 254', () => {
    const long = `${'a'.repeat(249)}.eth`
    expect(long).toHaveLength(253)
    expect(readRecipient(long, ETH)).toEqual(name(long, 'eth'))
    expect(reasonOf(`${long}x`, ETH)).toBe('unreadable')
  })

  it('is refused as no-coin for an asset no name can be paid on, and says to type an address', () => {
    for (const sending of [NO_COIN_EVM, NO_COIN_BITCOIN]) expect(reasonOf('alice.eth', sending), sending.label).toBe('no-coin')
    expect(readRecipient('alice.eth', NO_COIN_EVM)).toEqual({ kind: 'refused', reason: 'no-coin', words: 'Names cannot be looked up for GOLD. Type an address.' })
  })
})

describe('text that is neither an address nor a name', () => {
  it.each([
    ['nothing', ''],
    ['only spaces', '    '],
    ['one label', 'alice'],
    ['a trailing dot', 'alice.'],
    ['a leading dot', '.eth'],
    ['an empty label', 'a..eth'],
    ['only dots', '...'],
    ['a space inside', 'a b.eth'],
    ['a space before the ending', 'alice .eth'],
    ['a tab inside', 'a\tb.eth'],
    ['a control character inside', 'a\u0007b.eth'],
    ['a line break inside', 'alice\n.eth'],
    ['a line break after it', 'alice.eth\n'],
    ['a no-break space around it', ' alice.eth'],
    ['a line separator inside', 'alice .eth'],
    ['a delete character', 'alice\u007f.eth'],
    ['an address with a character after it', `${CHECKSUMMED[0] ?? ''}x`],
    ['an address of 39 digits', '0xd8da6bf26964af9d7eed9e03e53415d37aa9604'],
    ['an address of 41 digits', '0xd8da6bf26964af9d7eed9e03e53415d37aa960450'],
    ['a digit past f', '0xg8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['a capital prefix', '0Xd8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['digits with no prefix', 'd8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['a bare prefix', '0x'],
    ['254 characters', `${'a'.repeat(250)}.eth`]
  ])('is refused as unreadable when it is %s, whatever the asset', (_label, text) => {
    for (const sending of [ETH, USDC, BTC, NO_COIN_EVM]) expect(reasonOf(text, sending), sending.label).toBe('unreadable')
  })

  it('never throws and never reads what it was not given: odd text is refused or read as written', () => {
    const odd = ['\ud800', 'a\ud800.eth', '😀.eth', '\u0000', 'x'.repeat(10_000), `${'a.'.repeat(200)}eth`, '0x'.padEnd(10_000, 'f'), '__proto__.eth', 'constructor']
    for (const text of odd) {
      for (const sending of [ETH, BTC, NO_COIN_EVM]) {
        const reading = readRecipient(text, sending)
        if (reading.kind === 'name') expect(text.includes(reading.name), text).toBe(true)
        if (reading.kind === 'address') expect(reading.address.toLowerCase(), text).toBe(text.toLowerCase())
      }
    }
  })
})

describe('the words of a refusal', () => {
  it.each([
    ['a wrong checksum', miscased(CHECKSUMMED[0] ?? ''), ETH, 'This address has a mistake in its capital letters (its checksum), so it may be mistyped. Check it, or paste it again.'],
    ['the zero address', ZERO, ETH, 'This is the zero address. Money sent there is lost to everyone, so Orivon does not send to it.'],
    ['the contract of USDC while sending USDC', USDC_CONTRACT, USDC, 'This is the address of the USDC contract, not an account. Whatever is sent there cannot be taken back, so Orivon does not send to it.'],
    ['the contract of USDC while sending USDT', USDC_CONTRACT, USDT, 'This is the address of the USDC contract, not an account. Whatever is sent there cannot be taken back, so Orivon does not send to it.'],
    ['the contract of WETH while sending ETH', MAINNET_CONTRACTS[3]?.contract ?? '', ETH, 'This is the address of the WETH contract, not an account. Whatever is sent there cannot be taken back, so Orivon does not send to it.'],
    ['a Bitcoin address while sending ETH', MAINNET_BITCOIN[0] ?? '', ETH, 'This is a Bitcoin address, and you are sending ETH. Choose BTC, or type an Ethereum address.'],
    ['a Bitcoin address while sending USDC', MAINNET_BITCOIN[1] ?? '', USDC, 'This is a Bitcoin address, and you are sending USDC. Choose BTC, or type an Ethereum address.'],
    ['an Ethereum address while sending BTC', CHECKSUMMED[0] ?? '', BTC, 'This is an Ethereum address, and you are sending BTC. Choose an Ethereum asset, or type a Bitcoin address.'],
    ['a Bitcoin test network address', TESTNET_BITCOIN[0] ?? '', BTC, 'This is a Bitcoin test network address. Orivon pays Bitcoin on the main network only.'],
    ['a Bitcoin test network address while sending ETH', TESTNET_BITCOIN[1] ?? '', ETH, 'This is a Bitcoin test network address. Orivon pays Bitcoin on the main network only.'],
    ['text that can be read as nothing', 'alice', ETH, 'This is not an address or a name Orivon can read.']
  ])('say %s in a sentence', (_label, text, sending, words) => {
    const reading = readRecipient(text, sending)
    expect(reading.kind).toBe('refused')
    expect(reading.kind === 'refused' ? reading.words : '').toBe(words)
  })

  it('never carry the text that was typed, so a line of the log or the report cannot name an account or a name', () => {
    for (const text of [miscased(CHECKSUMMED[0] ?? ''), ZERO, USDC_CONTRACT, MAINNET_BITCOIN[0] ?? '', TESTNET_BITCOIN[0] ?? '', 'alice']) {
      const reading = readRecipient(text, USDT)
      expect(reading.kind === 'refused' ? reading.words.includes(text) : true, text).toBe(false)
    }
  })
})
