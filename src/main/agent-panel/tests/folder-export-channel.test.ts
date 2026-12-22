import { describe, expect, it } from 'vitest'
import type { ExportOutcome, ExportResult } from '../../../packages/agent/integration/export-result.js'
import { AGENT_PANEL_CHANNEL } from '../../channels.js'
import type { PanelContents } from '../../integration-host/panel-channel.js'
import type { FolderFs } from '../folder-export.js'
import { answerFolderExport, createExportTally, exportFiles } from '../folder-export-channel.js'
import type { FolderExportDeps } from '../folder-export-channel.js'

const FILES = [{ path: 'a.txt', text: 'a' }, { path: 'css/b.css', text: 'b' }]

function setup (over: Partial<FolderExportDeps> = {}): { deps: FolderExportDeps, picked: number, tallied: ExportOutcome[], written: string[] } {
  const record = { picked: 0, tallied: [] as ExportOutcome[], written: [] as string[] }
  const fs: FolderFs = {
    kindOf: async (path) => path === '/pick' ? 'directory' : null,
    realpath: async (path) => path,
    makeDirectory: async () => undefined,
    writeNew: async (path) => { record.written.push(path) },
    removeFile: async () => undefined,
    removeDirectory: async () => undefined
  }
  const deps: FolderExportDeps = {
    pick: async () => { record.picked += 1; return '/pick' },
    blocked: () => null,
    fs,
    tally: (outcome) => { record.tallied.push(outcome) },
    ...over
  }
  return { deps, get picked () { return record.picked }, tallied: record.tallied, written: record.written }
}

describe('one save as a folder', () => {
  it('asks the person for a folder, writes the files there and tallies a save', async () => {
    const run = setup()
    expect(await exportFiles({ files: FILES, pressed: true }, run.deps)).toEqual({ outcome: 'saved', files: 2 })
    expect(run.picked).toBe(1)
    expect(run.written.length).toBe(2)
    expect(run.tallied).toEqual(['saved'])
  })

  it('refuses without opening the picker when the press was not fresh', async () => {
    const run = setup()
    expect(await exportFiles({ files: FILES, pressed: false }, run.deps)).toEqual({ outcome: 'refused', words: 'Nothing is saved until you press Save as a folder.' })
    expect(run.picked).toBe(0)
    expect(run.written).toEqual([])
    expect(run.tallied).toEqual(['refused'])
  })

  it('refuses without opening the picker when the files cannot be saved', async () => {
    const run = setup()
    for (const files of [[], 'x', [{ path: '../a', text: 'x' }]]) expect(await exportFiles({ files, pressed: true }, run.deps)).toMatchObject({ outcome: 'refused' })
    expect(run.picked).toBe(0)
    expect(run.tallied).toEqual(['refused', 'refused', 'refused'])
  })

  it('is cancelled, and writes nothing, when the person picks no folder', async () => {
    const run = setup({ pick: async () => undefined })
    expect(await exportFiles({ files: FILES, pressed: true }, run.deps)).toEqual({ outcome: 'cancelled' })
    expect(run.written).toEqual([])
    expect(run.tallied).toEqual(['cancelled'])
  })

  it('fails, and writes nothing, when the picker cannot be opened', async () => {
    const run = setup({ pick: async () => { throw new Error('no display') } })
    expect(await exportFiles({ files: FILES, pressed: true }, run.deps)).toEqual({ outcome: 'failed', words: 'The folder picker could not be opened.' })
    expect(run.tallied).toEqual(['failed'])
  })

  it('refuses a folder the browser keeps its own data in, or that holds a system, with the reason', async () => {
    const run = setup({ blocked: (folder) => folder === '/pick' ? 'this folder holds Orivon\'s own data' : null })
    expect(await exportFiles({ files: FILES, pressed: true }, run.deps)).toEqual({ outcome: 'refused', words: 'That folder cannot be used: this folder holds Orivon\'s own data. Pick another.' })
    expect(run.written).toEqual([])
    expect(run.tallied).toEqual(['refused'])
  })

  it('carries the words of a refused or failed write to the person, and tallies it by how it ended', async () => {
    const refusing = setup({ fs: { ...setup().deps.fs, kindOf: async () => 'file' } })
    expect(await exportFiles({ files: FILES, pressed: true }, refusing.deps)).toEqual({ outcome: 'refused', words: 'That is not a folder.' })
    const failing = setup({ fs: { ...setup().deps.fs, kindOf: async (path) => { if (path === '/pick') return 'directory'; throw new Error('io') } } })
    expect(await exportFiles({ files: FILES, pressed: true }, failing.deps)).toMatchObject({ outcome: 'failed' })
    expect(refusing.tallied).toEqual(['refused'])
    expect(failing.tallied).toEqual(['failed'])
  })
})

interface Frame { url: string }

function panel (frame: Frame | null = { url: 'https://panel.test/panel.html' }): { contents: PanelContents, call: (sender: unknown, message: unknown) => Promise<unknown>, frame: Frame | null } {
  let listener: ((event: { senderFrame: unknown }, message: unknown) => unknown) | undefined
  const held = { frame }
  const contents: PanelContents = {
    ipc: { handle: (channel, handler) => { expect(channel).toBe(AGENT_PANEL_CHANNEL); listener = handler } },
    mainFrame: () => held.frame
  }
  return { contents, call: async (sender, message) => await listener?.({ senderFrame: sender }, message), get frame () { return held.frame } }
}

describe('what the panel may ask of the browser', () => {
  const URL = 'https://panel.test/panel.html'

  it('is answered when it comes from the main frame at the address the panel was opened at', async () => {
    const seen: unknown[] = []
    const run = panel()
    answerFolderExport(run.contents, URL, async (request) => { seen.push(request); return { outcome: 'saved', files: 2 } })
    expect(await run.call(run.frame, { type: 'save-folder', files: FILES, pressed: true })).toEqual({ outcome: 'saved', files: 2 })
    expect(seen).toEqual([{ files: FILES, pressed: true }])
  })

  it('reads a press that is not a plain yes as no press', async () => {
    const seen: unknown[] = []
    const run = panel()
    answerFolderExport(run.contents, URL, async (request) => { seen.push(request); return { outcome: 'cancelled' } })
    for (const pressed of [undefined, 'true', 1, null, {}]) await run.call(run.frame, { type: 'save-folder', files: [], pressed })
    expect(seen.every((request) => (request as { pressed: boolean }).pressed === false)).toBe(true)
  })

  it('is not answered when it comes from another frame, another address, or a panel that is gone', async () => {
    const seen: unknown[] = []
    const run = panel()
    answerFolderExport(run.contents, URL, async (request) => { seen.push(request); return { outcome: 'cancelled' } })
    expect(await run.call({ url: URL }, { type: 'save-folder', files: FILES, pressed: true })).toBeUndefined()
    const moved = panel({ url: 'https://elsewhere.test/' })
    answerFolderExport(moved.contents, URL, async (request) => { seen.push(request); return { outcome: 'cancelled' } })
    expect(await moved.call(moved.frame, { type: 'save-folder', files: FILES, pressed: true })).toBeUndefined()
    const gone = panel(null)
    answerFolderExport(gone.contents, URL, async (request) => { seen.push(request); return { outcome: 'cancelled' } })
    expect(await gone.call(null, { type: 'save-folder', files: FILES, pressed: true })).toBeUndefined()
    expect(seen).toEqual([])
  })

  it('is not answered for anything but a request to save', async () => {
    const seen: unknown[] = []
    const run = panel()
    answerFolderExport(run.contents, URL, async (request) => { seen.push(request); return { outcome: 'cancelled' } })
    for (const message of [undefined, null, 'save-folder', 7, {}, { type: 'save' }, { type: 'open-folder', path: '/etc' }]) expect(await run.call(run.frame, message), JSON.stringify(message)).toBeUndefined()
    expect(seen).toEqual([])
  })

  it('refuses a second save while one is open, and takes the next once it has ended', async () => {
    let release: ((result: ExportResult) => void) | undefined
    const run = panel()
    let calls = 0
    answerFolderExport(run.contents, URL, async () => { calls += 1; return await new Promise<ExportResult>((resolve) => { release = resolve }) })
    const first = run.call(run.frame, { type: 'save-folder', files: FILES, pressed: true })
    expect(await run.call(run.frame, { type: 'save-folder', files: FILES, pressed: true })).toEqual({ outcome: 'refused', words: 'A save is already open. Finish it first.' })
    release?.({ outcome: 'cancelled' })
    expect(await first).toEqual({ outcome: 'cancelled' })
    const next = run.call(run.frame, { type: 'save-folder', files: FILES, pressed: true })
    release?.({ outcome: 'saved', files: 2 })
    expect(await next).toEqual({ outcome: 'saved', files: 2 })
    expect(calls).toBe(2)
  })

  it('takes the next save after one that threw', async () => {
    const run = panel()
    let calls = 0
    answerFolderExport(run.contents, URL, async () => { calls += 1; if (calls === 1) throw new Error('boom'); return { outcome: 'cancelled' } })
    await expect(run.call(run.frame, { type: 'save-folder', files: FILES, pressed: true })).rejects.toThrow('boom')
    expect(await run.call(run.frame, { type: 'save-folder', files: FILES, pressed: true })).toEqual({ outcome: 'cancelled' })
  })
})

describe('the tally of saves', () => {
  it('counts each outcome apart, from nothing, and ignores a word that is no outcome', () => {
    const tally = createExportTally()
    expect(tally.counts()).toEqual({ saved: 0, cancelled: 0, refused: 0, failed: 0 })
    for (const outcome of ['saved', 'saved', 'cancelled', 'refused', 'failed', 'failed', 'failed'] as const) tally.add(outcome)
    tally.add('other' as ExportOutcome)
    expect(tally.counts()).toEqual({ saved: 2, cancelled: 1, refused: 1, failed: 3 })
    expect(Object.keys(tally.counts())).toEqual(['saved', 'cancelled', 'refused', 'failed'])
  })
})
