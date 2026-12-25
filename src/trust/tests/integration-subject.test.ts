import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { identityOfInstalled, integrationIdOf, isIntegrationId } from '../integration-subject.js'
import type { InstalledIntegration, IntegrationIdentity } from '../integration-subject.js'
import { describeBuiltins } from '../../main/integrations/builtins/index.js'
import { standardsSource } from '../../main/integrations/builtins/standards.js'
import { builtinEnv } from '../../main/integrations/seed-builtins.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'

const HEX = 'ab'.repeat(32)
const BUNDLE = `sha256:${HEX}`

const pinned = (declarationId: string, bundleHash = BUNDLE): IntegrationIdentity => ({ kind: 'pinned', bundleHash, declarationId })

describe('integrationIdOf: an integration installed with its site\'s bundle pinned', () => {
  it('files it under the bundle hash and its declaration id, so a sibling of the same bundle is another subject', () => {
    expect(integrationIdOf(pinned('swap-quotes'))).toBe(`integration:${HEX}#swap-quotes`)
    expect(integrationIdOf(pinned('catalogue'))).toBe(`integration:${HEX}#catalogue`)
    expect(integrationIdOf(pinned('swap-quotes'))).not.toBe(integrationIdOf(pinned('catalogue')))
  })

  it('takes a declaration id as the broker\'s principal does: lower case, digits, dot, underscore and hyphen, at most 64 characters', () => {
    for (const id of ['a', '0', 'a.b_c-d', 'x'.repeat(64)]) expect(integrationIdOf(pinned(id))).toBe(`integration:${HEX}#${id}`)
  })

  it.each([
    ['empty', ''],
    ['a capital', 'Swap'],
    ['past 64 characters', 'x'.repeat(65)],
    ['a second #', 'a#b'],
    ['a leading hyphen', '-a'],
    ['a leading dot', '.a'],
    ['a space', 'a b'],
    ['a slash', 'a/b'],
    ['a newline', 'a\nb'],
    ['a non-ASCII letter', 'café']
  ])('refuses a declaration id with %s', (_why, id) => {
    expect(integrationIdOf(pinned(id))).toBeUndefined()
  })

  it.each([
    ['bare hex', HEX],
    ['capitals', `sha256:${'AB'.repeat(32)}`],
    ['63 digits', `sha256:${HEX.slice(1)}`],
    ['65 digits', `sha256:${HEX}a`],
    ['another type', `cid:${HEX}`],
    ['nothing', '']
  ])('refuses a bundle hash that is %s', (_why, bundleHash) => {
    expect(integrationIdOf(pinned('swap-quotes', bundleHash))).toBeUndefined()
  })
})

describe('integrationIdOf: an integration that is one file, pinned by its own hash', () => {
  it('files a library, an extension or a component under sha256: and the lower-case hex of its file', () => {
    expect(integrationIdOf({ kind: 'file', hash: HEX })).toBe(`sha256:${HEX}`)
  })

  it.each([
    ['capitals', 'AB'.repeat(32)],
    ['the prefix', BUNDLE],
    ['31 bytes', 'ab'.repeat(31)],
    ['33 bytes', 'ab'.repeat(33)],
    ['a non-hex digit', `${'ab'.repeat(31)}zz`],
    ['nothing', '']
  ])('refuses a file hash that is %s', (_why, hash) => {
    expect(integrationIdOf({ kind: 'file', hash })).toBeUndefined()
  })
})

describe('integrationIdOf: an integration Orivon ships (provisional)', () => {
  it('files a built-in under integration:builtin: and the name of its row, like any other integration', () => {
    expect(integrationIdOf({ kind: 'builtin', rowId: 'builtin:ethfs' })).toBe('integration:builtin:ethfs')
    expect(integrationIdOf({ kind: 'builtin', rowId: 'builtin:btc-swap-refund-testnet' })).toBe('integration:builtin:btc-swap-refund-testnet')
  })

  it.each([
    ['no builtin: prefix', 'ethfs'],
    ['an installed row', 'https://site.example#ethfs'],
    ['no name', 'builtin:'],
    ['a capital in a name', 'builtin:EthFS'],
    ['a capital in a standard\'s code beside a lower-case letter', 'builtin:std-Eth_0_1'],
    ['a standard\'s code with a character past letters, digits and _', 'builtin:std-ETH-0-1'],
    ['a second colon', 'builtin:eth:fs'],
    ['a space', 'builtin:eth fs'],
    ['a # that would pass for a bundle id', `builtin:${HEX}#x`],
    ['past 64 characters', `builtin:${'x'.repeat(65)}`]
  ])('refuses a row id with %s', (_why, rowId) => {
    expect(integrationIdOf({ kind: 'builtin', rowId })).toBeUndefined()
  })
})

describe('integrationIdOf: the row of a standard, whose code is upper case', () => {
  const rows = standardsSource({ modules: OFFICIAL_MODULES }).map((row) => row.id)

  it('lower-cases the letters of the row id, so the one row an integration list holds for ETH_0_1 is filed under a form a provider can judge', () => {
    expect(rows).toContain('builtin:std-ETH_0_1')
    expect(integrationIdOf({ kind: 'builtin', rowId: 'builtin:std-ETH_0_1' })).toBe('integration:builtin:std-eth_0_1')
    expect(integrationIdOf({ kind: 'builtin', rowId: 'builtin:std-WEB3_SCORE_0_1' })).toBe('integration:builtin:std-web3_score_0_1')
  })

  it('gives every standard row a well-formed identifier, written by integrationIdOf and read back by isIntegrationId', () => {
    expect(rows.length).toBe(OFFICIAL_MODULES.length)
    for (const rowId of rows) {
      const id = integrationIdOf({ kind: 'builtin', rowId })
      expect(id, rowId).toBeDefined()
      expect(isIntegrationId(id ?? ''), rowId).toBe(true)
      expect(id, rowId).toBe(`integration:${rowId.toLowerCase()}`)
    }
  })

  it('gives no two standard rows one identifier, and none the identifier of a built-in named in lower case', () => {
    const ids = rows.map((rowId) => integrationIdOf({ kind: 'builtin', rowId }))
    expect(new Set(ids).size).toBe(rows.length)
    const lowerCase = describeBuiltins({ ...builtinEnv(), linkSchemes: () => ['mailto', 'sms'] }).map((row) => row.id).filter((rowId) => rowId === rowId.toLowerCase())
    // The lower-case rows are the control: the Cryptos, nodes and name resolvers that left the build with their packages took some of them, so the floor is under the count that remains.
    expect(lowerCase.length).toBeGreaterThan(21)
    for (const rowId of lowerCase) expect(ids, rowId).not.toContain(`integration:${rowId}`)
  })

  it('leaves a row id that is already lower case exactly as it is', () => {
    for (const rowId of ['builtin:ethfs', 'builtin:saved-passwords', 'builtin:ask-https', 'builtin:no-source-ipfs', 'builtin:std-eth_0_1']) {
      expect(integrationIdOf({ kind: 'builtin', rowId })).toBe(`integration:${rowId}`)
    }
  })
})

describe('integrationIdOf: an integration that is only its declaration', () => {
  it('files it under integration:decl: and the hash of its canonical declaration, which is all of it', () => {
    expect(integrationIdOf({ kind: 'declaration', hash: HEX })).toBe(`integration:decl:${HEX}`)
  })

  it('cannot be taken for a bundle form or a built-in', () => {
    const id = integrationIdOf({ kind: 'declaration', hash: HEX }) ?? ''
    expect(id).not.toContain('#')
    expect(id).not.toContain('builtin:')
  })

  it.each([
    ['capitals', 'AB'.repeat(32)],
    ['the prefix', BUNDLE],
    ['31 bytes', 'ab'.repeat(31)],
    ['33 bytes', 'ab'.repeat(33)],
    ['nothing', '']
  ])('refuses a declaration hash that is %s', (_why, hash) => {
    expect(integrationIdOf({ kind: 'declaration', hash })).toBeUndefined()
  })
})

describe('isIntegrationId', () => {
  it('is true for exactly what integrationIdOf writes', () => {
    for (const identity of [pinned('swap-quotes'), { kind: 'file', hash: HEX }, { kind: 'builtin', rowId: 'builtin:ethfs' }, { kind: 'declaration', hash: HEX }] as const) {
      const id = integrationIdOf(identity)
      expect(id !== undefined && isIntegrationId(id)).toBe(true)
    }
  })

  it.each([
    '',
    `integration:${HEX}`,
    `integration:${HEX}#`,
    `integration:${HEX}#Swap`,
    `integration:${BUNDLE}#swap`,
    `integration:${HEX.toUpperCase()}#swap`,
    `integration:${HEX} #swap`,
    `integration:builtin:`,
    `integration:builtin:Ethfs`,
    `integration:builtin:ethfs `,
    `integration:decl:`,
    `integration:decl:${HEX.slice(1)}`,
    `integration:decl:${HEX}a`,
    `integration:decl:${HEX.toUpperCase()}`,
    `integration:decl:${HEX}#swap`,
    `Integration:${HEX}#swap`,
    `${HEX}#swap`,
    `website:${HEX}#swap`
  ])('is false for %j', (id) => {
    expect(isIntegrationId(id)).toBe(false)
  })
})

describe('the documented declaration vector', () => {
  it('files the documented web3-score declaration under the documented hash', async () => {
    const { declarationHashOf } = await import('../../loader/manifest/integrations.js')
    const hash = declarationHashOf({ type: 'web3-score', id: 'scores', name: 'Scores', address: 'https://scores.example/score' })
    expect(hash).toBe('178575d7ba578c7387236d75704f77c23155252ec0ef19afe20b80db576d3665')
  })
})

describe('identityOfInstalled', () => {
  const OTHER = 'cd'.repeat(32)
  const installed = (over: Partial<InstalledIntegration>): InstalledIntegration => ({ type: 'network-node', declarationId: 'quotes', declarationHash: OTHER, bundleHash: BUNDLE, fileHash: undefined, codeless: false, ...over })
  const idOf = (over: Partial<InstalledIntegration>): string | undefined => {
    const identity = identityOfInstalled(installed(over))
    return identity === undefined ? undefined : integrationIdOf(identity)
  }

  it('files an integration whose site bundle was pinned by that bundle and its declaration id', () => {
    expect(idOf({ type: 'dashboard' })).toBe(`integration:${HEX}#quotes`)
  })

  it('files a component or a standard that also names its own file by the bundle, as every other integration of the site is', () => {
    expect(idOf({ type: 'network-node', fileHash: OTHER })).toBe(`integration:${HEX}#quotes`)
    expect(idOf({ type: 'standard', fileHash: OTHER })).toBe(`integration:${HEX}#quotes`)
  })

  it('files a library and an extension by their one file, though a bundle was pinned for the site', () => {
    expect(idOf({ type: 'library', fileHash: OTHER })).toBe(`sha256:${OTHER}`)
    expect(idOf({ type: 'extension', fileHash: OTHER })).toBe(`sha256:${OTHER}`)
  })

  it('files an integration with a file and no pinned bundle by the file', () => {
    expect(idOf({ type: 'network-node', fileHash: OTHER, bundleHash: undefined })).toBe(`sha256:${OTHER}`)
  })

  it('files an integration that is only data by the hash of its declaration, however its site\'s other integrations were installed', () => {
    expect(idOf({ type: 'web3-score', bundleHash: undefined })).toBe(`integration:decl:${OTHER}`)
    expect(idOf({ type: 'catalogue', bundleHash: undefined })).toBe(`integration:decl:${OTHER}`)
    expect(idOf({ type: 'search', bundleHash: undefined })).toBe(`integration:decl:${OTHER}`)
  })

  it('files no link scheme under its declaration alone, which does not name the site its links go to', () => {
    expect(idOf({ type: 'link-scheme', bundleHash: undefined })).toBeUndefined()
    expect(idOf({ type: 'link-scheme' })).toBe(`integration:${HEX}#quotes`)
  })

  it('files a codeless integration by its declaration even when its site\'s bundle was pinned', () => {
    expect(idOf({ type: 'web3-score', codeless: true })).toBe(`integration:decl:${OTHER}`)
    expect(idOf({ type: 'catalogue', codeless: true, bundleHash: undefined })).toBe(`integration:decl:${OTHER}`)
    expect(idOf({ type: 'search', codeless: true, declarationHash: undefined })).toBe(`integration:${HEX}#quotes`)
  })

  it('goes on to the next form when one is malformed, and to none when every one is', () => {
    expect(idOf({ type: 'network-node', bundleHash: 'sha256:xyz', fileHash: HEX })).toBe(`sha256:${HEX}`)
    expect(idOf({ type: 'dashboard', bundleHash: 'sha256:xyz' })).toBe(`integration:decl:${OTHER}`)
    expect(idOf({ type: 'dashboard', bundleHash: 'sha256:xyz', declarationHash: 'nope' })).toBeUndefined()
    expect(idOf({ type: 'dashboard', bundleHash: undefined, declarationHash: undefined })).toBeUndefined()
  })
})

describe('the documented test vectors', () => {
  const sha256 = (id: string): string => createHash('sha256').update(id, 'utf8').digest('hex')
  const DOCUMENTED = '26054c511f3394b66c6a022a48d82e559d637ac4b111657482ec6b7a7447fbcf'

  it('put an integration in the bucket of the SHA-256 of its whole identifier, prefix included', () => {
    const id = integrationIdOf(pinned('swap-quotes', `sha256:${DOCUMENTED}`))
    expect(id).toBe(`integration:${DOCUMENTED}#swap-quotes`)
    expect(sha256(id ?? '').slice(0, 8)).toBe('4fb50266')
    expect(sha256(integrationIdOf({ kind: 'declaration', hash: DOCUMENTED }) ?? '').slice(0, 8)).toBe('43134bb4')
    expect(sha256('integration:builtin:ethfs').slice(0, 8)).toBe('178c8cf0')
  })
})
