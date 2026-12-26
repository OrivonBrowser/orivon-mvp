import { describe, expect, it } from 'vitest'
import { readExtensionManifest } from '../../../broker/policy/extension-manifest.js'
import { describeExtensionInstall } from '../../../broker/policy/extension-install-description.js'
import type { ExtensionInstallDescription, ExtensionUseRow } from '../../../broker/policy/extension-install-description.js'
import { integrationGrantRisk } from '../../../standards/risk-table.js'
import { riskLevelOf } from '../../consent/risk-scale.js'
import { liveDoublePress } from '../../shell/question/question-rows.js'
import { MAX_CHOICES, normaliseSpec } from '../../shell/question/question-spec.js'
import { extensionInstallQuestion } from '../extension-install-question.js'

function described (extra: Record<string, unknown>, uses: readonly ExtensionUseRow[] = [], source: 'file' | 'store' | 'site' = 'file'): ExtensionInstallDescription {
  const read = readExtensionManifest({ manifest_version: 3, name: 'Blocker', version: '1.0.0', ...extra })
  if (!read.ok) throw new Error(read.reason)
  return describeExtensionInstall(read.facts, source, { uses, ...(source === 'site' ? { carrier: 'bisq.eth' } : {}) })
}

const ETH: ExtensionUseRow = { code: 'ETH_NET_0_1_READONLY', words: 'Ethereum network (read)', detail: 'Read balances\nAnswered by Helios (verified)', risk: 2 }
const WRITE: ExtensionUseRow = { code: 'ETH_NET_0_1_SEND', words: 'Ethereum network (send)', detail: 'Send transactions you have signed', risk: 8 }

describe('the risk of the host row', () => {
  it('is the table\'s for every site: nine, high', () => {
    const spec = extensionInstallQuestion(described({ host_permissions: ['<all_urls>'] }))
    expect(integrationGrantRisk('extension', 'all-sites')).toBe(9)
    expect(spec.choices?.[0]).toMatchObject({ message: 'Read and change all your data on all websites', risk: 'high', fixed: true })
    expect(spec.warning).toBe(true)
  })

  it('is the table\'s for a list of sites: five, medium', () => {
    const spec = extensionInstallQuestion(described({ host_permissions: ['https://a.com/*', 'https://b.com/*', 'https://c.org/*'] }))
    expect(integrationGrantRisk('extension', 'listed-sites')).toBe(5)
    expect(spec.choices?.[0]).toMatchObject({ message: 'Read and change your data on 3 sites: a.com, b.com, c.org', risk: 'medium', fixed: true })
    expect(spec.warning).toBe(false)
  })

  it('is the table\'s for every site when the hosts are whole top-level names: high, one more press than a list', () => {
    const spec = extensionInstallQuestion(described({ host_permissions: ['*://*.com/*', '*://*.org/*', '*://*.net/*', '*://*.eth/*'] }))
    expect(spec.choices?.[0]).toMatchObject({ message: 'Read and change all your data on all websites', risk: 'high', fixed: true })
    expect(spec.warning).toBe(true)
    expect(liveDoublePress(normaliseSpec(spec), undefined)).toEqual([0])
  })

  it('reads the table at the time of the question, not a copy of its numbers', () => {
    const spec = extensionInstallQuestion(described({ host_permissions: ['<all_urls>'] }))
    expect(spec.choices?.[0]?.risk).toBe(riskLevelOf(integrationGrantRisk('extension', 'all-sites')))
  })

  it('is absent for an extension with no host access, which has no row about it', () => {
    const spec = extensionInstallQuestion(described({ permissions: ['cookies'] }))
    expect(spec.choices?.map((choice) => choice.message)).toEqual(['Read and change your cookies'])
    expect(spec.choices?.[0]?.risk).toBeUndefined()
  })
})

describe('the agree button', () => {
  it('needs two presses while the all-sites row is on, and one for a list of sites', () => {
    const all = normaliseSpec(extensionInstallQuestion(described({ host_permissions: ['<all_urls>'] })))
    const some = normaliseSpec(extensionInstallQuestion(described({ host_permissions: ['https://a.com/*'] })))
    expect(liveDoublePress(all, undefined)).toEqual([0])
    expect(liveDoublePress(some, undefined)).toEqual([])
    expect(all.guarded).toEqual([0])
  })

  it('needs two presses for a high standard it uses even from a list of sites', () => {
    const spec = normaliseSpec(extensionInstallQuestion(described({ host_permissions: ['https://a.com/*'], orivon: { codes: [ETH.code] } }, [ETH, WRITE])))
    expect(spec.choices?.map((choice) => choice.risk)).toEqual(['medium', 'high', 'low'])
    expect(liveDoublePress(spec, undefined)).toEqual([0])
  })

  it('needs one press when nothing it reaches is high', () => {
    const spec = normaliseSpec(extensionInstallQuestion(described({ host_permissions: ['https://a.com/*'] }, [ETH])))
    expect(liveDoublePress(spec, undefined)).toEqual([])
  })

  it('cancels by default and agrees with Add extension, or the word the description gives', () => {
    const spec = extensionInstallQuestion(described({}))
    expect(spec).toMatchObject({ kind: 'consent', buttons: ['Add extension', 'Cancel'], cancelId: 1, focus: 'dialog' })
    expect(extensionInstallQuestion({ title: 'Remove extension', message: 'Remove X?', detail: '', warning: false, accept: 'Remove' }).buttons).toEqual(['Remove', 'Cancel'])
  })
})

describe('the rows of what it uses from the browser', () => {
  it('has a row for each, tagged with its code, with its detail and its level', () => {
    const spec = extensionInstallQuestion(described({ orivon: { codes: [ETH.code] } }, [ETH]))
    expect(spec.choices).toEqual([{ id: 'r0', icon: 'code-network', message: 'Uses from your browser: Ethereum network (read)', detail: ETH.detail, tag: ETH.code, fixed: true, risk: 'low' }])
  })

  it('begins the detail with a code too long to be a tag', () => {
    const code = `A_${'B'.repeat(50)}_0_1`
    const spec = extensionInstallQuestion(described({}, [{ code, words: 'Thing', detail: 'Reads it', risk: 1 }]))
    expect(spec.choices?.[0]).toMatchObject({ detail: `${code}\nReads it` })
    expect(spec.choices?.[0]?.tag).toBeUndefined()
  })

  it('lists the riskiest first, and names every standard the last row stands for', () => {
    const many = Array.from({ length: 10 }, (_, index): ExtensionUseRow => ({ code: `ETH_NET_0_1_X${String(index)}`, words: `Group ${String(index)}`, detail: '', risk: index === 9 ? 9 : 1 }))
    const spec = extensionInstallQuestion(described({}, many))
    expect(spec.choices).toHaveLength(8)
    expect(spec.choices?.[0]).toMatchObject({ tag: 'ETH_NET_0_1_X9', risk: 'high' })
    expect(spec.choices?.[7]).toMatchObject({ message: 'and 3 more', risk: 'low' })
    const named = normaliseSpec(spec).choices?.[7]?.detail
    expect(named?.split('\n')).toEqual([6, 7, 8].map((index) => `ETH_NET_0_1_X${String(index)}: Group ${String(index)}`))
    expect(liveDoublePress(normaliseSpec(spec), undefined)).toEqual([0])
  })

  it('never lists more rows than a question holds, so no row is dropped unseen', () => {
    const permissions = ['tabs', 'cookies', 'clipboardRead', 'clipboardWrite', 'downloads', 'notifications', 'management', 'privacy', 'proxy', 'debugger', 'bookmarks', 'history', 'topSites', 'downloads.open', 'sessions', 'browsingData', 'readingList', 'search', 'tabGroups', 'pageCapture', 'identity', 'webRequest']
    const uses = Array.from({ length: 9 }, (_, index): ExtensionUseRow => ({ code: `ETH_NET_0_1_Y${String(index)}`, words: `Group ${String(index)}`, detail: '', risk: 1 }))
    const spec = extensionInstallQuestion(described({ host_permissions: ['<all_urls>'], permissions }, uses))
    const kept = normaliseSpec(spec).choices ?? []
    expect(spec.choices?.length).toBeLessThanOrEqual(MAX_CHOICES)
    expect(kept).toHaveLength(spec.choices?.length ?? 0)
    expect(kept.at(-1)?.message).toBe('and 3 more')
    expect(kept.at(-1)?.detail).toContain('ETH_NET_0_1_Y8: Group 8')
    expect(kept[0]?.risk).toBe('high')
  })
})

describe('the score line', () => {
  it('says not judged for an extension nobody carries', () => {
    expect(extensionInstallQuestion(described({}, [], 'store')).facts).toEqual(['Web3 Score: not judged'])
  })

  it('names the level, the provider and the site whose copy it is', () => {
    const read = readExtensionManifest({ manifest_version: 3, name: 'Blocker', version: '1.0.0' })
    if (!read.ok) throw new Error(read.reason)
    const spec = extensionInstallQuestion(describeExtensionInstall(read.facts, 'file', { score: { level: 3, by: 'Attila', carrier: 'bisq.eth' } }))
    expect(spec.facts).toEqual(['Web3 Score: L3 (Attila), for the copy bisq.eth carries'])
  })
})

describe('the question for a copy a Web3site carries', () => {
  it('lays out who carries it before the score, and the title names the site', () => {
    const spec = extensionInstallQuestion(described({}, [], 'site'))
    expect(spec.title).toBe('Add “Blocker” from bisq.eth?')
    expect(spec.facts).toEqual(['Carried by: bisq.eth, not from the Chrome Web Store', 'Web3 Score: not judged, for the copy bisq.eth carries'])
  })

  it('keeps every fact through the normalised question', () => {
    expect(normaliseSpec(extensionInstallQuestion(described({}, [], 'site'))).facts).toHaveLength(2)
  })
})

describe('the words around the rows', () => {
  it('carries the title and message, and the detail only when there is one', () => {
    const spec = extensionInstallQuestion(described({ host_permissions: ['https://a.com/*'], optional_permissions: ['bookmarks'] }, [], 'store'))
    expect(spec.title).toBe('Add “Blocker” to Orivon?')
    expect(spec.message).toBe('Blocker')
    expect(spec.detail).toContain('It may later ask for:')
    expect(extensionInstallQuestion(described({})).detail).toBeUndefined()
  })

  it('asks a removal as plain words, with no rows and no score', () => {
    const spec = extensionInstallQuestion({ title: 'Remove extension', message: 'Remove X?', detail: '', warning: false, accept: 'Remove' })
    expect(spec.choices).toBeUndefined()
    expect(spec.facts).toBeUndefined()
    expect(spec.detail).toBeUndefined()
  })

  it('names no site the question is about: it is about the extension', () => {
    expect(extensionInstallQuestion(described({ host_permissions: ['<all_urls>'] })).origin).toBeUndefined()
  })
})
