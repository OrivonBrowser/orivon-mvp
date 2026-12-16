import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { recordingHost } from '../default-browser-test-seam.js'
import { schemeAppDomain, schemeOfRow } from '../scheme-app-domain.js'
import type { SchemeAppDeps } from '../scheme-app-domain.js'

const protocol = (schemes: string[]): Integration => ({ type: 'protocol', id: 'fixture', name: 'Fixture protocol', schemes, entry: 'index.html' }) as unknown as Integration
const row = (key: string, over: { [K in keyof IntegrationEntry]?: IntegrationEntry[K] | undefined } = {}): IntegrationEntry =>
  ({ id: 'https://site.example#fixture', type: 'protocol', key, origin: 'https://site.example', builtIn: false, name: 'Fixture protocol', scope: 'browser', state: 'on', order: 0, installedAt: 1, declaration: protocol(['fixproto', 'fixdocs']), ...over }) as IntegrationEntry
const REF = { id: 'https://site.example#fixture', key: 'fixproto' }

function domain (over: Partial<SchemeAppDeps> = {}, mode: 'can-set' | 'default' | 'declined' = 'can-set'): { run: (command: unknown) => Promise<unknown>, host: ReturnType<typeof recordingHost> } {
  const host = recordingHost(mode, 'linux')
  const made = schemeAppDomain({ host, isPrivate: false, entries: () => [row('fixproto'), row('fixdocs', { state: 'idle' })], served: () => true, holder: async () => 'Telegram Desktop', wait: async () => {}, ...over })
  return { run: async (command) => await made.handle(command, undefined as never), host }
}

describe('the scheme an active row serves', () => {
  it('is read from the row\'s own declaration, only for the protocol row in use', () => {
    expect(schemeOfRow([row('fixproto')], REF.id, 'fixproto')).toBe('fixproto')
    expect(schemeOfRow([row('fixdocs', { state: 'idle' })], REF.id, 'fixdocs')).toBeUndefined()
    expect(schemeOfRow([row('fixproto', { state: 'off' })], REF.id, 'fixproto')).toBeUndefined()
    expect(schemeOfRow([row('fixproto', { type: 'link-scheme' })], REF.id, 'fixproto')).toBeUndefined()
    expect(schemeOfRow([row('fixother')], REF.id, 'fixother'), 'a key its declaration does not list').toBeUndefined()
    expect(schemeOfRow([row('fixproto', { declaration: undefined })], REF.id, 'fixproto')).toBeUndefined()
    expect(schemeOfRow([row('fixproto')], 'no-such-row', 'fixproto')).toBeUndefined()
  })

  it('names no scheme for a row that is on while another row answers the same scheme', () => {
    const first = row('fixproto', { id: 'https://one.example#fixture', order: 0 })
    const second = row('fixproto', { id: 'https://two.example#fixture', order: 1 })
    expect(schemeOfRow([first, second], first.id, 'fixproto')).toBe('fixproto')
    expect(schemeOfRow([first, second], second.id, 'fixproto')).toBeUndefined()
    expect(schemeOfRow([second, { ...first, state: 'off' }], second.id, 'fixproto'), 'the next row answers when the first is off').toBe('fixproto')
  })

  it('refuses ids and keys that are not text of a bounded size', () => {
    for (const id of [undefined, null, 5, {}, '', 'x'.repeat(1025)]) expect(schemeOfRow([row('fixproto')], id, 'fixproto')).toBeUndefined()
    for (const key of [undefined, null, 5, {}, '', 'x'.repeat(129)]) expect(schemeOfRow([row('fixproto')], REF.id, key)).toBeUndefined()
  })
})

describe('the scheme-app domain', () => {
  it('belongs to the Settings page alone, and answers nothing to a command it does not know', async () => {
    const made = domain()
    expect(schemeAppDomain({ host: made.host, isPrivate: false, entries: () => [], served: () => true, holder: async () => undefined, wait: async () => {} }).pages).toEqual(['settings'])
    for (const command of [undefined, null, 'make', 5, {}, { type: 'defaultBrowser' }, { type: 'makeDefault', ...REF }, { type: 'setDefault', scheme: 'fixproto' }]) expect(await made.run(command), JSON.stringify(command)).toBeUndefined()
  })

  it('reads what the system says, and who holds the scheme when Orivon does not', async () => {
    const made = domain()
    expect(await made.run({ type: 'read', ...REF })).toEqual({ state: 'can-set', holder: 'Telegram Desktop' })
    expect(made.host.recording.setDefault).toEqual([])
  })

  it('registers nothing on a read, and only for the scheme of the row named on a press', async () => {
    const made = domain()
    await made.run({ type: 'read', ...REF })
    await made.run({ type: 'read', ...REF })
    expect(made.host.recording.setDefault).toEqual([])
    expect(await made.run({ type: 'make', ...REF })).toEqual({ state: 'default', ok: true })
    expect(made.host.recording.setDefault).toEqual(['fixproto'])
  })

  it('takes no scheme from the request, whatever a page puts in it', async () => {
    const made = domain()
    await made.run({ type: 'make', ...REF, scheme: 'https', protocol: 'http', schemes: ['http'] })
    expect(made.host.recording.setDefault).toEqual(['fixproto'])
  })

  it('refuses a scheme no active row serves, and a row that is not the one in use', async () => {
    const unserved = domain({ served: () => false })
    expect(await unserved.run({ type: 'make', ...REF })).toEqual({ state: 'unavailable', reason: 'not-served', ok: false })
    const idle = domain()
    expect(await idle.run({ type: 'make', id: REF.id, key: 'fixdocs' })).toEqual({ state: 'unavailable', reason: 'not-served', ok: false })
    expect(await idle.run({ type: 'read', id: REF.id, key: 'fixdocs' })).toEqual({ state: 'unavailable', reason: 'not-served' })
    for (const made of [unserved, idle]) expect(made.host.recording.setDefault).toEqual([])
  })

  it('never offers a scheme the browser keeps, even when a row says it serves one', async () => {
    for (const scheme of ['http', 'https', 'orivon']) {
      const made = domain({ entries: () => [row(scheme, { declaration: protocol([scheme]) })] })
      expect(await made.run({ type: 'make', id: REF.id, key: scheme }), scheme).toEqual({ state: 'unavailable', reason: 'not-offered', ok: false })
      expect(made.host.recording.setDefault).toEqual([])
    }
  })

  it('does nothing in a private session', async () => {
    const made = domain({ isPrivate: true })
    expect(await made.run({ type: 'read', ...REF })).toEqual({ state: 'unavailable', reason: 'private' })
    expect(await made.run({ type: 'make', ...REF })).toEqual({ state: 'unavailable', reason: 'private', ok: false })
    expect(made.host.recording.isDefault).toEqual([])
    expect(made.host.recording.setDefault).toEqual([])
  })

  it('says the system did not take it, with who still holds the scheme', async () => {
    const made = domain({}, 'declined')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await made.run({ type: 'make', ...REF })).toEqual({ state: 'can-set', ok: false, holder: 'Telegram Desktop' })
    expect(made.host.recording.setDefault).toEqual(['fixproto'])
  })

  it('names no scheme in its log line, and keeps the holder\'s words to a bounded length', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const made = domain({ holder: async () => 'x'.repeat(500) })
    const read = await made.run({ type: 'read', ...REF }) as { holder: string }
    expect(read.holder.length).toBeLessThanOrEqual(100)
    await made.run({ type: 'make', ...REF })
    expect(log.mock.calls.flat().join(' ')).not.toContain('fixproto')
  })

  it('answers a holder that cannot be read as no holder', async () => {
    const made = domain({ holder: async () => { throw new Error('no tool') } })
    expect(await made.run({ type: 'read', ...REF })).toEqual({ state: 'can-set' })
  })
})
