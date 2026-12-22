import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setState } from '../../../integrations/registry-edit.js'
import { ownRequestsWords as settingsWords } from '../../../renderer/pages/shared/tunnel-words.js'
import { HELD_LINE } from '../../../renderer/pages/settings/sections/tunnels.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { NYM_ID, SOCKS5_ID, defaultTunnelRow, shownTunnelState } from '../builtins/tunnels.js'
import { tunnelKeyOf } from '../../route/tunnel-keys.js'
import { createDefaultTunnel, HELD_WORDS, ownRequestsWords, useTunnelQuestion } from '../default-tunnel.js'
import type { DefaultTunnelKind } from '../default-tunnel.js'
import { createIntegrationsService } from '../integrations-service.js'
import { builtIn, installed, profile } from './support.js'

const TUNNEL: Integration = { type: 'tunnel', id: 'tor', name: 'Tor', kinds: ['tcp'] }
const INSTALLED = { id: 'https://site.example#tor', key: 'browser' }
const NYM = { id: NYM_ID, key: 'browser' }
const SOCKS5 = { id: SOCKS5_ID, key: 'browser' }

function setup (options: { readonly privateSession?: boolean, readonly answer?: QuestionResult, readonly settings?: 'ok' | 'locked', readonly turnedOff?: boolean } = {}) {
  const service = createIntegrationsService({ userData: profile(), privateSession: options.privateSession ?? false, log: () => {} })
  service.seedBuiltIns([builtIn('nym', 'tunnel', 'browser', { id: NYM_ID }), builtIn('socks5', 'tunnel', 'browser', { id: SOCKS5_ID })])
  service.change((rows) => setState(rows, NYM, 'on'))
  if (!(options.privateSession ?? false)) service.install(installed(TUNNEL, 'browser'))
  const calls: string[] = []
  const asked: QuestionSpec[] = []
  const tunnel = createDefaultTunnel({
    service,
    turnedOff: () => options.turnedOff ?? false,
    setKind: (kind: DefaultTunnelKind) => {
      calls.push(`${kind} (installed ${service.entries().find((row) => row.id === INSTALLED.id)?.state ?? 'absent'})`)
      return options.settings === 'locked' ? { ok: false, reason: 'locked' } : { ok: true }
    }
  })
  const ask = async (spec: QuestionSpec): Promise<QuestionResult> => {
    asked.push(spec)
    return options.answer ?? { response: 1, checkboxChecked: false, clicked: true }
  }
  const stateOf = (id: string): string | undefined => service.entries().find((row) => row.id === id)?.state
  return { tunnel, ask, asked, calls, stateOf }
}

describe('Make default on a tunnel of the whole browser', () => {
  it('writes the setting for a built-in tunnel and nothing else, with no question', async () => {
    const { tunnel, ask, asked, calls, stateOf } = setup()
    expect(await tunnel.use(SOCKS5, ask)).toEqual({ ok: true })
    expect(await tunnel.use(NYM, ask)).toEqual({ ok: true })
    expect(calls).toEqual(['socks5 (installed on)', 'nym (installed on)'])
    expect(asked).toEqual([])
    // Every tunnel stays on: the press chooses the default and switches no other off.
    expect(stateOf(NYM_ID)).toBe('on')
    expect(stateOf(SOCKS5_ID)).toBe('on')
  })

  it('asks about an installed tunnel in the words Settings asks, switches it on and then writes the setting', async () => {
    const { tunnel, ask, asked, calls, stateOf } = setup()
    expect(await tunnel.use(INSTALLED, ask)).toEqual({ ok: true })
    expect(asked).toEqual([useTunnelQuestion('Tor')])
    expect(asked[0]?.title).toBe('Use Tor as the default tunnel?')
    expect(asked[0]?.message).toBe(settingsWords('Tor'))
    expect(asked[0]?.buttons).toEqual(['Cancel', 'Use Tor'])
    // The setting names the tunnel by its key, written after the registry holds it on.
    expect(calls).toEqual([`${tunnelKeyOf('integration:https://site.example#tor')} (installed on)`])
    expect(stateOf(INSTALLED.id)).toBe('on')
    expect(stateOf(NYM_ID)).toBe('on')
  })

  it('leaves everything as it was when the question is cancelled or closed', async () => {
    for (const answer of [{ response: 0, checkboxChecked: false, clicked: true as const }, { response: 0, checkboxChecked: false }, { response: 2, checkboxChecked: false, clicked: true as const }]) {
      const { tunnel, ask, calls, stateOf } = setup({ answer })
      expect(await tunnel.use(INSTALLED, ask)).toMatchObject({ ok: false, reason: 'declined' })
      expect(calls).toEqual([])
      expect(stateOf(INSTALLED.id)).toBe('on')
      expect(stateOf(NYM_ID)).toBe('on')
    }
  })

  it('refuses a private window with the words Settings gives, before any question', async () => {
    const { tunnel, ask, asked, calls } = setup({ privateSession: true })
    expect(await tunnel.use(NYM, ask)).toEqual({ ok: false, reason: 'failed', detail: HELD_WORDS })
    expect(asked).toEqual([])
    expect(calls).toEqual([])
  })

  it('says the same when the settings store holds the setting', async () => {
    const { tunnel, ask } = setup({ settings: 'locked' })
    expect(await tunnel.use(NYM, ask)).toEqual({ ok: false, reason: 'failed', detail: HELD_WORDS })
  })

  it('refuses a row Orivon turned off, and a row that is not a tunnel of the whole browser', async () => {
    const off = setup({ turnedOff: true })
    expect(await off.tunnel.use(NYM, off.ask)).toEqual({ ok: false, reason: 'turned-off' })
    const { tunnel, ask, calls } = setup()
    expect(await tunnel.use({ id: NYM_ID, key: 'elsewhere' }, ask)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await tunnel.use({ id: 'builtin:missing', key: 'browser' }, ask)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(calls).toEqual([])
  })

  it('uses the words Settings uses for the question and for a private window', () => {
    expect(ownRequestsWords('Tor')).toBe(settingsWords('Tor'))
    expect(HELD_WORDS).toBe(HELD_LINE)
  })
})

describe('the row the page shows as the default tunnel', () => {
  const rows = (() => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([builtIn('nym', 'tunnel', 'browser', { id: NYM_ID }), builtIn('socks5', 'tunnel', 'browser', { id: SOCKS5_ID })])
    service.install(installed(TUNNEL, 'browser'))
    service.change((entries) => setState(entries, INSTALLED, 'on'))
    return service.entries()
  })()
  const shown = (kind: string): string[] => rows.filter((row) => row.type === 'tunnel').map((row) => `${row.id}:${shownTunnelState(row, defaultTunnelRow(rows, kind)?.id)}`)

  it('is the one the setting names: an installed tunnel while one is switched on, else a built-in', () => {
    expect(defaultTunnelRow(rows, 'integration')?.id).toBe(INSTALLED.id)
    expect(defaultTunnelRow(rows, 'socks5')?.id).toBe(SOCKS5_ID)
    expect(defaultTunnelRow(rows, 'nym')?.id).toBe(NYM_ID)
  })

  it('reads on for that row alone, so an installed tunnel switched on beside another default reads idle', () => {
    expect(shown('integration')).toEqual([`${NYM_ID}:idle`, `${SOCKS5_ID}:idle`, `${INSTALLED.id}:on`])
    expect(shown('nym')).toEqual([`${NYM_ID}:on`, `${SOCKS5_ID}:idle`, `${INSTALLED.id}:idle`])
    expect(shown('socks5')).toEqual([`${NYM_ID}:idle`, `${SOCKS5_ID}:on`, `${INSTALLED.id}:idle`])
  })

  it('leaves a row that is off, and a row of another group, as it is', () => {
    const nym = rows.find((row) => row.id === NYM_ID)
    const off = nym === undefined ? undefined : { ...nym, state: 'off' as const }
    expect(off === undefined ? undefined : shownTunnelState(off, SOCKS5_ID)).toBe('off')
    const node = nym === undefined ? undefined : { ...nym, type: 'network-node' as const, state: 'on' as const }
    expect(node === undefined ? undefined : shownTunnelState(node, SOCKS5_ID)).toBe('on')
    expect(nym === undefined ? undefined : shownTunnelState(nym, undefined)).toBe(nym?.state)
  })
})
