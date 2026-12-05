// The plan of a site that offers a link scheme: it runs as the site's own page, and it may not list a scheme a protocol serves as an address.
import { describe, expect, it } from 'vitest'
import type { Integration, LinkSchemeIntegration, ProtocolIntegration } from '../../../contracts/index.js'
import { setState } from '../../../integrations/registry-edit.js'
import { checkDeclaration } from '../install-plan.js'
import type { DeclarationContext } from '../install-plan.js'
import { manifestRead, planDeps } from './plan-support.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, installed, seeded } from './support.js'

const links = (schemes: readonly string[], over: Partial<LinkSchemeIntegration> = {}): LinkSchemeIntegration => ({ type: 'link-scheme', id: 'links', name: 'Links', schemes, ...over })
const protocol = (schemes: readonly string[], over: Partial<ProtocolIntegration> = {}): ProtocolIntegration => ({ type: 'protocol', id: 'fix', name: 'Fix Net', schemes, entry: 'protocol.html', ...over })

function contextOf (over: Partial<DeclarationContext> = {}): DeclarationContext {
  const { deps } = planDeps(manifestRead(undefined))
  return { origin: ORIGIN, entries: [], standards: deps.standards, revocationFor: () => undefined, ...over }
}

const codesOf = (declaration: Integration, over: Partial<DeclarationContext> = {}): string[] => checkDeclaration(declaration, contextOf(over)).map((refusal) => refusal.code)

describe('a link scheme in a plan', () => {
  it('runs as the page of the site that lists it, with no page of its own to name, and needs no test seam to be added', () => {
    expect(codesOf(links(['magnet']))).toEqual([])
    expect(codesOf(links(['magnet', 'nostr'], { hosting: 'page' }))).toEqual([])
    expect(codesOf(links(['magnet']), { skipRunnableGate: true })).toEqual([])
    expect(codesOf(links(['magnet'], { hosting: 'data' }))).toEqual(['not-runnable'])
  })

  it('needs a page of its own when it opens payments, since that page reads the links', () => {
    expect(codesOf(links(['bitcoin'], { opens: 'payment' }))).toEqual(['no-page'])
    expect(codesOf(links(['bitcoin'], { opens: 'payment', entry: 'links.html' }))).toEqual([])
  })

  it.each(['orvint', 'orvints', 'orvint-gui', 'ORVINT', 'orivon', 'orivon-app', 'chrome-extension'])('is refused the scheme %s, which the browser keeps for its own pages and links, so no app can take them', (scheme) => {
    const refusals = checkDeclaration(links(['magnet', scheme]), contextOf())
    expect(refusals.map((refusal) => refusal.code)).toEqual(['reserved-scheme'])
    expect(refusals[0]?.words).toBe(`${scheme}: Orivon keeps the links of this scheme for itself, so no app can take them.`)
  })

  it.each(['orvin', 'orv', 'magnet', 'mailto', 'web3', 'xorvint'])('is not refused the scheme %s: only a scheme that is, or starts with, one the browser keeps is', (scheme) => {
    expect(codesOf(links([scheme]))).toEqual([])
  })

  it('is refused for a scheme a protocol serves now, and the words name the protocol and that scheme alone', () => {
    const entries = seeded(installed(protocol(['fixproto']), 'fixproto', OTHER_ORIGIN))
    const refusals = checkDeclaration(links(['magnet', 'fixproto']), contextOf({ entries }))
    expect(refusals.map((refusal) => refusal.code)).toEqual(['claimed-scheme'])
    expect(refusals[0]?.words).toBe('fixproto: links open in the browser through Fix Net, which serves fixproto:// addresses, so no app can take them.')
  })

  it('is refused for the scheme of a row Orivon ships exactly as for one a site offered', () => {
    const entries = seeded(builtIn('web3', 'protocol', 'web3'))
    expect(codesOf(links(['web3']), { entries })).toEqual(['claimed-scheme'])
  })

  it('is refused for a scheme the protocol listed beside it in the same install serves', () => {
    expect(codesOf(links(['fixproto']), { alongside: [protocol(['fixproto'])] })).toEqual(['claimed-scheme'])
    expect(codesOf(links(['otherproto']), { alongside: [protocol(['fixproto'])] })).toEqual([])
  })

  it('is not refused once nothing serves the scheme: the protocol row turned off, or turned off by the revocation list', () => {
    const entries = seeded(installed(protocol(['fixproto']), 'fixproto', OTHER_ORIGIN))
    const off = setState(entries, { id: entries[0]?.id ?? '', key: 'fixproto' }, 'off')
    if (!off.ok) throw new Error(off.reason)
    expect(codesOf(links(['fixproto']), { entries: off.entries })).toEqual([])
    expect(codesOf(links(['fixproto']), { entries, revocationFor: (subject) => subject.origin === OTHER_ORIGIN ? 'withdrawn' : undefined })).toEqual([])
  })

  it('names the row that serves the scheme when two protocol rows list it: one scheme, one claimed row', () => {
    const entries = seeded(installed(protocol(['fixproto']), 'fixproto', OTHER_ORIGIN), installed(protocol(['fixproto'], { id: 'second', name: 'Second' }), 'fixproto', ORIGIN))
    const refusals = checkDeclaration(links(['fixproto']), contextOf({ entries }))
    expect(refusals).toHaveLength(1)
    expect(refusals[0]?.words).toContain('through Fix Net')
  })
})
