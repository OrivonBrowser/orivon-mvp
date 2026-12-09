import { describe, expect, it } from 'vitest'
import { YesBook } from '../../../announce/yes-book.js'
import type { PublishedSource, PublishVerdict } from '../../../publish-scan/gate.js'
import type { ScanSource } from '../../../publish-scan/types.js'
import type { QuestionResult, QuestionSpec } from '../../../shell/question/question-spec.js'
import type { ConfirmedCall, ConfirmedSource } from '../../../../standards/registry.js'
import type { ConfirmEachCallAsk } from '../../router-types.js'
import { createConfirmGate, type ConfirmGateDeps } from '../confirm-gate.js'
import { ALLOW, NOT_NOW } from '../confirm-sheet.js'

const SITE = 'https://alpha.eth'
const CLEAN: PublishVerdict = { ok: true, via: 'clean', warnings: [] }
const YES: QuestionResult = { response: ALLOW, checkboxChecked: false, clicked: true }

const UPLOAD: ConfirmedCall = {
  moduleCode: 'FIXTURE_UPLOAD_0_1',
  title: 'Fixture upload',
  group: 'publish',
  words: 'Upload files to the fixture network',
  learns: 'which files the site uploads',
  privacy: 'that this computer uploads these files',
  risk: 7,
  address: undefined,
  scan: false,
  source: { by: 'up-1', group: 'scan', list: 'listing', read: 'reading' }
}

const reads: ScanSource = {
  folder: async () => ({ ok: true, kind: 'folder', entries: [], more: false }),
  file: async () => ({ ok: false, failure: 'unavailable' })
}

function request (change: Omit<Partial<ConfirmEachCallAsk>, 'reads'> & { readonly reads?: ScanSource | undefined } = {}, confirmed: Omit<Partial<ConfirmedCall>, 'source'> & { readonly source?: ConfirmedSource | undefined } = {}): ConfirmEachCallAsk {
  const { reads: given, ...rest } = change
  const { source: named, ...others } = confirmed
  const source = 'source' in confirmed ? named : UPLOAD.source
  const read = 'reads' in change ? given : reads
  return { confirmed: { ...UPLOAD, ...others, ...(source === undefined ? { source: undefined } : { source }) } as ConfirmedCall, fn: 'upload', caller: SITE, sender: 7, signal: new AbortController().signal, ...(read === undefined ? {} : { reads: read }), ...rest }
}

function world (verdict: PublishVerdict | Error = CLEAN, reply: QuestionResult = YES, extra: Partial<ConfirmGateDeps> = {}) {
  const sheets: QuestionSpec[] = []
  const sources: Array<{ readonly caller: string, readonly published: PublishedSource, readonly origin: string | undefined, readonly sender: number | undefined }> = []
  let hosted = 0
  const gate = createConfirmGate({
    yes: new YesBook(),
    check: async () => { hosted++; return CLEAN },
    checkSource: async (caller, published, context) => {
      sources.push({ caller, published, origin: context.origin, sender: context.sender })
      if (verdict instanceof Error) throw verdict
      return verdict
    },
    ask: async (_sender, spec) => { sheets.push(spec); return reply },
    originOf: (principal) => principal.startsWith('https://') ? principal : undefined,
    ...extra
  })
  return { gate, sheets, sources, hostedChecks: () => hosted }
}

describe('a call whose content is read through the integration that will answer it', () => {
  it('is checked over the source the router gave, as the site, named by the standard, the group and what the call named, before anyone is asked', async () => {
    const { gate, sheets, sources, hostedChecks } = world()
    await expect(gate(request())).resolves.toBe('go')
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatchObject({ caller: SITE, origin: SITE, sender: 7 })
    expect(sources[0]?.published).toEqual({ name: 'FIXTURE_UPLOAD_0_1\nscan\nup-1', source: reads })
    expect(hostedChecks(), 'the browser\'s own reader was not used').toBe(0)
    expect(sheets).toHaveLength(1)
  })

  it('is checked as the site the chain serves when an integration makes the call inside it', async () => {
    const { gate, sources } = world()
    await gate(request({ caller: 'integration:https://tool.eth#tool', root: SITE }))
    expect(sources[0]?.caller).toBe(SITE)
  })

  it('is held back, the person is not asked and the call does not go on, when the check holds the content back', async () => {
    const { gate, sheets } = world({ ok: false, answer: 'exclude', findings: [], exclude: ['.env'] })
    await expect(gate(request())).resolves.toBe('declined')
    expect(sheets).toEqual([])
  })

  it('never lets content through that nobody read: a call that names a source and was given none to read through is unscanned, and so is a check that fails', async () => {
    for (const [name, asked, verdict] of [['no reader', request({ reads: undefined }), CLEAN], ['a check that throws', request(), new Error('the page left')]] as const) {
      const { gate, sheets } = world(verdict)
      await expect(gate(asked), name).resolves.toBe('unscanned')
      expect(sheets, name).toEqual([])
    }
  })

  it('says the refusal as the function says it, when its result says verdicts', async () => {
    const { gate } = world({ ok: false, answer: 'unscanned', reason: 'unavailable' })
    const refusal = { verdicts: ['ok', 'unscanned'], fields: ['verdict', 'reason'], reasons: ['unavailable'] }
    await expect(gate(request({}, { refusal }))).resolves.toEqual({ answer: { verdict: 'unscanned', reason: 'unavailable' } })
    const unreadable = world(CLEAN)
    await expect(unreadable.gate(request({ reads: undefined }, { refusal }))).resolves.toEqual({ answer: { verdict: 'unscanned', reason: 'unavailable' } })
  })

  it('asks every time for a call that names no address, and keeps a yes only for one that does', async () => {
    const { gate, sheets, sources } = world()
    await gate(request())
    await gate(request())
    expect(sheets, 'an upload names no address: asked every time').toHaveLength(2)
    expect(sources, 'and read every time').toHaveLength(2)
    const named = world()
    await named.gate(request({}, { address: 'bafy-one' }))
    await named.gate(request({}, { address: 'bafy-one' }))
    expect(named.sheets, 'a yes kept for the address is not asked again').toHaveLength(1)
    expect(named.sources).toHaveLength(1)
  })

  it('does not keep a refusal: a No leaves the next call free to be read and asked again', async () => {
    const { gate, sheets, sources } = world(CLEAN, { response: NOT_NOW, checkboxChecked: false, clicked: true })
    await expect(gate(request())).resolves.toBe('declined')
    await expect(gate(request())).resolves.toBe('declined')
    expect(sheets).toHaveLength(2)
    expect(sources).toHaveLength(2)
  })

  it('answers the sheet for an AI agent in Auto without keeping the answer, and still reads the content first', async () => {
    const { gate, sheets, sources } = world(CLEAN, YES, { answeredByMode: (party, question) => party === SITE && question === 'confirmed-call' })
    await expect(gate(request())).resolves.toBe('go')
    expect(sources).toHaveLength(1)
    expect(sheets).toEqual([])
  })
})

describe('a call whose content is read as the site keeps it', () => {
  it('goes through the browser\'s own reader as before, with no source asked for', async () => {
    const { gate, sources, hostedChecks } = world()
    await expect(gate(request({}, { source: undefined, scan: true, address: 'bafy-one' }))).resolves.toBe('go')
    expect(hostedChecks()).toBe(1)
    expect(sources).toEqual([])
  })
})
