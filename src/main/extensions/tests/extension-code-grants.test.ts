import { describe, expect, it, vi } from 'vitest'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { fail } from '../../../broker/errors.js'
import { extensionPrincipal } from '../../../broker/policy/principal.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { CodeFacts } from '../../consent/code-grant-words.js'
import { createExtensionCodeGrants } from '../extension-code-grants.js'

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const PRINCIPAL = extensionPrincipal(ID) ?? ''
const NET = 'BTC_NET_0_1'

function build () {
  const ledger = new CodeGrantLedger({ now: () => 5 })
  const use = createUseCapability({
    ledger,
    standards: createStandardRegistry([moduleJson() as StandardModule]),
    now: () => 5,
    canonical: (origin) => { if (!origin.startsWith('https://')) throw fail('internal', 'not an origin'); return origin }
  })
  const logged: string[] = []
  const facts: CodeFacts = {
    title: 'Bitcoin network',
    icon: 'code-network',
    learns: {},
    answeredBy: { read: { name: 'Helios', where: 'verified', connection: 'not rated' } }
  }
  const grants = createExtensionCodeGrants(() => ({ use }) as unknown as Broker, () => (code) => code === NET ? facts : undefined, (line) => { logged.push(line) })
  return { ledger, grants, logged, use }
}

describe('what an extension asks for at install', () => {
  it('words each group of a code a page may use as a row, and says so for a code this browser does not define', () => {
    const { grants } = build()
    const rows = grants.rowsFor([NET, 'XMR_0_1'])
    expect(rows.length).toBeGreaterThanOrEqual(2)
    const first = rows[0]
    expect(first).toMatchObject({ code: NET })
    expect(first?.words).toMatch(/^Bitcoin network \(\w+\)$/)
    expect(first?.detail).toContain('Answered by')
    expect(rows.at(-1)).toEqual({ code: 'XMR_0_1', words: 'XMR_0_1, a standard this browser does not describe', detail: 'Nothing in this browser describes it yet.', risk: 5 })
    expect(grants.rowsFor([])).toEqual([])
  })

  it('takes each row\'s risk from the group, its module\'s risk raised to its section\'s floor', () => {
    const { grants, use } = build()
    const groups = use.plan(`chrome-extension://${'a'.repeat(32)}`, [NET]).codes[0]?.groups ?? []
    const rows = grants.rowsFor([NET]).filter((row) => row.code === NET)
    expect(rows.map((row) => row.risk)).toEqual(groups.map((group) => group.risk))
  })

  it('names who answers a group now, and says when nothing does', () => {
    const { grants, use } = build()
    const ids = (use.plan(`chrome-extension://${'a'.repeat(32)}`, [NET]).codes[0]?.groups ?? []).map((group) => group.id)
    const details = grants.rowsFor([NET]).map((row) => row.detail)
    expect(details.filter((detail) => detail === 'Answered by Helios (verified) · Integration not rated').length).toBe(ids.filter((id) => id === 'read').length)
    expect(details.filter((detail) => detail === 'No provider yet. You can choose one after allowing.').length).toBe(ids.filter((id) => id !== 'read').length)
  })

  it('lists every answerer of a code keyed by namespace with the endings it serves, as a site\'s question does, never the first alone', () => {
    const ens = { name: "Orivon's ENS resolver", where: 'this computer', connection: 'not rated' } as const
    const facts: CodeFacts = {
      title: 'Names',
      icon: 'code-network',
      learns: {},
      answeredBy: { read: ens },
      answerers: { read: [{ ...ens, endings: ['.eth'] }, { name: 'Alt names', where: 'this computer', connection: 'not rated', endings: ['.alt'] }] }
    }
    const { use } = build()
    const grants = createExtensionCodeGrants(() => ({ use }) as unknown as Broker, () => (code) => code === NET ? facts : undefined)
    const reads = grants.rowsFor([NET]).filter((row) => row.words === 'Names (read)')
    expect(reads.map((row) => row.detail)).toEqual([[
      "Answered by Orivon's ENS resolver (this computer) for .eth · Integration not rated",
      'Answered by Alt names (this computer) for .alt · Integration not rated',
      "A name's ending picks who answers it, and a name system added later answers its own endings."
    ].join('\n')])
  })

  it('words a group by what it lets the extension do when the browser\'s standards are not up yet', () => {
    const { use } = build()
    const early = createExtensionCodeGrants(() => ({ use }) as unknown as Broker)
    const rows = early.rowsFor([NET])
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.words !== '' && !row.words.startsWith('Bitcoin network'))).toBe(true)
  })

  it('records every group the question showed, marked as asked at install, and nothing for an unknown code', () => {
    const { grants, ledger } = build()
    grants.record(ID, [NET, 'XMR_0_1'])
    const rows = ledger.granted(PRINCIPAL)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.code === NET && row.duration === 'remembered' && row.askedAtInstall)).toBe(true)
  })

  it('replaces what was held: an update that asks for fewer codes holds fewer, and none holds none', () => {
    const { grants, ledger } = build()
    grants.record(ID, [NET])
    expect(ledger.granted(PRINCIPAL).length).toBeGreaterThan(0)
    grants.record(ID, [])
    expect(ledger.granted(PRINCIPAL)).toEqual([])
  })

  it('a silent update grants nothing for a code that was unknown when the question was drawn', () => {
    const { ledger, use } = build()
    const grants = createExtensionCodeGrants(() => ({ use }) as unknown as Broker)
    grants.record(ID, ['XMR_0_1'])
    expect(ledger.granted(PRINCIPAL)).toEqual([])
    grants.record(ID, [NET, 'XMR_0_1'], { asked: true })
    const held = ledger.granted(PRINCIPAL).length
    expect(held).toBeGreaterThan(0)
    grants.record(ID, [NET, 'XMR_0_1'], { asked: false })
    expect(ledger.granted(PRINCIPAL).length).toBe(held)
    grants.record(ID, ['XMR_0_1', 'ETH_NET_0_1_READONLY'], { asked: false })
    expect(ledger.granted(PRINCIPAL)).toEqual([])
  })

  it('forgets everything on removal, and nothing of another extension', () => {
    const { grants, ledger } = build()
    const other = extensionPrincipal('ponmlkjihgfedcbaponmlkjihgfedcba') ?? ''
    grants.record(ID, [NET])
    grants.record('ponmlkjihgfedcbaponmlkjihgfedcba', [NET])
    grants.forget(ID)
    expect(ledger.granted(PRINCIPAL)).toEqual([])
    expect(ledger.granted(other).length).toBeGreaterThan(0)
  })

  it('never throws, and logs, when the broker is not there or the id is not an extension\'s', () => {
    const { grants, logged } = build()
    const none = createExtensionCodeGrants(() => undefined)
    expect(none.rowsFor([NET])).toEqual([])
    none.record(ID, [NET])
    none.forget(ID)
    grants.record('not an id', [NET])
    grants.forget('not an id')
    expect(logged).toEqual([])
  })
})

describe('what an extension kept in the IPFS node', () => {
  const OTHER_ID = 'ponmlkjihgfedcbaponmlkjihgfedcba'

  it('is forgotten for the extension\'s principal alone', async () => {
    const forgetFiles = vi.fn(async () => {})
    const grants = createExtensionCodeGrants(() => undefined, undefined, undefined, forgetFiles)
    await grants.forgetKept(ID)
    expect(forgetFiles).toHaveBeenCalledExactlyOnceWith(PRINCIPAL)
    expect(forgetFiles).not.toHaveBeenCalledWith(extensionPrincipal(OTHER_ID))
  })

  it('never rejects: a node that could not be asked is logged, and an id that is not an extension\'s asks nothing', async () => {
    const logged: string[] = []
    const forgetFiles = vi.fn(async () => { throw new Error('a partition could not be named anew') })
    const grants = createExtensionCodeGrants(() => undefined, undefined, (line) => { logged.push(line) }, forgetFiles)
    await expect(grants.forgetKept(ID)).resolves.toBeUndefined()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('a partition could not be named anew')
    await grants.forgetKept('not an id')
    expect(forgetFiles).toHaveBeenCalledTimes(1)
    await expect(createExtensionCodeGrants(() => undefined).forgetKept(ID)).resolves.toBeUndefined()
  })
})
