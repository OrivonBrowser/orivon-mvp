import { describe, expect, it, vi } from 'vitest'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { fail } from '../../../broker/errors.js'
import { extensionPrincipal } from '../../../broker/policy/principal.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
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
  const grants = createExtensionCodeGrants(() => ({ use }) as unknown as Broker, (line) => { logged.push(line) })
  return { ledger, grants, logged, use }
}

describe('what an extension asks for at install', () => {
  it('words each group of a code a page may use, and says so for a code this browser does not define', () => {
    const { grants } = build()
    const lines = grants.wordsFor([NET, 'XMR_0_1'])
    expect(lines.length).toBeGreaterThanOrEqual(2)
    expect(lines.at(-1)).toBe('XMR_0_1: this browser has nothing for it')
    expect(grants.wordsFor([])).toEqual([])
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
    expect(none.wordsFor([NET])).toEqual([])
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
    const grants = createExtensionCodeGrants(() => undefined, undefined, forgetFiles)
    await grants.forgetKept(ID)
    expect(forgetFiles).toHaveBeenCalledExactlyOnceWith(PRINCIPAL)
    expect(forgetFiles).not.toHaveBeenCalledWith(extensionPrincipal(OTHER_ID))
  })

  it('never rejects: a node that could not be asked is logged, and an id that is not an extension\'s asks nothing', async () => {
    const logged: string[] = []
    const forgetFiles = vi.fn(async () => { throw new Error('the IPFS node is off') })
    const grants = createExtensionCodeGrants(() => undefined, (line) => { logged.push(line) }, forgetFiles)
    await expect(grants.forgetKept(ID)).resolves.toBeUndefined()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('the IPFS node is off')
    await grants.forgetKept('not an id')
    expect(forgetFiles).toHaveBeenCalledTimes(1)
    await expect(createExtensionCodeGrants(() => undefined).forgetKept(ID)).resolves.toBeUndefined()
  })
})
