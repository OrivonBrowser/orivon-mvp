import { describe, expect, it } from 'vitest'
import { coinTypeOfChain, isPayableCoinType, recipientFromBytes, recipientText } from '../coin-types.js'

const hex = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'hex'))
const ETHEREUM = 60
const BITCOIN = 0
const GNOSIS = 0x80000064
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
/** The five addresses EIP-55 gives as its checksum vectors, and the one the name vitalik.eth holds. */
const CHECKSUMMED = [
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
  '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
]
/** The scripts and addresses of BIP-173 and BIP-350 for one key hash, one script hash and one x-only key, and the legacy forms. */
const BITCOIN_ACCOUNTS = [
  { kind: 'P2WPKH', script: '0014751e76e8199196d454941c45d1b3a323f1433bd6', address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' },
  { kind: 'P2WSH', script: '00201863143c14c5166804bd19203356da136c985678cd4d27a1b8c6329604903262', address: 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3' },
  { kind: 'P2TR', script: '512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', address: 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0' },
  { kind: 'P2PKH', script: '76a914751e76e8199196d454941c45d1b3a323f1433bd688ac', address: '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH' },
  { kind: 'P2SH', script: 'a914751e76e8199196d454941c45d1b3a323f1433bd687', address: '3CNHUhP3uyB9EUtRLsmvFUmvGdjGdkTxJw' }
]
/** A testnet address of each family: the build pays on the main chain only. */
const TESTNET = ['tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r', '2N3vVYSK5XRgVSGWy21PnsRmBUywSQNdCsf', 'tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c']

describe('which coin types a name can be paid on', () => {
  it.each([
    ['Bitcoin', 0],
    ['Ethereum', 60],
    ['the lowest chain id after Ethereum, 2', 0x80000002],
    ['Optimism, chain id 10', 0x8000000a],
    ['Gnosis, chain id 100', GNOSIS],
    ['Polygon, chain id 137', 0x80000089],
    ['the highest chain id, 0x7FFFFFFF', 0xffffffff]
  ])('takes %s', (_label, coinType) => {
    expect(isPayableCoinType(coinType)).toBe(true)
  })

  it.each([
    ['the default EVM address of ENSIP-19, which is no chain', 0x80000000],
    ['chain id 1, which Ethereum has as 60', 0x80000001],
    ['Litecoin', 2],
    ['Dogecoin', 3],
    ['Solana', 501],
    ['one past Ethereum', 61],
    ['a number without the high bit', 0x7fffffff],
    ['one past the highest coin type', 0x100000000],
    ['a negative number', -1],
    ['a fraction', 60.5],
    ['not a number', Number.NaN],
    ['infinity', Number.POSITIVE_INFINITY],
    ['text', '60'],
    ['nothing', undefined],
    ['null', null],
    ['an object', {}]
  ])('refuses %s', (_label, coinType) => {
    expect(isPayableCoinType(coinType)).toBe(false)
  })

  it('refuses every number from 1 to 59 and from 61 to 100, which no chain of this build is paid on', () => {
    const taken = Array.from({ length: 101 }, (_, coinType) => coinType).filter(isPayableCoinType)
    expect(taken).toEqual([0, 60])
  })
})

describe('recipientText of an Ethereum or an EVM chain', () => {
  it.each([[ETHEREUM], [GNOSIS], [0x80000002], [0xffffffff]])('writes an account in EIP-55 case, from lower case, for coin type %s', (coinType) => {
    for (const checksummed of CHECKSUMMED) expect(recipientText(coinType, checksummed.toLowerCase()), checksummed).toBe(checksummed)
  })

  it('keeps an account already in EIP-55 case, and corrects only the letter case of one in capitals', () => {
    for (const checksummed of CHECKSUMMED) {
      expect(recipientText(ETHEREUM, checksummed)).toBe(checksummed)
      expect(recipientText(ETHEREUM, `0x${checksummed.slice(2).toUpperCase()}`), checksummed).toBe(checksummed)
    }
  })

  it('refuses a mixed-case account whose checksum is wrong, by one letter', () => {
    for (const checksummed of CHECKSUMMED) {
      const at = checksummed.slice(2).search(/[a-fA-F]/) + 2
      const flipped = `${checksummed.slice(0, at)}${checksummed[at] === checksummed[at]?.toUpperCase() ? checksummed[at]?.toLowerCase() : checksummed[at]?.toUpperCase()}${checksummed.slice(at + 1)}`
      expect(flipped).not.toBe(checksummed)
      expect(recipientText(ETHEREUM, flipped), flipped).toBeUndefined()
    }
  })

  it('answers null for the zero address in any spelling, so that no account is ever the zero account', () => {
    expect(recipientText(ETHEREUM, ZERO_ADDRESS)).toBeNull()
    expect(recipientText(GNOSIS, ZERO_ADDRESS)).toBeNull()
  })

  it.each([
    ['nothing', ''],
    ['no prefix', 'd8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['a capital prefix', '0Xd8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['39 digits', '0xd8da6bf26964af9d7eed9e03e53415d37aa9604'],
    ['41 digits', '0xd8da6bf26964af9d7eed9e03e53415d37aa960450'],
    ['a letter past f', '0xg8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['a name', 'vitalik.eth'],
    ['spaces around it', ' 0xd8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['a trailing newline', '0xd8da6bf26964af9d7eed9e03e53415d37aa96045\n'],
    ['a Bitcoin address', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4']
  ])('refuses a value that is %s', (_label, text) => {
    expect(recipientText(ETHEREUM, text)).toBeUndefined()
  })
})

describe('recipientText of Bitcoin', () => {
  it.each(BITCOIN_ACCOUNTS)('reads a $kind mainnet address as itself', ({ address }) => {
    expect(recipientText(BITCOIN, address)).toBe(address)
  })

  it('writes a bech32 or bech32m address in lower case, from the capitals a QR code carries', () => {
    expect(recipientText(BITCOIN, 'BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4')).toBe('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')
    expect(recipientText(BITCOIN, 'BC1P0XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQZK5JJ0')).toBe('bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0')
  })

  it('refuses an address in mixed case, which no bech32 spelling allows, and a base58 address of which one letter changed', () => {
    expect(recipientText(BITCOIN, 'Bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')).toBeUndefined()
    expect(recipientText(BITCOIN, '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMh')).toBeUndefined()
    expect(recipientText(BITCOIN, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5')).toBeUndefined()
  })

  it.each(TESTNET)('never reads the testnet address %s', (address) => {
    expect(recipientText(BITCOIN, address)).toBeUndefined()
  })

  it('refuses an Ethereum account, a name, text that is empty and one with a space or a newline around an address', () => {
    for (const text of ['0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', 'vitalik.eth', '', ' bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4\n']) expect(recipientText(BITCOIN, text), text).toBeUndefined()
  })

  it('refuses a base58 address of another coin: Litecoin, Dogecoin and Namecoin use other version bytes', () => {
    for (const address of ['LVuDpNCSSj6pQ7t9Pv6d6sUkLKoqDEVUnJ', 'DFpN6QqFfUm3gKNaxN6tNcab1FArL9cZLE', 'N7FdkoPbHSxKfrSVVbRu3NZtrLqc1oKpAR']) expect(recipientText(BITCOIN, address), address).toBeUndefined()
  })
})

describe('recipientText of a coin the build does not pay on', () => {
  it.each([[1], [2], [61], [501], [0x80000000], [0x80000001], [0x100000000], [-1]])('is never an account of coin type %s', (coinType) => {
    expect(recipientText(coinType, CHECKSUMMED[0] ?? '')).toBeUndefined()
    expect(recipientText(coinType, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')).toBeUndefined()
    expect(recipientText(coinType, ZERO_ADDRESS)).toBeUndefined()
  })
})

describe('recipientFromBytes of ENSIP-9', () => {
  it.each([[ETHEREUM], [GNOSIS], [0x80000002]])('writes the 20 bytes of an EVM account in EIP-55 case, for coin type %s', (coinType) => {
    for (const checksummed of CHECKSUMMED) expect(recipientFromBytes(coinType, hex(checksummed.slice(2))), checksummed).toBe(checksummed)
  })

  it('answers null for the zero account and for no bytes at all, which is how a resolver holds no record', () => {
    expect(recipientFromBytes(ETHEREUM, new Uint8Array(20))).toBeNull()
    expect(recipientFromBytes(GNOSIS, new Uint8Array(20))).toBeNull()
    expect(recipientFromBytes(ETHEREUM, new Uint8Array(0))).toBeNull()
    expect(recipientFromBytes(BITCOIN, new Uint8Array(0))).toBeNull()
  })

  it.each([[1], [19], [21], [32], [33]])('refuses %s bytes for an EVM coin, which is no account', (length) => {
    expect(recipientFromBytes(ETHEREUM, new Uint8Array(length).fill(1))).toBeUndefined()
    expect(recipientFromBytes(GNOSIS, new Uint8Array(length).fill(1))).toBeUndefined()
  })

  it.each(BITCOIN_ACCOUNTS)('reads a $kind scriptPubkey as the address of Bitcoin', ({ script, address }) => {
    expect(recipientFromBytes(BITCOIN, hex(script))).toBe(address)
  })

  it('refuses a script that is no address: a script with a byte after it, a data output, a taproot key that is no point, a push written in a longer form than it needs and a script of nothing known', () => {
    for (const script of [
      '0014751e76e8199196d454941c45d1b3a323f1433bd600',
      '6a0568656c6c6f',
      `5120${'00'.repeat(32)}`,
      '51024e73',
      '0014751e76e8199196d454941c45d1b3a323f1433b',
      '76a94c14751e76e8199196d454941c45d1b3a323f1433bd688ac',
      'ff'
    ]) expect(recipientFromBytes(BITCOIN, hex(script)), script).toBeUndefined()
  })

  it('refuses the bytes of an EVM account for Bitcoin, and the script of Bitcoin for an EVM coin', () => {
    expect(recipientFromBytes(BITCOIN, hex(CHECKSUMMED[0]?.slice(2) ?? ''))).toBeUndefined()
    expect(recipientFromBytes(ETHEREUM, hex(BITCOIN_ACCOUNTS[0]?.script ?? ''))).toBeUndefined()
  })

  it.each([[1], [2], [61], [0x80000000], [0x80000001], [0x100000000], [-1]])('is never an account of coin type %s', (coinType) => {
    expect(recipientFromBytes(coinType, new Uint8Array(20).fill(1))).toBeUndefined()
    expect(recipientFromBytes(coinType, new Uint8Array(0))).toBeUndefined()
  })

  it('agrees with recipientText: the text of the bytes of an account is the text of the account', () => {
    for (const checksummed of CHECKSUMMED) expect(recipientFromBytes(ETHEREUM, hex(checksummed.slice(2)))).toBe(recipientText(ETHEREUM, checksummed.toLowerCase()))
    for (const { script, address } of BITCOIN_ACCOUNTS) expect(recipientFromBytes(BITCOIN, hex(script))).toBe(recipientText(BITCOIN, address))
  })
})

describe('coinTypeOfChain of ENSIP-9 and ENSIP-11', () => {
  it.each([
    ['Ethereum mainnet is 60, never 0x80000001', 1, 60],
    ['Sepolia', 11155111, 0x80aa36a7],
    ['Optimism', 10, 0x8000000a],
    ['Gnosis', 100, GNOSIS],
    ['the lowest chain id after Ethereum, 2', 2, 0x80000002],
    ['the highest chain id, 0x7FFFFFFF', 0x7fffffff, 0xffffffff]
  ])('puts %s on its coin type', (_label, chainId, coinType) => {
    expect(coinTypeOfChain(chainId)).toBe(coinType)
  })

  it('writes the coin type of Sepolia as the number the standard publishes, 2158638759', () => {
    expect(coinTypeOfChain(11155111)).toBe(2158638759)
  })

  it.each([
    ['zero, which ENSIP-19 keeps for no chain', 0],
    ['a negative number', -1],
    ['a fraction', 1.5],
    ['not a number', Number.NaN],
    ['infinity', Number.POSITIVE_INFINITY],
    ['0x80000000, which is past the last chain id', 0x80000000],
    ['0xFFFFFFFF', 0xffffffff],
    ['text', '1'],
    ['nothing', undefined],
    ['null', null]
  ])('has no coin type for %s', (_label, chainId) => {
    expect(coinTypeOfChain(chainId)).toBeUndefined()
  })

  it('answers a coin type isPayableCoinType takes, for every chain id from 0 to 300 and the ends of the range', () => {
    const chains = [...Array.from({ length: 301 }, (_, chainId) => chainId), 0x7ffffffe, 0x7fffffff, 0x80000000]
    for (const chainId of chains) {
      const coinType = coinTypeOfChain(chainId)
      if (coinType !== undefined) expect(isPayableCoinType(coinType), String(chainId)).toBe(true)
    }
    expect(chains.filter((chainId) => coinTypeOfChain(chainId) !== undefined)).toHaveLength(300 + 2)
  })
})
