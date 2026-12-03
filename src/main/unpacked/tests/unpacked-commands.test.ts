import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { DialogCaller } from '../../consent/request-grant.js'
import type { FolderCard, LastOutcome } from '../unpacked-install.js'
import { integrationsDomain } from '../../integrations/integrations-domain.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { PageList } from '../../integrations/page-rows.js'
import type { UnpackedHost, UnpackedRunner } from '../unpacked-commands.js'
import { NO_FOLDER_CHOSEN_WORDS, UNPACKED_NOT_HERE_WORDS, UNPACKED_OFF_WORDS } from '../unpacked-words.js'
import { profile } from '../../integrations/tests/support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const ORIGIN = 'https://names-0a1b2c3d.unpacked.invalid'
const FOLDER = '/home/dev/names'
const HASH = `sha256:${'ab'.repeat(32)}`
const QUESTION_CALLER = { tab: 'the tab that asked' } as unknown as DialogCaller

const card = (over: Partial<FolderCard> = {}): FolderCard => ({
  origin: ORIGIN,
  path: FOLDER,
  name: 'names',
  bundleHash: HASH,
  addedAt: 1,
  integrations: [{ declarationId: 'names', name: 'My names', providerId: 'integration:abc#names' }],
  state: { kind: 'loaded', count: 1 },
  ...over
})

const refused: LastOutcome = { kind: 'refused', words: 'Orivon cannot load this folder.', detail: 'getUTXOs expected limit', at: Date.UTC(2026, 10, 19, 12), bundleHash: HASH, problem: 'note-7' }

type Mocked<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? ReturnType<typeof vi.fn<(...args: A) => R>> : T[K] }

function fakeRunner (): Mocked<UnpackedRunner> {
  return {
    add: vi.fn(async () => ({ outcome: 'loaded' as const, origin: ORIGIN, ids: [`${ORIGIN}#names`], bundleHash: HASH })),
    reload: vi.fn(async () => ({ outcome: 'unchanged' as const, origin: ORIGIN, words: 'Nothing changed since the last load' })),
    remove: vi.fn(async () => ({ ok: true as const })),
    list: vi.fn(async () => [card()]),
    folders: vi.fn(() => [{ origin: ORIGIN, path: FOLDER }]),
    lastOutcome: vi.fn((): LastOutcome | undefined => ({ kind: 'loaded', words: 'Loaded 1 integration.', at: 1, bundleHash: HASH }))
  }
}

function rig (over: { on?: boolean, runner?: boolean, host?: boolean, showFile?: boolean } = {}) {
  let on = over.on ?? false
  const runner = fakeRunner()
  const host = {
    runner: vi.fn((): UnpackedRunner | undefined => over.runner === false ? undefined : runner),
    on: vi.fn(() => on),
    setOn: vi.fn((next: boolean) => { on = next; return true }),
    pickFolder: vi.fn(async (): Promise<string | undefined> => FOLDER),
    questionCaller: vi.fn(() => QUESTION_CALLER)
  } satisfies UnpackedHost
  const showFile = vi.fn()
  const openReport = vi.fn()
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  const domain = integrationsDomain({ service, modules: [], ...(over.host === false ? {} : { unpacked: host }), ...(over.showFile === false ? {} : { showFile }), openReport })
  return { runner, host, showFile, openReport, ask: async (command: object) => await domain.handle(command, caller) }
}

const COMMANDS = [
  { type: 'unpacked.add' },
  { type: 'unpacked.reload', origin: ORIGIN },
  { type: 'unpacked.remove', origin: ORIGIN },
  { type: 'unpacked.showFolder', origin: ORIGIN },
  { type: 'unpacked.log', origin: ORIGIN },
  { type: 'unpacked.report', origin: ORIGIN }
]

describe('the commands of the Unpacked view while the setting is off', () => {
  it('answer unavailable, touch no folder and open no picker, and the list says it is off with no folder', async () => {
    const { ask, runner, host, showFile, openReport } = rig()
    for (const command of COMMANDS) expect(await ask(command), command.type).toEqual({ kind: 'unavailable', words: 'Unpacked integrations are off' })
    expect(UNPACKED_OFF_WORDS).toBe('Unpacked integrations are off')
    expect(await ask({ type: 'unpacked.list' })).toEqual({ on: false, folders: [] })
    expect(host.pickFolder).not.toHaveBeenCalled()
    expect(host.runner).not.toHaveBeenCalled()
    for (const method of Object.values(runner)) expect(method).not.toHaveBeenCalled()
    expect(showFile).not.toHaveBeenCalled()
    expect(openReport).not.toHaveBeenCalled()
  })

  it('answer unavailable in a build that has no switch at all, whatever a request names', async () => {
    const { ask } = rig({ host: false })
    for (const command of COMMANDS) expect(await ask(command), command.type).toEqual({ kind: 'unavailable', words: UNPACKED_OFF_WORDS })
    expect(await ask({ type: 'unpacked.list' })).toEqual({ on: false, folders: [] })
    expect(await ask({ type: 'unpacked.setOn', on: true })).toEqual({ kind: 'unavailable', words: UNPACKED_OFF_WORDS })
  })

  it('let the switch itself be turned on, which is the one way in, and refuse a value that is no switch', async () => {
    const { ask, host } = rig()
    expect(await ask({ type: 'unpacked.setOn', on: 'yes' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'unpacked.setOn' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(host.setOn).not.toHaveBeenCalled()
    expect(await ask({ type: 'unpacked.setOn', on: true })).toEqual({ ok: true })
    expect(host.setOn).toHaveBeenCalledWith(true)
    expect(await ask({ type: 'unpacked.list' })).toMatchObject({ on: true })
    expect(await ask({ type: 'unpacked.setOn', on: false })).toEqual({ ok: true })
    expect(await ask({ type: 'unpacked.list' })).toEqual({ on: false, folders: [] })
  })

  it('answer failed when the setting did not take the value', async () => {
    const { ask, host } = rig()
    host.setOn.mockReturnValueOnce(false)
    expect(await ask({ type: 'unpacked.setOn', on: true })).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the commands of the Unpacked view while the setting is on', () => {
  it('list each folder with its host, name, declarations, state and the last try, read from the runner', async () => {
    const { ask, runner } = rig({ on: true })
    runner.lastOutcome.mockReturnValue(refused)
    expect(await ask({ type: 'unpacked.list' })).toEqual({
      on: true,
      folders: [{
        origin: ORIGIN,
        path: FOLDER,
        basename: 'names',
        host: 'names-0a1b2c3d.unpacked.invalid',
        bundleHash: HASH,
        declarations: [{ id: 'names', name: 'My names', providerId: 'integration:abc#names' }],
        state: { kind: 'loaded', count: 1 },
        lastOutcome: refused
      }]
    })
  })

  it('list a folder whose last try is not known without a last try, and a folder that is gone with its state', async () => {
    const { ask, runner } = rig({ on: true })
    runner.lastOutcome.mockReturnValue(undefined)
    runner.list.mockResolvedValue([card({ state: { kind: 'not-found' }, integrations: [] })])
    const answer = await ask({ type: 'unpacked.list' }) as { folders: Record<string, unknown>[] }
    expect(answer.folders[0]).toMatchObject({ state: { kind: 'not-found' }, declarations: [] })
    expect(answer.folders[0]).not.toHaveProperty('lastOutcome')
  })

  it('list a folder whose first add was refused with no hash and no declaration', async () => {
    const { ask, runner } = rig({ on: true })
    const { bundleHash: _hash, ...unhashed } = card()
    runner.list.mockResolvedValue([{ ...unhashed, integrations: [], state: { kind: 'refused', words: 'Orivon cannot load this folder: it is empty.' } }])
    runner.lastOutcome.mockReturnValue({ kind: 'refused', words: 'Orivon cannot load this folder: it is empty.', at: 1, problem: 'note-2' })
    const answer = await ask({ type: 'unpacked.list' }) as { folders: Record<string, unknown>[] }
    expect(answer.folders).toEqual([{
      origin: ORIGIN,
      path: FOLDER,
      basename: 'names',
      host: 'names-0a1b2c3d.unpacked.invalid',
      declarations: [],
      state: { kind: 'refused', words: 'Orivon cannot load this folder: it is empty.' },
      lastOutcome: expect.objectContaining({ problem: 'note-2' })
    }])
    expect(answer.folders[0]).not.toHaveProperty('bundleHash')
  })

  it('add the folder the picker chose, over the tab that asked, and answer what the install came to', async () => {
    const { ask, runner, host } = rig({ on: true })
    expect(await ask({ type: 'unpacked.add' })).toEqual({ kind: 'loaded', origin: ORIGIN, ids: [`${ORIGIN}#names`], bundleHash: HASH, words: 'Loaded 1 integration.' })
    expect(host.pickFolder).toHaveBeenCalledWith(caller)
    expect(runner.add).toHaveBeenCalledWith(FOLDER, QUESTION_CALLER)
  })

  it('answer cancelled, and add nothing, when the picker is closed', async () => {
    const { ask, runner, host } = rig({ on: true })
    host.pickFolder.mockResolvedValueOnce(undefined)
    expect(await ask({ type: 'unpacked.add' })).toEqual({ kind: 'cancelled', words: NO_FOLDER_CHOSEN_WORDS })
    expect(runner.add).not.toHaveBeenCalled()
  })

  it('answer a refusal with its words and the check\'s detail, and a question the person closed as cancelled', async () => {
    const { ask, runner } = rig({ on: true })
    runner.add.mockResolvedValueOnce({ outcome: 'refused', origin: ORIGIN, words: 'It failed its tests.', detail: 'getUTXOs expected limit' } as never)
    expect(await ask({ type: 'unpacked.add' })).toEqual({ kind: 'refused', origin: ORIGIN, words: 'It failed its tests.', detail: 'getUTXOs expected limit' })
    runner.add.mockResolvedValueOnce({ outcome: 'refused', origin: undefined, words: 'Orivon cannot load this folder: it is empty.' } as never)
    expect(await ask({ type: 'unpacked.add' })).toEqual({ kind: 'refused', words: 'Orivon cannot load this folder: it is empty.' })
    runner.add.mockResolvedValueOnce({ outcome: 'cancelled', origin: ORIGIN })
    runner.lastOutcome.mockReturnValueOnce({ kind: 'cancelled', words: 'Nothing was added.', at: 1 })
    expect(await ask({ type: 'unpacked.add' })).toEqual({ kind: 'cancelled', origin: ORIGIN, words: 'Nothing was added.' })
  })

  it('reload a folder it holds, asking in the tab that asked, and answer the words of an unchanged one', async () => {
    const { ask, runner } = rig({ on: true })
    expect(await ask({ type: 'unpacked.reload', origin: ORIGIN })).toEqual({ kind: 'unchanged', origin: ORIGIN, words: 'Nothing changed since the last load' })
    expect(runner.reload).toHaveBeenCalledWith(ORIGIN, QUESTION_CALLER)
  })

  it('remove a folder it holds, and answer the removal\'s reason when it cannot', async () => {
    const { ask, runner } = rig({ on: true })
    expect(await ask({ type: 'unpacked.remove', origin: ORIGIN })).toEqual({ ok: true })
    expect(runner.remove).toHaveBeenCalledWith(ORIGIN)
    runner.remove.mockResolvedValueOnce({ ok: false, reason: 'list-unreadable', words: 'installed.json cannot be used' })
    expect(await ask({ type: 'unpacked.remove', origin: ORIGIN })).toEqual({ ok: false, reason: 'list-unreadable', detail: 'installed.json cannot be used' })
  })

  it('answer wrong-state for an origin it holds no folder for, and invalid-request for a request that names none', async () => {
    const { ask, runner, showFile } = rig({ on: true })
    for (const type of ['reload', 'remove', 'showFolder', 'log', 'report']) {
      expect(await ask({ type: `unpacked.${type}`, origin: 'https://other-12345678.unpacked.invalid' }), type).toEqual({ ok: false, reason: 'wrong-state' })
      expect(await ask({ type: `unpacked.${type}`, origin: 'https://site.example' }), type).toEqual({ ok: false, reason: 'wrong-state' })
      for (const origin of [undefined, 7, '', 'x'.repeat(3000)]) expect(await ask({ type: `unpacked.${type}`, origin }), `${type} ${String(origin).slice(0, 5)}`).toEqual({ ok: false, reason: 'invalid-request' })
    }
    expect(runner.reload).not.toHaveBeenCalled()
    expect(runner.remove).not.toHaveBeenCalled()
    expect(showFile).not.toHaveBeenCalled()
  })

  it('show the folder in the file manager by the path it holds, never one a page names', async () => {
    const { ask, showFile } = rig({ on: true })
    expect(await ask({ type: 'unpacked.showFolder', origin: ORIGIN, path: '/etc' })).toEqual({ ok: true })
    expect(showFile).toHaveBeenCalledWith(FOLDER)
    expect(await rig({ on: true, showFile: false }).ask({ type: 'unpacked.showFolder', origin: ORIGIN })).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('open the report of the last refusal, or the plain form when nothing was noted', async () => {
    const { ask, runner, openReport } = rig({ on: true })
    runner.lastOutcome.mockReturnValue(refused)
    expect(await ask({ type: 'unpacked.report', origin: ORIGIN })).toEqual({ ok: true })
    expect(openReport).toHaveBeenLastCalledWith('/problem/note-7', caller)
    runner.lastOutcome.mockReturnValue(undefined)
    await ask({ type: 'unpacked.report', origin: ORIGIN })
    expect(openReport).toHaveBeenLastCalledWith('/', caller)
  })

  it('say Unpacked integrations are not available in this window when this window holds no folders', async () => {
    const { ask, host } = rig({ on: true, runner: false })
    for (const command of COMMANDS) expect(await ask(command), command.type).toEqual({ kind: 'unavailable', words: UNPACKED_NOT_HERE_WORDS })
    expect(await ask({ type: 'unpacked.list' })).toEqual({ on: true, folders: [] })
    expect(host.pickFolder).not.toHaveBeenCalled()
  })

  it('leave a request that is not one of its own to the commands after it', async () => {
    const { ask } = rig({ on: true })
    expect(await ask({ type: 'unpacked.nothing' })).toBeUndefined()
    expect(await ask({ type: 'unpackedlist' })).toBeUndefined()
  })
})

describe('the log "Copy log" copies', () => {
  it('holds the path, the origin, the bundle hash, the provider ids, the last try and the report link, and the health of each declaration\'s row', async () => {
    const { ask, runner } = rig({ on: true })
    runner.lastOutcome.mockReturnValue(refused)
    const answer = await ask({ type: 'unpacked.log', origin: ORIGIN }) as { ok: boolean, copy: string }
    expect(answer.ok).toBe(true)
    expect(answer.copy).toBe([
      'Unpacked integration',
      `Folder: ${FOLDER}`,
      `Origin: ${ORIGIN}`,
      `Bundle: ${HASH}`,
      'Integration: names',
      '  Provider id: integration:abc#names',
      '  Health: no row',
      `Last try: refused at ${new Date(refused.at).toISOString()}`,
      '  Orivon cannot load this folder.',
      '  getUTXOs expected limit',
      'Report: /problem/note-7',
      ''
    ].join('\n'))
  })

  it('leaves out the last try and the report link when there is none, and names a declaration with no provider id', async () => {
    const { ask, runner } = rig({ on: true })
    runner.lastOutcome.mockReturnValue(undefined)
    runner.list.mockResolvedValue([card({ integrations: [{ declarationId: 'names', name: 'My names', providerId: undefined }] })])
    const { copy } = await ask({ type: 'unpacked.log', origin: ORIGIN }) as { copy: string }
    expect(copy).toContain('  Provider id: none')
    expect(copy).not.toContain('Last try')
    expect(copy).not.toContain('Report')
  })

  it('has no Bundle line for a folder that could not be hashed', async () => {
    const { ask, runner } = rig({ on: true })
    const { bundleHash: _hash, ...unhashed } = card()
    runner.list.mockResolvedValue([{ ...unhashed, integrations: [] }])
    runner.lastOutcome.mockReturnValue(undefined)
    const { copy } = await ask({ type: 'unpacked.log', origin: ORIGIN }) as { copy: string }
    expect(copy).toBe(['Unpacked integration', `Folder: ${FOLDER}`, `Origin: ${ORIGIN}`, ''].join('\n'))
  })

  it('answers wrong-state for a folder that went from the list while the log was read', async () => {
    const { ask, runner } = rig({ on: true })
    runner.list.mockResolvedValue([])
    expect(await ask({ type: 'unpacked.log', origin: ORIGIN })).toEqual({ ok: false, reason: 'wrong-state' })
  })
})

describe('the snapshot of the list', () => {
  it('carries the switch and the count of folders, and none of either while the switch is off', async () => {
    expect(((await rig({ on: true }).ask({ type: 'list' })) as PageList).unpacked).toEqual({ on: true, count: 1 })
    const off = rig()
    expect(((await off.ask({ type: 'list' })) as PageList).unpacked).toEqual({ on: false, count: 0 })
    expect(off.runner.folders).not.toHaveBeenCalled()
  })

  it('carries nothing in a build with no switch', async () => {
    expect(await rig({ host: false }).ask({ type: 'list' })).not.toHaveProperty('unpacked')
  })

  it('counts nothing in a window that holds no folders', async () => {
    expect(((await rig({ on: true, runner: false }).ask({ type: 'list' })) as PageList).unpacked).toEqual({ on: true, count: 0 })
  })
})
