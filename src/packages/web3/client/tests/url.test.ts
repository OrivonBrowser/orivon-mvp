import { describe, expect, it } from 'vitest'
import { Web3Error } from '../errors.js'
import { CHAINS, describeChain } from '../host.js'
import { formatWeb3Url, parseWeb3Url, resolveReference, schemeOf } from '../url.js'

const ADDRESS = '0x2b51A751d3c7d3554E28DC72C3b032E5f56Aa656'

function failure (work: () => unknown): Web3Error {
  try {
    work()
  } catch (error) {
    if (error instanceof Web3Error) return error
    throw error
  }
  throw new Error('did not fail')
}

describe('parsing a web3:// URL (ERC-6860)', () => {
  it('reads an address host, the path and the query as written, and keeps the fragment apart', () => {
    expect(parseWeb3Url(`web3://${ADDRESS}/balanceOf/vitalik.eth?returns=(uint256)#top`)).toEqual({
      hostKind: 'address', host: ADDRESS.toLowerCase(), chain: 1, chainGiven: false, userinfo: null,
      path: '/balanceOf/vitalik.eth', query: 'returns=(uint256)', fragment: 'top'
    })
  })

  it('reads a name host in lower case, with no path and no query', () => {
    expect(parseWeb3Url('web3://Vitalik.ETH')).toMatchObject({ hostKind: 'name', host: 'vitalik.eth', path: '', query: null, fragment: null })
  })

  it('accepts the w3 scheme and a scheme in any case', () => {
    expect(parseWeb3Url('w3://a.eth/x').host).toBe('a.eth')
    expect(parseWeb3Url('WEB3://a.eth/x').host).toBe('a.eth')
  })

  it('tells an empty query from no query', () => {
    expect(parseWeb3Url('web3://a.eth/x?').query).toBe('')
    expect(parseWeb3Url('web3://a.eth/x').query).toBeNull()
    expect(parseWeb3Url('web3://a.eth?x=1')).toMatchObject({ path: '', query: 'x=1' })
  })

  it('keeps percent-encoding, dots and slashes in the path as they stand', () => {
    expect(parseWeb3Url('web3://a.eth/view/%201/../x//y').path).toBe('/view/%201/../x//y')
  })

  it('parses the userinfo address and ignores it', () => {
    const parsed = parseWeb3Url(`web3://${ADDRESS}@a.eth/x`)
    expect(parsed.userinfo).toBe(ADDRESS.toLowerCase())
    expect(parsed.host).toBe('a.eth')
  })

  it('takes a chain given as 1 or as eth, and remembers that it was given', () => {
    expect(parseWeb3Url('web3://a.eth:1/x')).toMatchObject({ chain: 1, chainGiven: true })
    expect(parseWeb3Url('web3://a.eth:eth/x')).toMatchObject({ chain: 1, chainGiven: true })
    expect(parseWeb3Url('web3://a.eth:ETH/x')).toMatchObject({ chain: 1, chainGiven: true })
    expect(parseWeb3Url('web3://a.eth/x')).toMatchObject({ chain: 1, chainGiven: false })
  })
})

describe('what is not a web3:// URL', () => {
  const cases: [string, string, string][] = [
    ['empty text', '', 'empty'],
    ['another scheme', 'https://a.eth/', 'scheme'],
    ['ERC-4804 scheme ethereum-web3', 'ethereum-web3://a.eth/', 'scheme'],
    ['ERC-4804 scheme eth-web3', 'eth-web3://a.eth/', 'scheme'],
    ['no slashes', 'web3:a.eth/x', 'scheme'],
    ['no scheme', 'a.eth/x', 'scheme'],
    ['a byte past ASCII', 'web3://a.eth/café', 'non-ascii'],
    ['a space', 'web3://a.eth/a b', 'control-or-space'],
    ['a newline', 'web3://a.eth/a\nb', 'control-or-space'],
    ['no host', 'web3://', 'host'],
    ['no host before a path', 'web3:///x', 'host'],
    ['a colon with no chain', 'web3://a.eth:/x', 'chain'],
    ['two colons', 'web3://a.eth:1:2/x', 'chain'],
    ['a chain with a leading zero', 'web3://a.eth:01/x', 'chain'],
    ['chain zero', 'web3://a.eth:0/x', 'chain'],
    ['a chain with a dot', 'web3://a.eth:1.0/x', 'chain'],
    ['userinfo that is not an address', 'web3://bob@a.eth/x', 'userinfo'],
    ['two at signs', `web3://${ADDRESS}@${ADDRESS}@a.eth/x`, 'userinfo'],
    ['a name with an empty label', 'web3://a..eth/x', 'host'],
    ['a name that starts with a dot', 'web3://.eth/x', 'host'],
    ['a name with a percent sign', 'web3://a%2eeth/x', 'host'],
    ['a name with a character ENS does not take', 'web3://a!b.eth/x', 'host'],
    ['a label over 63 bytes', `web3://${'a'.repeat(64)}.eth/x`, 'host'],
    ['an address with a digit short', 'web3://0x2b51A751d3c7d3554E28DC72C3b032E5f56Aa65/x', 'address'],
    ['an address with a digit extra', 'web3://0x2b51A751d3c7d3554E28DC72C3b032E5f56Aa6566/x', 'address']
  ]
  it.each(cases)('rejects %s', (_label, text, reason) => {
    const error = failure(() => parseWeb3Url(text))
    expect(error.code).toBe('invalid-url')
    expect(error.status).toBe(400)
    expect(error.facts['reason']).toBe(reason)
  })

  it('rejects a URL over the length limit', () => {
    expect(failure(() => parseWeb3Url(`web3://a.eth/${'a'.repeat(70_000)}`)).facts['reason']).toBe('too-long')
  })

  it('rejects what is not text', () => {
    expect(failure(() => parseWeb3Url(undefined as unknown as string)).facts['reason']).toBe('empty')
  })
})

describe('another chain', () => {
  it('is an unsupported-chain error that carries the chain id and name, for a number and for a short name', () => {
    const optimism = failure(() => parseWeb3Url('web3://a.eth:10/x'))
    expect(optimism.code).toBe('unsupported-chain')
    expect(optimism.facts).toEqual({ chain: '10', chainId: 10, chainName: 'Optimism', source: 'url' })
    expect(failure(() => parseWeb3Url('web3://a.eth:oeth/x')).facts).toMatchObject({ chain: 'oeth', chainId: 10, chainName: 'Optimism' })
    expect(failure(() => parseWeb3Url('web3://a.eth:ARB-NOVA/x')).facts).toMatchObject({ chainId: 42170, chainName: 'Arbitrum Nova' })
  })

  it.each(CHAINS.filter((chain) => chain.short !== 'eth').map((chain) => [chain.short, chain.id, chain.name] as const))('knows %s as chain %i, %s', (short, id, name) => {
    expect(failure(() => parseWeb3Url(`web3://a.eth:${short}`)).facts).toMatchObject({ chainId: id, chainName: name })
    expect(failure(() => parseWeb3Url(`web3://a.eth:${id}`)).facts).toMatchObject({ chainId: id, chainName: name })
  })

  it('names EthStorage by its label and its id, and the table holds the fourteen chains an address may name', () => {
    expect(CHAINS.map((chain) => chain.short).sort()).toEqual(['arb-nova', 'arb1', 'base', 'es-m', 'es-t', 'eth', 'gno', 'holesky', 'linea', 'matic', 'oeth', 'scr', 'sep', 'zksync'])
    expect(describeChain('es-m')).toEqual({ chain: 'es-m', chainId: 333, chainName: 'EthStorage' })
  })

  it('answers "another chain" for an id or a short name the table lacks, and a null id past what a number holds', () => {
    expect(failure(() => parseWeb3Url('web3://a.eth:4242/x')).facts).toMatchObject({ chain: '4242', chainId: 4242, chainName: null })
    expect(failure(() => parseWeb3Url('web3://a.eth:w3q-g/x')).facts).toMatchObject({ chain: 'w3q-g', chainId: null, chainName: null })
    expect(failure(() => parseWeb3Url('web3://a.eth:99999999999999999999/x')).facts).toMatchObject({ chainId: null, chainName: null })
  })
})

describe('writing a URL back', () => {
  it.each([
    'web3://a.eth/x?y=1#z',
    'web3://a.eth:1/x',
    `web3://${ADDRESS.toLowerCase()}/balanceOf/vitalik.eth?returns=(uint256)`,
    'web3://a.eth'
  ])('keeps %s', (text) => {
    expect(formatWeb3Url(parseWeb3Url(text))).toBe(text)
  })

  it('writes the w3 scheme and a mixed-case host in the one canonical form, and can leave the fragment out', () => {
    expect(formatWeb3Url(parseWeb3Url('W3://A.Eth/x#f'))).toBe('web3://a.eth/x#f')
    expect(formatWeb3Url(parseWeb3Url('web3://a.eth/x#f'), { fragment: false })).toBe('web3://a.eth/x')
  })
})

describe('schemeOf', () => {
  it('finds the scheme of an absolute reference and none in a relative one', () => {
    expect(schemeOf('HTTP://x')).toBe('http')
    expect(schemeOf('web3://a.eth')).toBe('web3')
    expect(schemeOf('data:text/plain,x')).toBe('data')
    expect(schemeOf('a/b:c')).toBeNull()
    expect(schemeOf('./a:b')).toBeNull()
    expect(schemeOf('//host/x')).toBeNull()
  })
})

describe('relative references (RFC 3986 section 5.4, over web3:)', () => {
  const base = 'web3://a.eth/b/c/d;p?q'
  const normal: [string, string][] = [
    ['g', 'web3://a.eth/b/c/g'],
    ['./g', 'web3://a.eth/b/c/g'],
    ['g/', 'web3://a.eth/b/c/g/'],
    ['/g', 'web3://a.eth/g'],
    ['//g', 'web3://g'],
    ['?y', 'web3://a.eth/b/c/d;p?y'],
    ['g?y', 'web3://a.eth/b/c/g?y'],
    ['#s', 'web3://a.eth/b/c/d;p?q#s'],
    ['g#s', 'web3://a.eth/b/c/g#s'],
    ['g?y#s', 'web3://a.eth/b/c/g?y#s'],
    [';x', 'web3://a.eth/b/c/;x'],
    ['g;x', 'web3://a.eth/b/c/g;x'],
    ['g;x?y#s', 'web3://a.eth/b/c/g;x?y#s'],
    ['', 'web3://a.eth/b/c/d;p?q'],
    ['.', 'web3://a.eth/b/c/'],
    ['./', 'web3://a.eth/b/c/'],
    ['..', 'web3://a.eth/b/'],
    ['../', 'web3://a.eth/b/'],
    ['../g', 'web3://a.eth/b/g'],
    ['../..', 'web3://a.eth/'],
    ['../../', 'web3://a.eth/'],
    ['../../g', 'web3://a.eth/g']
  ]
  const abnormal: [string, string][] = [
    ['../../../g', 'web3://a.eth/g'],
    ['../../../../g', 'web3://a.eth/g'],
    ['/./g', 'web3://a.eth/g'],
    ['/../g', 'web3://a.eth/g'],
    ['g.', 'web3://a.eth/b/c/g.'],
    ['.g', 'web3://a.eth/b/c/.g'],
    ['g..', 'web3://a.eth/b/c/g..'],
    ['..g', 'web3://a.eth/b/c/..g'],
    ['./../g', 'web3://a.eth/b/g'],
    ['./g/.', 'web3://a.eth/b/c/g/'],
    ['g/./h', 'web3://a.eth/b/c/g/h'],
    ['g/../h', 'web3://a.eth/b/c/h'],
    ['g;x=1/./y', 'web3://a.eth/b/c/g;x=1/y'],
    ['g;x=1/../y', 'web3://a.eth/b/c/y'],
    ['g?y/./x', 'web3://a.eth/b/c/g?y/./x'],
    ['g?y/../x', 'web3://a.eth/b/c/g?y/../x'],
    ['g#s/./x', 'web3://a.eth/b/c/g#s/./x'],
    ['g#s/../x', 'web3://a.eth/b/c/g#s/../x']
  ]
  it.each(normal)('resolves %j to %s', (reference, expected) => {
    expect(resolveReference(base, reference)).toBe(expected)
  })
  it.each(abnormal)('resolves the abnormal %j to %s', (reference, expected) => {
    expect(resolveReference(base, reference)).toBe(expected)
  })

  it('resolves an absolute web3:// reference to itself, normalised', () => {
    expect(resolveReference(base, 'W3://B.eth/x#f')).toBe('web3://b.eth/x#f')
  })

  it('starts a path at the root when the base has none', () => {
    expect(resolveReference('web3://a.eth', 'x/y')).toBe('web3://a.eth/x/y')
    expect(resolveReference('web3://a.eth', '?x=1')).toBe('web3://a.eth?x=1')
  })

  it('keeps the base chain when it was written, and the fragment of the reference only', () => {
    expect(resolveReference('web3://a.eth:1/p/q#old', 'r')).toBe('web3://a.eth:1/p/r')
  })

  it('takes a parsed base, and does not treat %2e as a dot segment', () => {
    expect(resolveReference(parseWeb3Url('web3://a.eth/p/q'), '%2e%2e/x')).toBe('web3://a.eth/p/%2e%2e/x')
  })

  it('refuses a reference with another scheme, or one that makes the URL invalid', () => {
    expect(failure(() => resolveReference(base, 'https://a.eth/')).facts['reason']).toBe('scheme')
    expect(failure(() => resolveReference(base, 'a b')).facts['reason']).toBe('control-or-space')
    expect(failure(() => resolveReference(base, 'web3://a.eth:10/x')).code).toBe('unsupported-chain')
  })
})
