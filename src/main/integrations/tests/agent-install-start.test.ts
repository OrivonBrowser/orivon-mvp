// Which rows of an install or an update question start switched on, by the type of the integration it asks about: an AI agent's start
// with only the groups that read on, every other type's with every optional row on. The runner and the update path are driven whole over
// the install rig, so the question the person is shown is the one read here.
import { afterEach, describe, expect, it } from 'vitest'
import { INTEGRATION_TYPES } from '../../../contracts/index.js'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { READS_START_ON_WORDS, readsStartOnOf } from '../install-prompt.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'
import type { UpdatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const FILES = { 'agent.html': '<!doctype html>', 'panel.html': '<!doctype html>' }
const READ = { code: 'WEB3_SCORE_0_1', why: 'Reads how a site is rated.', optional: true }
const KEEP = { code: 'IPFS_0_1', why: 'Keeps the notes it writes.', optional: true }
const agent = (uses: readonly object[], over: Record<string, unknown> = {}): Integration =>
  ({ type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html', uses, ...over }) as unknown as Integration

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''

/** How each row of a question starts, by its words. */
function ticks (spec: QuestionSpec | undefined): Record<string, 'fixed' | 'on' | 'off'> {
  return Object.fromEntries((spec?.choices ?? []).map((choice) => [choice.message, choice.fixed === true ? 'fixed' : choice.on === true ? 'on' : 'off']))
}

const AGENT_ROW = 'AI agent: acts for you through the standards you let it use'
const SCORE_READ = 'Web3 Score (read) · answered by nothing yet'
const IPFS_READ = 'Can send what it sees out through IPFS reads'
const IPFS_STORE = 'Can send data out through IPFS (add)'
const SEARCH_ROW = 'Search engine: receives what you type in the address bar'
const SHOWN_READ = 'IPFS (read) · answered by nothing yet'
const SHOWN_STORE = 'IPFS (store) · answered by nothing yet'

const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

describe('which types ask for a start with only the rows that read on', () => {
  it('is the AI agent alone', () => {
    expect(readsStartOnOf('ai-agent')).toEqual({ readsStartOn: true })
    for (const type of INTEGRATION_TYPES.filter((each) => each !== 'ai-agent')) expect(readsStartOnOf(type), type).toEqual({})
  })
})

describe('the install question of an integration a site offers', () => {
  it('starts an AI agent\'s optional groups on only when they read, and grants what is left on', async () => {
    const made = start({ site: { integrations: [agent([READ, KEEP])], files: FILES } })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.asked).toHaveLength(1)
    expect(ticks(made.asked[0])).toEqual({ [AGENT_ROW]: 'fixed', [SCORE_READ]: 'on', [IPFS_READ]: 'on', [IPFS_STORE]: 'off' })
    expect(made.asked[0]?.message).toContain(READS_START_ON_WORDS)
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'WEB3_SCORE_0_1', groups: ['read'] }, { code: 'IPFS_0_1', groups: ['read'] }])
  })

  it('grants a group the person switched on that started off', async () => {
    const made = start({ site: { integrations: [agent([KEEP])], files: FILES } })
    made.script.on = (spec) => (spec.choices ?? []).map((choice) => choice.id)
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['read', 'store'] }])
  })

  it('keeps a required group fixed, whatever it does', async () => {
    const made = start({ site: { integrations: [agent([{ ...KEEP, optional: false }])], files: FILES } })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const choices = made.asked[0]?.choices ?? []
    expect(choices.filter((choice) => choice.fixed === true)).toHaveLength(choices.length)
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['read', 'store'] }])
  })

  it('starts every optional row of any other type on, a group that writes included', async () => {
    const made = start({ site: { integrations: [searchDeclaration({ uses: [KEEP] })] } })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(ticks(made.asked[0])).toEqual({ [SEARCH_ROW]: 'fixed', [SHOWN_READ]: 'on', [SHOWN_STORE]: 'on' })
    expect(made.asked[0]?.message).not.toContain('starts off')
    expect(made.integrations.grants.get(principalOf('search'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['read', 'store'] }])
  })
})

describe('the update question of an AI agent', () => {
  /** The agent added with `first`, then the site serving it with `next`; the question the update asks is `made.asked[0]`. */
  async function updated (first: readonly object[], next: readonly object[], install?: (made: Rig) => void): Promise<{ made: Rig, up: UpdatesRig }> {
    const made = start({ site: { integrations: [agent(first)], files: FILES } })
    install?.(made)
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    delete made.script.on
    made.serve({ integrations: [agent(next)] })
    return { made, up }
  }

  it('starts a new optional group on only when it reads', async () => {
    const { made, up } = await updated([READ], [READ, KEEP])
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(ticks(made.asked[0])).toEqual({ [IPFS_READ]: 'on', [IPFS_STORE]: 'off' })
    expect(made.asked[0]?.message).toContain(READS_START_ON_WORDS)
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'WEB3_SCORE_0_1', groups: ['read'] }, { code: 'IPFS_0_1', groups: ['read'] }])
  })

  it('does not ask again about a group the person was asked about, and leaves it as they left it', async () => {
    const { made, up } = await updated([KEEP], [KEEP, READ], (rig) => { rig.script.on = (spec) => (spec.choices ?? []).filter((choice) => choice.message !== IPFS_READ).map((choice) => choice.id) })
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['store'] }])
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(ticks(made.asked[0])).toEqual({ [SCORE_READ]: 'on' })
    expect(made.asked[0]?.message).not.toContain(READS_START_ON_WORDS)
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['store'] }, { code: 'WEB3_SCORE_0_1', groups: ['read'] }])
  })

  it('keeps a group that started off and was left off, off', async () => {
    const { made, up } = await updated([KEEP], [KEEP, READ])
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['read'] }])
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['read'] }, { code: 'WEB3_SCORE_0_1', groups: ['read'] }])
  })

  it('grants none of the new rows when the person switches them all off, and keeps what it held', async () => {
    const { made, up } = await updated([KEEP], [KEEP, READ])
    made.script.on = () => []
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['read'] }])
  })

  it('asks about every group of an integration that was another type, as a new one, and starts only the reads on', async () => {
    const made = start({ site: { integrations: [{ ...scoreDeclaration(), id: 'helper' }], files: FILES } })
    const up = updatesRig(made, { skipRunnableGate: true })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.serve({ integrations: [agent([KEEP])] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(ticks(made.asked[0])).toEqual({ [AGENT_ROW]: 'fixed', [IPFS_READ]: 'on', [IPFS_STORE]: 'off' })
    expect(made.asked[0]?.message).toContain(READS_START_ON_WORDS)
    expect(made.integrations.grants.get(principalOf('helper'))?.uses).toEqual([{ code: 'IPFS_0_1', groups: ['read'] }])
  })

  it('starts every new optional row on for another type, as before', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.serve({ integrations: [searchDeclaration({ uses: [KEEP] })] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(ticks(made.asked[0])).toEqual({ [SHOWN_READ]: 'on', [SHOWN_STORE]: 'on' })
    expect(made.asked[0]?.message).not.toContain('starts off')
  })
})
