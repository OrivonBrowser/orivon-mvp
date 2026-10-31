import { describe, expect, it, vi } from 'vitest'
import type { CallerWatch } from '../../consent/ask-caller.js'
import type { SheetEntry } from '../../consent/missing-provider-sheet.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import { MAX_OPTIONS, normaliseSpec } from '../../shell/question/question-spec.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createFindSourceSheet, findSourceQuestion } from '../find-source-sheet.js'
import type { FindSourceDeps } from '../find-source-sheet.js'

const caller: DialogCaller = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 'tab' }) }
const pressed = (response: number, option?: string): QuestionResult => ({ response, checkboxChecked: false, clicked: true, ...(option === undefined ? {} : { option }) })
const closed: QuestionResult = { response: 0, checkboxChecked: false }

function entry (index: number, name = `Source ${String(index)}`): SheetEntry & { chosen: ReturnType<typeof vi.fn> } {
  const chosen = vi.fn()
  return { option: { id: `catalogue-${String(index)}`, message: `Add ${name} to the browser`, detail: 'from Orivon Featured' }, choose: chosen, chosen }
}

function build (entries: readonly SheetEntry[], answers: QuestionResult[] = [pressed(1, 'not-now')], extra: Partial<FindSourceDeps> = {}) {
  const ask = vi.fn<FindSourceDeps['ask']>(async () => answers.shift() ?? closed)
  const asked: string[] = []
  const report = vi.fn<NonNullable<FindSourceDeps['report']>>()
  const sheet = createFindSourceSheet({
    entries: async (recordType) => { asked.push(recordType); return entries },
    ask,
    isPrivate: false,
    report,
    ...extra
  })
  return { sheet, ask, asked, report }
}
const specOf = (ask: { mock: { calls: unknown[][] } }, call = 0): QuestionSpec => ask.mock.calls[call]?.[1] as QuestionSpec

describe('findSourceQuestion', () => {
  it('is a pick-one list of the sources with Not now last and selected', () => {
    const spec = findSourceQuestion('arw', [entry(0, 'Arweave gateway'), entry(1)], false)
    expect(spec).toMatchObject({ kind: 'consent', title: 'Find a source for Arweave records', buttons: ['Cancel', 'Continue'], cancelId: 0, guarded: [1] })
    expect(spec.options).toEqual([
      { id: 'catalogue-0', message: 'Add Arweave gateway to the browser', detail: 'from Orivon Featured' },
      { id: 'catalogue-1', message: 'Add Source 1 to the browser', detail: 'from Orivon Featured' },
      { id: 'not-now', message: 'Not now', selected: true }
    ])
    expect(spec).not.toHaveProperty('origin')
  })

  it('survives the panel\'s cleaning with Not now the one selected, and names the type as a person reads it', () => {
    const cleaned = normaliseSpec(findSourceQuestion('magnet', [entry(0)], false))
    expect(cleaned.title).toBe('Find a source for Torrent records')
    expect(cleaned.options?.map((option) => [option.id, option.selected === true])).toEqual([['catalogue-0', false], ['not-now', true]])
  })

  it('keeps room for Not now when the catalogues offer more than a list holds', () => {
    const many = Array.from({ length: MAX_OPTIONS + 2 }, (_, index) => entry(index))
    const spec = findSourceQuestion('arw', many, false)
    expect(spec.options).toHaveLength(MAX_OPTIONS)
    expect(spec.options?.at(-1)?.id).toBe('not-now')
  })

  it('says so when no catalogue lists a source, instead of showing a list of one answer', () => {
    const spec = findSourceQuestion('arw', [], false)
    expect(spec).toMatchObject({ kind: 'notice', title: 'Find a source for Arweave records', message: 'None of your catalogues lists a source for Arweave records yet.', buttons: ['OK'] })
    expect(spec).not.toHaveProperty('options')
  })

  it('says integrations cannot be added in a private window, whatever the catalogues list', () => {
    const spec = findSourceQuestion('arw', [entry(0)], true)
    expect(spec).toMatchObject({ kind: 'notice', message: 'Integrations cannot be added in a private window.', buttons: ['OK'] })
    expect(spec).not.toHaveProperty('options')
  })
})

describe('the sheet that finds a source', () => {
  it('asks the catalogues for the type, asks in the tab that asked, and adds what the person picked', async () => {
    const first = entry(0)
    const second = entry(1)
    const { sheet, ask, asked } = build([first, second], [pressed(1, 'catalogue-1')])
    await sheet.open('arw', caller)
    expect(asked).toEqual(['arw'])
    expect(ask.mock.calls[0]?.[0]).toBe(caller)
    expect(specOf(ask).title).toBe('Find a source for Arweave records')
    expect(second.chosen).toHaveBeenCalledWith({ caller })
    expect(first.chosen).not.toHaveBeenCalled()
  })

  it('adds nothing on Not now, on Cancel, or when the sheet is closed', async () => {
    const one = entry(0)
    for (const answer of [pressed(1, 'not-now'), pressed(0, 'catalogue-0'), closed]) {
      const { sheet } = build([one], [answer])
      await sheet.open('arw', caller)
    }
    expect(one.chosen).not.toHaveBeenCalled()
  })

  it('shows a notice that needs no choice when nothing is listed, and adds nothing', async () => {
    const { sheet, ask } = build([], [pressed(0)])
    await sheet.open('magnet', caller)
    expect(specOf(ask)).toMatchObject({ kind: 'notice', message: 'None of your catalogues lists a source for Torrent records yet.' })
  })

  it('shows the private window notice there', async () => {
    const { sheet, ask } = build([entry(0)], [pressed(0)], { isPrivate: true })
    await sheet.open('arw', caller)
    expect(specOf(ask)).toMatchObject({ kind: 'notice', message: 'Integrations cannot be added in a private window.' })
  })

  it('is a notice that nothing is listed when the catalogues cannot be read, and says why in the log', async () => {
    const { sheet, ask, report } = build([], [pressed(0)], { entries: async () => { throw new Error('unreadable') } })
    await sheet.open('arw', caller)
    expect(specOf(ask).kind).toBe('notice')
    expect(report).toHaveBeenCalledWith('the catalogues could not be read for a source', expect.any(Error))
  })

  it('reports a failure of the question or of the install, and is open again afterwards', async () => {
    const failing = entry(0)
    failing.chosen.mockRejectedValueOnce(new Error('install failed'))
    const { sheet, ask, report } = build([failing], [pressed(1, 'catalogue-0'), pressed(1, 'not-now')])
    await sheet.open('arw', caller)
    expect(report).toHaveBeenCalledWith('the sheet that finds a source failed', expect.any(Error))
    await sheet.open('arw', caller)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('does not open a second sheet for a type whose sheet is still on screen, and opens one for another type', async () => {
    const releases: Array<(result: QuestionResult) => void> = []
    const ask = vi.fn<FindSourceDeps['ask']>(() => new Promise<QuestionResult>((resolve) => { releases.push(resolve) }))
    const { sheet } = build([entry(0)], [], { ask })
    const shown = sheet.open('arw', caller)
    await vi.waitFor(() => { expect(ask).toHaveBeenCalledOnce() })
    await sheet.open('arw', caller)
    expect(ask).toHaveBeenCalledOnce()
    const other = sheet.open('magnet', caller)
    await vi.waitFor(() => { expect(ask).toHaveBeenCalledTimes(2) })
    for (const release of releases) release(closed)
    await Promise.all([shown, other])
    const again = sheet.open('arw', caller)
    await vi.waitFor(() => { expect(ask).toHaveBeenCalledTimes(3) })
    releases.at(-1)?.(closed)
    await again
  })

  it('shows nothing when the asking page has gone before the catalogues answered, and stops watching it', async () => {
    const controller = new AbortController()
    const dispose = vi.fn()
    const watch = vi.fn((): CallerWatch => ({ signal: controller.signal, dispose }))
    const { sheet, ask } = build([entry(0)], [pressed(1, 'catalogue-0')], {
      watch,
      entries: async () => { controller.abort(); return [entry(0)] }
    })
    await sheet.open('arw', caller)
    expect(ask).not.toHaveBeenCalled()
    expect(watch).toHaveBeenCalledWith(caller)
    expect(dispose).toHaveBeenCalledOnce()
  })
})
