import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { NodeHosting } from '../node-hosting.js'
import { askEachTimeRow } from '../builtins/link-schemes.js'
import { createProtocolReplace } from '../protocol-replace.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { ORIGIN, createRig, pressed, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const protocol = (...schemes: string[]): Integration => ({ type: 'protocol', id: 'chat', name: 'Chat on the web', schemes, entry: 'protocol.html' }) as Integration
const firstProtocol = (...schemes: string[]): Integration => ({ type: 'protocol', id: 'first', name: 'First', schemes, entry: 'protocol.html' }) as Integration
const files = { 'protocol.html': '<!doctype html><title>protocol</title>' }
const systemApp = (scheme: string): string | undefined => scheme === 'tg' ? 'Telegram Desktop' : undefined

/** A page that answers the schemes of these tests and refuses any other, as the conformance tests of a protocol need. */
const serving: ConformanceInvoke = async (fn, args) => {
  if (fn === 'read' || !['tg', 'chatnet', 'free'].includes(String(args[0]))) throw Object.assign(new Error('invalid'), { code: 'invalid' })
  return fn === 'canonical' ? { name: String(args[1]).toLowerCase(), refusal: null } : { mountId: 'm1', identity: null, problem: null, detail: null }
}

/** The host of a protocol page. */
const nodes: NodeHosting = { start: async () => ({ ok: true, invokeFor: (): ConformanceInvoke => serving, end: async () => {} }) }

const rowsOf = (made: Rig, id = 'chat'): readonly (readonly [string, string])[] => made.integrations.entries().filter((entry) => entry.type === 'protocol' && entry.id === `${ORIGIN}#${id}`).map((entry) => [entry.key, entry.state] as const)

describe('a protocol row added for a scheme an app opens the links of', () => {
  it('starts idle and is offered, while a scheme nobody holds starts in use, so nothing takes the links before the person answers', async () => {
    const made = start({ site: { integrations: [protocol('tg', 'chatnet')], files } })
    const offered = vi.fn(async (_rows: readonly { id: string, key: string }[]) => { expect(rowsOf(made)).toEqual([['tg', 'idle'], ['chatnet', 'on']]) })
    const up = updatesRig(made, { nodes, replaceOffer: offered, systemApp })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(offered).toHaveBeenCalledOnce()
    expect(offered.mock.calls[0]?.[0]).toEqual([{ id: `${ORIGIN}#chat`, key: 'tg' }, { id: `${ORIGIN}#chat`, key: 'chatnet' }])
    expect(rowsOf(made)).toEqual([['tg', 'idle'], ['chatnet', 'on']])
  })

  it('takes the links only when the offer is answered with the second button, and stays idle when the question cannot be shown', async () => {
    const answered = async (answer: QuestionResult | Error): Promise<readonly (readonly [string, string])[]> => {
      const made = start({ site: { integrations: [protocol('tg')], files } })
      const asked: QuestionSpec[] = []
      const replace = createProtocolReplace({ service: made.integrations, turnedOff: () => false, systemApp })
      const replaceOffer: NonNullable<Parameters<typeof updatesRig>[1]>['replaceOffer'] = async (rows) => {
        await replace.offer(rows, async (spec) => { asked.push(spec); if (answer instanceof Error) throw answer; return answer })
      }
      const up = updatesRig(made, { nodes, replaceOffer, systemApp })
      expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
      expect(asked.map((spec) => spec.title)).toEqual(['Open tg: links in the browser with Chat on the web (app.example.com)?'])
      return rowsOf(made)
    }
    expect(await answered(pressed(1))).toEqual([['tg', 'on']])
    expect(await answered(pressed(0))).toEqual([['tg', 'idle']])
    expect(await answered(new Error('no window'))).toEqual([['tg', 'idle']])
  })

  it('asks about each scheme alone: the replace question for one another row serves, the question about links for one an app holds, none for the rest', async () => {
    const made = start({ site: { integrations: [firstProtocol('chatnet'), protocol('tg', 'chatnet', 'free')], files } })
    const asked: QuestionSpec[] = []
    const replace = createProtocolReplace({ service: made.integrations, turnedOff: () => false, systemApp })
    const replaceOffer: NonNullable<Parameters<typeof updatesRig>[1]>['replaceOffer'] = async (rows) => {
      await replace.offer(rows, async (spec) => { asked.push(spec); return pressed(1) })
    }
    expect(await updatesRig(made, { nodes, replaceOffer, systemApp }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(asked.map((spec) => spec.title)).toEqual(['Open tg: links in the browser with Chat on the web (app.example.com)?', 'Open chatnet:// addresses with Chat on the web (app.example.com)?'])
    expect(rowsOf(made)).toEqual([['tg', 'on'], ['chatnet', 'on'], ['free', 'on']])
    expect(rowsOf(made, 'first')).toEqual([['chatnet', 'idle']])
  })

  it('starts idle when the system cannot say which program opens the scheme, and a scheme it can say nobody opens starts in use', async () => {
    const made = start({ site: { integrations: [protocol('tg', 'chatnet')], files } })
    const cannotSay = async (scheme: string): Promise<string | undefined> => { if (scheme === 'tg') throw new Error('xdg-mime: not found'); return undefined }
    expect(await updatesRig(made, { nodes, systemApp: cannotSay }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(rowsOf(made)).toEqual([['tg', 'idle'], ['chatnet', 'on']])
  })

  it('starts idle when the person has the browser ask about the scheme each time, with no program of the system involved', async () => {
    const made = start({ site: { integrations: [protocol('tg', 'chatnet')], files } })
    const asking = made.integrations.change((rows) => add(rows, askEachTimeRow('tg')))
    expect(asking.ok).toBe(true)
    expect(await updatesRig(made, { nodes }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(rowsOf(made)).toEqual([['tg', 'idle'], ['chatnet', 'on']])
  })

  it('reads the system before the registry changes and never inside the change, so a slow system holds nothing up', async () => {
    const made = start({ site: { integrations: [protocol('tg', 'chatnet')], files } })
    const order: string[] = []
    const change = made.integrations.change.bind(made.integrations)
    made.integrations.change = ((edit: Parameters<typeof change>[0]) => change((rows) => { order.push('change'); return edit(rows) })) as typeof change
    const slow = async (scheme: string): Promise<string | undefined> => {
      order.push(`read ${scheme}`)
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push(`done ${scheme}`)
      return scheme === 'tg' ? 'Telegram Desktop' : undefined
    }
    expect(await updatesRig(made, { nodes, systemApp: slow }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(rowsOf(made)).toEqual([['tg', 'idle'], ['chatnet', 'on']])
    const firstChange = order.indexOf('change')
    expect(firstChange).toBeGreaterThan(-1)
    expect(order.slice(0, firstChange).sort()).toEqual(['done chatnet', 'done tg', 'read chatnet', 'read tg'])
    expect(order.slice(firstChange)).not.toContainEqual(expect.stringMatching(/^(read|done) /u))
  })

  it('is in use at once when no app opens the links of its scheme, as it was before the system was asked', async () => {
    const made = start({ site: { integrations: [protocol('tg')], files } })
    const up = updatesRig(made, { nodes })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(rowsOf(made)).toEqual([['tg', 'on']])
  })
})

describe('an update that makes a protocol serve another scheme', () => {
  it('adds the row for a scheme an app opens the links of idle, and offers only the scheme it added', async () => {
    const made = start({ site: { integrations: [protocol('chatnet')], files } })
    expect(await updatesRig(made, { nodes, systemApp }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.serve({ version: '2.0.0', integrations: [protocol('chatnet', 'tg')], files })
    const offered = vi.fn(async (_rows: readonly { id: string, key: string }[]) => {})
    const up = updatesRig(made, { nodes, replaceOffer: offered, systemApp })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(rowsOf(made)).toEqual([['chatnet', 'on'], ['tg', 'idle']])
    expect(offered).toHaveBeenCalledOnce()
    expect(offered.mock.calls[0]?.[0]).toEqual([{ id: `${ORIGIN}#chat`, key: 'tg' }])
  })

  it('adds the row for a scheme idle when the system cannot say which program opens it', async () => {
    const made = start({ site: { integrations: [protocol('chatnet')], files } })
    expect(await updatesRig(made, { nodes }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.serve({ version: '2.0.0', integrations: [protocol('chatnet', 'tg')], files })
    const cannotSay = async (): Promise<string | undefined> => { throw new Error('xdg-mime: not found') }
    expect(await updatesRig(made, { nodes, systemApp: cannotSay }).updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(rowsOf(made)).toEqual([['chatnet', 'on'], ['tg', 'idle']])
  })

  it('is offered once by an install that asks the update first, after the install has finished, for the scheme the update added and no other', async () => {
    const trade = tradeFile()
    const swap = tradeFile('SWAP_0_1')
    const swapDeclaration = standardDeclaration(swap, { id: 'swap', name: 'Swap', code: (JSON.parse(swap) as { code: string }).code, module: 'swap.json' })
    const old = { ...files, 'trade.json': trade }
    const made = start({ site: { integrations: [protocol('chatnet'), standardDeclaration(trade)], files: old } })
    const gate = { skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }
    expect(await updatesRig(made, { nodes, systemApp, ...gate }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.serve({ version: '2.0.0', integrations: [protocol('chatnet', 'tg'), standardDeclaration(trade), swapDeclaration], files: { ...old, 'protocol.html': '<!doctype html><title>protocol 2</title>', 'swap.json': swap } })
    const order: string[] = []
    const ask: typeof made.deps.ask = async (caller, spec, signal) => { order.push(spec.title ?? ''); return await made.deps.ask(caller, spec, signal) }
    const replaceOffer: NonNullable<Parameters<typeof updatesRig>[1]>['replaceOffer'] = async (rows) => { order.push(`replace ${rows.map((row) => row.key).join()}`) }
    const up = updatesRig(made, { ask, nodes, replaceOffer, systemApp, ...gate })
    expect(await up.runner.install({ hintedUrl: ORIGIN, ids: ['swap'] })).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#swap`] })
    expect(order.filter((entry) => entry.startsWith('replace'))).toEqual(['replace tg'])
    expect(order.at(-1)).toBe('replace tg')
    expect(rowsOf(made)).toEqual([['chatnet', 'on'], ['tg', 'idle']])
  })
})
