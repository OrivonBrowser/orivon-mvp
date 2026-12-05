import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { setState } from '../registry-edit.js'
import { claimedSchemes } from '../claimed-schemes.js'
import { BUILTIN_PROTOCOLS } from '../../protocols/builtin.js'
import type { IntegrationEntry } from '../registry-model.js'
import { ORIGIN, accepted, builtIn, installed, installedId, seeded } from './fixtures.js'

const none = (): undefined => undefined
/** A scheme a built-in protocol descriptor serves, which no integration may claim. */
const BUILTIN_SCHEME = BUILTIN_PROTOCOLS.flatMap((protocol) => protocol.schemes)[0] as string
/** Turns off the row `id`. */
const withdrawn = (id: string) => (entry: IntegrationEntry): string | undefined => entry.id === id ? 'withdrawn' : undefined

const protocolOf = (id: string, schemes: readonly string[], extra: Record<string, unknown> = {}): Integration & { readonly schemes: readonly string[] } => ({ type: 'protocol', id, name: id.toUpperCase(), schemes, ...extra }) as Integration & { readonly schemes: readonly string[] }

/** One row for each scheme of a declaration, as an install writes them. */
function rowsOf (declaration: Integration & { readonly schemes: readonly string[] }, extra: Partial<Parameters<typeof installed>[2]> = {}): ReturnType<typeof installed>[] {
  return declaration.schemes.map((scheme) => installed(declaration, scheme, extra))
}

const schemesOf = (entries: readonly IntegrationEntry[], revocationOf: (entry: IntegrationEntry) => string | undefined = none): string[] => claimedSchemes(entries, revocationOf).map((claim) => claim.scheme)

describe('claimedSchemes', () => {
  it('names each scheme whose protocol row is the active one, with the words its declaration gives', () => {
    const entries = seeded(...rowsOf(protocolOf('mynet', ['mynet', 'othernet'], { followsNames: true, loadingScreen: { title: 'Reading', detail: 'A moment' } })))
    expect(claimedSchemes(entries, none)).toEqual([
      { scheme: 'mynet', followsNames: true, loadingScreen: { title: 'Reading', detail: 'A moment' }, row: installedId('mynet'), name: 'MYNET', site: 'site.example' },
      { scheme: 'othernet', followsNames: true, loadingScreen: { title: 'Reading', detail: 'A moment' }, row: installedId('mynet'), name: 'MYNET', site: 'site.example' }
    ])
  })

  it('leaves out a row that is idle, off, or turned off by the revocation list, and claims nothing in its place', () => {
    const first = seeded(...rowsOf(protocolOf('first', ['mynet'])))
    const both = seeded(...rowsOf(protocolOf('first', ['mynet'])), ...rowsOf(protocolOf('second', ['mynet'])))
    expect(claimedSchemes(both, none).map((claim) => claim.row)).toEqual([installedId('first')])
    expect(schemesOf(accepted(setState(first, { id: installedId('first'), key: 'mynet' }, 'off')))).toEqual([])
    expect(schemesOf(first, withdrawn(installedId('first')))).toEqual([])
    expect(schemesOf(both, withdrawn(installedId('first')))).toEqual([])
  })

  it('claims a scheme for a row Orivon ships exactly as for one a site offered, and reads no flag that tells them apart', () => {
    const shipped = seeded(builtIn('shipnet', 'protocol', 'shipnet'))
    const offered = seeded(installed(protocolOf('shipnet', ['shipnet']), 'shipnet'))
    expect(claimedSchemes(shipped, none)).toEqual([{ scheme: 'shipnet', followsNames: false, row: 'builtin:shipnet', name: 'SHIPNET' }])
    expect(claimedSchemes(offered, none).map(({ scheme, followsNames }) => ({ scheme, followsNames }))).toEqual([{ scheme: 'shipnet', followsNames: false }])
  })

  it('names the site that offered a row, and none for a row whose files the browser carries under a name no site can hold', () => {
    const declaration = protocolOf('shipnet', ['shipnet'])
    const carried = seeded(builtIn('shipnet', 'protocol', 'shipnet', { hosted: { origin: 'https://carried.orivon.invalid', declaration, declarationHash: 'c'.repeat(64) } }))
    const offered = seeded(installed(declaration, 'shipnet'))
    expect(claimedSchemes(carried, none).map((claim) => claim.site)).toEqual([undefined])
    expect(claimedSchemes(offered, none).map((claim) => claim.site)).toEqual(['site.example'])
  })

  it('claims nothing for a row of another type, nor for a scheme the browser or the internet keeps', () => {
    const entries = seeded(
      installed({ type: 'link-scheme', id: 'links', name: 'Links', schemes: ['fixproto'] } as Integration, 'fixproto'),
      installed(protocolOf('web', ['https']), 'https', { origin: ORIGIN }),
      installed(protocolOf('own', [BUILTIN_SCHEME]), BUILTIN_SCHEME),
      installed(protocolOf('mine', ['mynet']), 'mynet')
    )
    expect(schemesOf(entries)).toEqual(['mynet'])
  })

  it('claims a scheme no built-in protocol descriptor serves, `ipfs` among them: the IPFS package serves it as an integration', () => {
    expect(BUILTIN_PROTOCOLS.flatMap((protocol) => protocol.schemes)).not.toContain('ipfs')
    expect(schemesOf(seeded(installed(protocolOf('own', ['ipfs']), 'ipfs')))).toEqual(['ipfs'])
  })

  it('claims a scheme once and lists the schemes in the order of the rows', () => {
    const entries = seeded(installed(protocolOf('b', ['bnet']), 'bnet'), installed(protocolOf('a', ['anet']), 'anet'))
    expect(schemesOf(entries)).toEqual(['bnet', 'anet'])
    expect(claimedSchemes([], none)).toEqual([])
  })
})
