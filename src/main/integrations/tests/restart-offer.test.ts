import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { PlanItem } from '../install-plan.js'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { KNOWN_NAMESPACES } from '../../../protocols/known-namespaces.js'
import { LATER, RESTART_NOW, mappedBy, namespacesToRestartFor, offerRestart, restartQuestion, resolversAddedBy } from '../restart-offer.js'
import type { UpdateItem } from '../update-plan.js'
import { cryptoDeclaration, resolverDeclaration } from './support.js'

const item = (declaration: Integration): PlanItem => ({ declaration }) as unknown as PlanItem
const none = (): boolean => false
const answered = (response: number, clicked = true): QuestionResult => ({ response, checkboxChecked: false, ...(clicked ? { clicked: true as const } : {}) })

describe('the namespaces a restart opens', () => {
  it('are those the resolvers added that this run does not route, each once and in the order declared', () => {
    const items = [item(resolverDeclaration('a', ['.sol', '.eth'])), item(cryptoDeclaration('monero')), item(resolverDeclaration('b', ['.bonk', '.sol']))]
    expect(namespacesToRestartFor(items, (namespace) => namespace === '.eth')).toEqual(['.sol', '.bonk'])
    expect(namespacesToRestartFor(items, () => true)).toEqual([])
    expect(namespacesToRestartFor([item(cryptoDeclaration('monero'))], none)).toEqual([])
  })

  it('leave out a name the internet\'s DNS answers, which no restart opens', () => {
    const items = [item(resolverDeclaration('a', ['.sol', '.com', '*'])), item(resolverDeclaration('b', ['.org']))]
    expect(namespacesToRestartFor(items, none)).toEqual(['.sol'])
  })
})

describe('the launch map a restart is offered against', () => {
  const launched = (...installed: string[]): ProtocolAddresses => {
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    addresses.mapNamespaces(installedNamesDescriptor([...KNOWN_NAMESPACES, ...installed]))
    return addresses
  }

  it('holds a known namespace, a namespace of a resolver installed at launch in any state, and the built-in ones, so adding a resolver for them offers no restart', () => {
    const routed = mappedBy(launched('.sleeping'))
    const items = [item(resolverDeclaration('orv', ['.orv'])), item(resolverDeclaration('sleeping', ['.sleeping'])), item(resolverDeclaration('ens', ['.eth']))]
    expect(namespacesToRestartFor(items, routed)).toEqual([])
  })

  it('leaves out a namespace nothing mapped, which is the one a restart opens', () => {
    const items = [item(resolverDeclaration('orv', ['.orv'])), item(resolverDeclaration('sol', ['.sol']))]
    expect(namespacesToRestartFor(items, mappedBy(launched()))).toEqual(['.sol'])
  })
})

describe('the namespaces an update added', () => {
  const update = (installed: Integration, next: Integration | undefined): UpdateItem => ({ installed, next: next === undefined ? undefined : { declaration: next } }) as unknown as UpdateItem

  it('are those a resolver declares now that the person had not accepted, listed alone', () => {
    const added = resolversAddedBy([update(resolverDeclaration('a', ['.sol']), resolverDeclaration('a', ['.sol', '.bonk'])), update(resolverDeclaration('b', ['.sui']), resolverDeclaration('b', ['.sui']))])
    expect(added.map((planned) => planned.declaration)).toEqual([resolverDeclaration('a', ['.bonk'])])
  })

  it('are all of them for a resolver that was another type, and none for a removed one or another type', () => {
    expect(resolversAddedBy([update(cryptoDeclaration('monero'), resolverDeclaration('a', ['.sol']))]).map((planned) => planned.declaration)).toEqual([resolverDeclaration('a', ['.sol'])])
    expect(resolversAddedBy([update(resolverDeclaration('a', ['.sol']), undefined), update(cryptoDeclaration('monero'), cryptoDeclaration('monero'))])).toEqual([])
  })
})

describe('the restart question', () => {
  it('says which names open after a restart, with Later as the way out and Restart now guarded', () => {
    const one = restartQuestion(['.fixturens'])
    expect(one).toMatchObject({ kind: 'notice', message: 'Restart Orivon to open .fixturens names.', buttons: ['Later', 'Restart now'], cancelId: LATER, guarded: [RESTART_NOW], focus: 'dialog' })
    expect(restartQuestion(['.sol', '.bonk']).message).toBe('Restart Orivon to open .sol and .bonk names.')
    expect(restartQuestion(['.sol', '.bonk', '.ens']).message).toBe('Restart Orivon to open .sol, .bonk and .ens names.')
  })
})

describe('offering the restart', () => {
  const items = [item(resolverDeclaration('sol', ['.sol']))]

  it('restarts when Restart now is pressed, and returns the namespaces either way', async () => {
    const restart = vi.fn()
    const ask = vi.fn(async (_caller: unknown, _spec: QuestionSpec) => answered(RESTART_NOW))
    expect(await offerRestart({ routed: none, restart }, ask, items, undefined, undefined)).toEqual(['.sol'])
    expect(restart).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0]?.[1].message).toBe('Restart Orivon to open .sol names.')
  })

  it.each([['Later', answered(LATER)], ['a way out', answered(RESTART_NOW, false)]])('does not restart for %s', async (_name, answer) => {
    const restart = vi.fn()
    expect(await offerRestart({ routed: none, restart }, async () => answer, items, undefined, undefined)).toEqual(['.sol'])
    expect(restart).not.toHaveBeenCalled()
  })

  it('does not restart when the page that asked is gone before the answer', async () => {
    const restart = vi.fn()
    const gone = AbortSignal.abort()
    await offerRestart({ routed: none, restart }, async () => answered(RESTART_NOW), items, undefined, gone)
    expect(restart).not.toHaveBeenCalled()
  })

  it('asks nothing when every namespace is routed already', async () => {
    const ask = vi.fn(async () => answered(LATER))
    expect(await offerRestart({ routed: () => true, restart: vi.fn() }, ask, items, undefined, undefined)).toEqual([])
    expect(ask).not.toHaveBeenCalled()
  })

  it('does not fail the install when the question cannot be shown', async () => {
    const restart = vi.fn()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await offerRestart({ routed: none, restart }, async () => { throw new Error('the window is gone') }, items, undefined, undefined)).toEqual(['.sol'])
    expect(restart).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
