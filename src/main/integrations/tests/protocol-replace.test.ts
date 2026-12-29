import { describe, expect, it } from 'vitest'
import type { Integration, ProtocolIntegration } from '../../../contracts/index.js'
import { replaceActive } from '../../../integrations/registry-edit.js'
import type { RegistryEdit, RegistryReplacement } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { WEB3_NAME, WEB3_ORIGIN } from '../../../packages/web3/integration/declaration.js'
import { createProtocolReplace, replaceQuestion } from '../protocol-replace.js'
import type { ProtocolReplaceDeps } from '../protocol-replace.js'
import { askEachTimeRow } from '../builtins/link-schemes.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, installed, seeded } from './support.js'

const mine: ProtocolIntegration = { type: 'protocol', id: 'mine', name: 'Mine', schemes: ['mynet'], entry: 'p.html' }
const yours: ProtocolIntegration = { type: 'protocol', id: 'yours', name: 'Yours', schemes: ['mynet'], entry: 'p.html' }
const MINE = { id: `${ORIGIN}#mine`, key: 'mynet' }
const YOURS = { id: `${OTHER_ORIGIN}#yours`, key: 'mynet' }
const pressed = (response: number): QuestionResult => ({ response, checkboxChecked: false, clicked: true })

function setup (seed: readonly IntegrationEntry[], extra: Partial<ProtocolReplaceDeps> = {}, answer: QuestionResult = pressed(1), privateSession = false) {
  let entries = seed
  const asked: QuestionSpec[] = []
  const service = {
    entries: () => entries,
    privateSession,
    change: (edit: (rows: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement) => {
      const result = edit(entries)
      if (!result.ok) return { ok: false, reason: result.reason }
      entries = result.entries
      return { ok: true }
    }
  } as unknown as ProtocolReplaceDeps['service']
  const replace = createProtocolReplace({ service, turnedOff: () => false, ...extra })
  const ask = async (spec: QuestionSpec): Promise<QuestionResult> => { asked.push(spec); return answer }
  const stateOf = (ref: { id: string, key: string }): string | undefined => entries.find((row) => row.id === ref.id && row.key === ref.key)?.state
  return { replace, ask, asked, stateOf }
}

/** Two installed rows for one scheme: the first added is in use, the second waits idle. */
const twoRows = (): readonly IntegrationEntry[] => seeded(installed(mine, 'mynet'), installed(yours, 'mynet', OTHER_ORIGIN))

describe('opening the addresses of a scheme with another integration', () => {
  it('asks "Open <scheme>:// addresses with <name>?", names both rows, and takes a second press', async () => {
    const { replace, asked, ask } = setup(twoRows())
    await replace.use(YOURS, ask)
    const [question] = asked
    expect(question?.title).toBe('Open mynet:// addresses with Yours (other.example)?')
    expect(question?.message).toContain('Mine (site.example) stays installed but idle')
    expect(question?.buttons).toEqual(['Keep Mine (site.example)', 'Open with Yours (other.example)'])
    expect(question?.doublePress).toEqual([1])
    expect(question?.cancelId).toBe(0)
    expect(question?.focus).toBe(0)
    expect(question?.risk).toBe('high')
    expect(question?.detail).toContain('no check by Orivon of what it sends')
  })

  it('says the same of a row the browser ships as of one that was installed', () => {
    const [shipped, other] = seeded(builtIn('web3', 'protocol', 'web3'), installed({ ...yours, schemes: ['web3'] }, 'web3')) as [IntegrationEntry, IntegrationEntry]
    const alone = replaceQuestion(other, shipped)
    const same = replaceQuestion({ ...other, builtIn: true }, { ...shipped, builtIn: false })
    expect(same).toEqual(alone)
    expect(JSON.stringify(alone)).not.toContain('built in')
  })

  it('shows the site an installed row came from beside its name, so a site\'s integration cannot pass for the one the packet added by carrying its name', () => {
    const [packet, lookalike] = seeded(installed({ ...mine, id: 'web3', name: WEB3_NAME, schemes: ['web3'] }, 'web3', WEB3_ORIGIN), installed({ ...mine, id: 'web3', name: WEB3_NAME, schemes: ['web3'] }, 'web3', 'https://evil.example')) as [IntegrationEntry, IntegrationEntry]
    const asked = replaceQuestion(lookalike, packet)
    expect(asked.title).toBe('Open web3:// addresses with web3:// on Ethereum (evil.example)?')
    expect(asked.buttons).toEqual(['Keep web3:// on Ethereum (web3.orivon.eth)', 'Open with web3:// on Ethereum (evil.example)'])
    const back = replaceQuestion(packet, lookalike)
    expect(back.buttons).toEqual(['Keep web3:// on Ethereum (evil.example)', 'Open with web3:// on Ethereum (web3.orivon.eth)'])
    expect(new Set([...asked.buttons, ...back.buttons]).size).toBe(4)
  })

  it('replaces on the second button and leaves the old row idle, one click back', async () => {
    const { replace, ask, stateOf } = setup(twoRows())
    expect(await replace.use(YOURS, ask)).toEqual({ ok: true })
    expect(stateOf(YOURS)).toBe('on')
    expect(stateOf(MINE)).toBe('idle')
  })

  it.each([
    ['the first button', pressed(0)],
    ['a way out of the question', { response: 0, checkboxChecked: false } satisfies QuestionResult],
    ['a press of the second button that was not a click', { response: 1, checkboxChecked: false } satisfies QuestionResult]
  ])('changes nothing when the answer is %s', async (_name, answer) => {
    const { replace, ask, stateOf } = setup(twoRows(), {}, answer)
    expect(await replace.use(YOURS, ask)).toEqual({ ok: false, reason: 'declined', detail: 'Mine stays as it was: you did not replace it.' })
    expect(stateOf(YOURS)).toBe('idle')
    expect(stateOf(MINE)).toBe('on')
  })

  it('asks nothing when no row is in use for the scheme, and nothing of the row that already is', async () => {
    const [only] = seeded(installed(mine, 'mynet'))
    const alone = setup([{ ...(only as IntegrationEntry), state: 'idle' }])
    expect(await alone.replace.use(MINE, alone.ask)).toEqual({ ok: true })
    expect(alone.asked).toEqual([])
    expect(alone.stateOf(MINE)).toBe('on')

    const { replace, ask, asked } = setup(twoRows())
    expect(await replace.use(MINE, ask)).toEqual({ ok: true })
    expect(asked).toEqual([])
  })

  it('refuses a row Orivon turned off, a private window and a row that is not a protocol, before any question', async () => {
    const { ask, asked } = setup(twoRows())
    expect(await setup(twoRows(), { turnedOff: () => true }).replace.use(YOURS, ask)).toEqual({ ok: false, reason: 'turned-off' })
    expect(await setup(twoRows(), {}, pressed(1), true).replace.use(YOURS, ask)).toEqual({ ok: false, reason: 'private-session' })
    expect(await setup(twoRows()).replace.use({ id: 'nothing', key: 'mynet' }, ask)).toEqual({ ok: false, reason: 'unknown-entry' })
    const score = seeded(installed({ type: 'web3-score', id: 'score', name: 'Score', address: 'ipfs://bafy' }, 'web3-score'))
    expect(await setup(score).replace.use({ id: `${ORIGIN}#score`, key: 'web3-score' }, ask)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(asked).toEqual([])
  })

  it('offers the replacement of each idle row it is given once, until one is chosen, and of no row of another kind', async () => {
    const { replace, ask, asked, stateOf } = setup(twoRows())
    await replace.offer([YOURS, MINE, { id: 'nothing', key: 'mynet' }], ask)
    expect(asked).toHaveLength(1)
    expect(stateOf(YOURS)).toBe('on')
    expect(stateOf(MINE)).toBe('idle')
  })

  it('asks once for each scheme, so a row for two of them is asked about for both', async () => {
    const twoSchemes: ProtocolIntegration = { ...yours, schemes: ['mynet', 'othernet'] }
    const rows = seeded(installed(mine, 'mynet'), installed({ ...mine, id: 'mine2', schemes: ['othernet'] }, 'othernet'), installed(twoSchemes, 'mynet', OTHER_ORIGIN), installed(twoSchemes, 'othernet', OTHER_ORIGIN))
    const { replace, ask, asked, stateOf } = setup(rows)
    await replace.offer([{ id: `${OTHER_ORIGIN}#yours`, key: 'mynet' }, { id: `${OTHER_ORIGIN}#yours`, key: 'othernet' }], ask)
    expect(asked.map((question) => question.title)).toEqual(['Open mynet:// addresses with Yours (other.example)?', 'Open othernet:// addresses with Yours (other.example)?'])
    expect(stateOf({ id: `${OTHER_ORIGIN}#yours`, key: 'othernet' })).toBe('on')
  })

  it('keeps the row in use when the offer is declined, and never lets a failure of the question undo the install', async () => {
    const declined = setup(twoRows(), {}, pressed(0))
    await declined.replace.offer([YOURS], declined.ask)
    expect(declined.stateOf(YOURS)).toBe('idle')
    const { replace, stateOf } = setup(twoRows())
    await expect(replace.offer([YOURS], async () => { throw new Error('no window') })).resolves.toBeUndefined()
    expect(stateOf(YOURS)).toBe('idle')
  })
})

describe('opening the links of a scheme an app takes', () => {
  const telegram: ProtocolIntegration = { type: 'protocol', id: 'tgnet', name: 'Telegram on the web', schemes: ['tg', 'tgother'], entry: 'p.html' }
  const chat: Integration = { type: 'link-scheme', id: 'chat', name: 'Chat app', schemes: ['tg'] }
  const TG = { id: `${ORIGIN}#tgnet`, key: 'tg' }
  const TG_OTHER = { id: `${ORIGIN}#tgnet`, key: 'tgother' }
  const systemApp = (scheme: string): string | undefined => scheme === 'tg' ? 'Telegram Desktop' : undefined

  /** The rows of a protocol for two schemes added idle, as an install does for a scheme an app takes; `tgother` has none. */
  const idleRows = (): readonly IntegrationEntry[] => seeded(installed(telegram, 'tg', ORIGIN, { idle: true }), installed(telegram, 'tgother'))

  it('asks before the row takes links the system hands to an app, naming the scheme and the app, and takes them only on the second button', async () => {
    const { replace, ask, asked, stateOf } = setup(idleRows(), { systemApp })
    expect(await replace.use(TG, ask)).toEqual({ ok: true })
    const [question] = asked
    expect(question?.title).toBe('Open tg: links in the browser with Telegram on the web (site.example)?')
    expect(question?.message).toContain('tg: links')
    expect(question?.message).toContain('Telegram Desktop')
    expect(question?.message).toContain('browser')
    expect(question?.buttons).toEqual(['Keep links as they are', 'Open with Telegram on the web (site.example)'])
    expect(question?.doublePress).toEqual([1])
    expect(question?.cancelId).toBe(0)
    expect(question?.focus).toBe(0)
    expect(stateOf(TG)).toBe('on')
  })

  it.each([
    ['the first button', pressed(0)],
    ['a way out of the question', { response: 0, checkboxChecked: false } satisfies QuestionResult],
    ['a press of the second button that was not a click', { response: 1, checkboxChecked: false } satisfies QuestionResult]
  ])('leaves the scheme with its app when the answer is %s', async (_name, answer) => {
    const { replace, ask, stateOf } = setup(idleRows(), { systemApp }, answer)
    expect(await replace.use(TG, ask)).toMatchObject({ ok: false, reason: 'declined' })
    expect(stateOf(TG)).toBe('idle')
  })

  it('asks the same of a scheme an app the person chose takes, naming that app and the site it comes from', async () => {
    const chosen = replaceActive(seeded(askEachTimeRow('tg'), installed(chat, 'tg', OTHER_ORIGIN), installed(telegram, 'tg', ORIGIN, { idle: true })), { id: `${OTHER_ORIGIN}#chat`, key: 'tg' })
    if (!chosen.ok) throw new Error('the app was not chosen')
    const { replace, ask, asked, stateOf } = setup(chosen.entries)
    expect(await replace.use(TG, ask)).toEqual({ ok: true })
    expect(asked[0]?.title).toBe('Open tg: links in the browser with Telegram on the web (site.example)?')
    expect(asked[0]?.message).toContain('Chat app')
    expect(asked[0]?.message).toContain('other.example')
    expect(stateOf(TG)).toBe('on')
  })

  it('asks, naming an app on this computer, when the system cannot say which program opens the scheme: a missing tool never lets the row take the links unasked', async () => {
    const cannotSay = async (): Promise<string | undefined> => { throw new Error('xdg-mime: not found') }
    const { replace, ask, asked, stateOf } = setup(idleRows(), { systemApp: cannotSay })
    expect(await replace.use(TG, ask)).toEqual({ ok: true })
    expect(asked[0]?.title).toBe('Open tg: links in the browser with Telegram on the web (site.example)?')
    expect(asked[0]?.message).toContain('Now tg: links open in an app on this computer.')
    expect(stateOf(TG)).toBe('on')
    const declined = setup(idleRows(), { systemApp: cannotSay }, pressed(0))
    expect(await declined.replace.use(TG, declined.ask)).toMatchObject({ ok: false, reason: 'declined', detail: 'tg: links stay with an app on this computer.' })
    expect(declined.stateOf(TG)).toBe('idle')
  })

  it('asks, naming the browser asking each time, when that is what the person has for the scheme', async () => {
    const { replace, ask, asked, stateOf } = setup(seeded(askEachTimeRow('tg'), installed(telegram, 'tg', ORIGIN, { idle: true })))
    expect(await replace.use(TG, ask)).toEqual({ ok: true })
    expect(asked[0]?.message).toContain('Now tg: links open in the app you choose each time.')
    expect(asked[0]?.doublePressNote).toContain('tg: links would stop opening in the app you choose each time.')
    expect(stateOf(TG)).toBe('on')
    const kept = setup(seeded(askEachTimeRow('tg'), installed(telegram, 'tg', ORIGIN, { idle: true })), {}, pressed(0))
    expect(await kept.replace.use(TG, kept.ask)).toMatchObject({ ok: false, reason: 'declined' })
    expect(kept.stateOf(TG)).toBe('idle')
  })

  it('asks nothing for a scheme no app takes, and nothing of a row that already opens its scheme', async () => {
    const free = setup(idleRows(), { systemApp })
    expect(await free.replace.use(TG_OTHER, free.ask)).toEqual({ ok: true })
    expect(free.asked).toEqual([])
    const open = setup(seeded(installed(telegram, 'tg')), { systemApp })
    expect(await open.replace.use(TG, open.ask)).toEqual({ ok: true })
    expect(open.asked).toEqual([])
  })

  it('asks, when a row for two schemes is offered, only about the scheme an app holds, and takes the other without a question', async () => {
    const { replace, ask, asked, stateOf } = setup(idleRows(), { systemApp })
    await replace.offer([TG, TG_OTHER], ask)
    expect(asked.map((question) => question.title)).toEqual(['Open tg: links in the browser with Telegram on the web (site.example)?'])
    expect(stateOf(TG)).toBe('on')
    expect(stateOf(TG_OTHER)).toBe('on')
  })
})
