import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_OPTIONS, normaliseSpec } from '../question/question-spec.js'
import type { QuestionResult, QuestionSpec } from '../question/question-spec.js'

// The question a link of a scheme some app declares asks. `askQuestion` is replaced so nothing is shown and the spec can be
// read back; `answer` is what the "person" did.
const askQuestion = vi.hoisted(() => vi.fn(async (_target: unknown, _spec: QuestionSpec, _options?: unknown): Promise<QuestionResult> => ({ response: 0, checkboxChecked: false })))
vi.mock('../question/ask-question.js', () => ({ askQuestion }))

const { chooseLinkApp, linkPickerQuestion, MAX_APPS_OFFERED } = await import('../external-link-prompt.js')

const TAB = { contents: {} }
const QUESTION = { scheme: 'bitcoin', url: 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001', origin: 'https://shop.example' }
const app = (name: string): { origin: string, name: string } => ({ origin: `https://${name.toLowerCase()}.example`, name })
const APPS = [app('Alpha'), app('Beta'), app('Gamma')]

function lastSpec (): QuestionSpec {
  const spec = askQuestion.mock.calls.at(-1)?.[1]
  if (spec === undefined) throw new Error('no question was asked')
  return spec
}
const answer = (result: Partial<QuestionResult>): void => { askQuestion.mockResolvedValueOnce({ response: 1, checkboxChecked: false, ...result }) }

beforeEach(() => { askQuestion.mockReset(); askQuestion.mockResolvedValue({ response: 0, checkboxChecked: false }) })

describe('chooseLinkApp with one or two apps', () => {
  it('draws one button for each app, the system\'s app and Cancel', async () => {
    answer({ response: 1 })
    expect(await chooseLinkApp(TAB, QUESTION, APPS.slice(0, MAX_APPS_OFFERED))).toEqual({ kind: 'app', origin: 'https://beta.example', remember: false })
    const spec = lastSpec()
    expect(spec.buttons).toEqual(['Open in https://alpha.example', 'Open in https://beta.example', 'Open with your system\'s app', 'Cancel'])
    expect(spec.options).toBeUndefined()
  })

  it('answers the system\'s app and a cancel', async () => {
    answer({ response: 1 })
    expect(await chooseLinkApp(TAB, QUESTION, [APPS[0] as never])).toEqual({ kind: 'system' })
    answer({ response: 2 })
    expect(await chooseLinkApp(TAB, QUESTION, [APPS[0] as never])).toEqual({ kind: 'cancel' })
  })
})

describe('chooseLinkApp with more than two apps', () => {
  it('says when a page embedded in the tab asks, and nothing more for the tab\'s own page', async () => {
    await chooseLinkApp(TAB, { ...QUESTION, origin: 'https://ads.example', frame: 'embedded' }, APPS)
    expect(lastSpec().detail).toBe('An embedded page on https://ads.example wants to open this link.')
    await chooseLinkApp(TAB, { ...QUESTION, frame: 'either' }, APPS)
    expect(lastSpec().detail).toBe('https://shop.example, or a page embedded in it, wants to open this link.')
    await chooseLinkApp(TAB, QUESTION, APPS)
    expect(lastSpec().detail).toBeUndefined()
  })

  it('draws a list to pick from: each app by its name with its address beneath, then the system\'s app, selected', async () => {
    await chooseLinkApp(TAB, QUESTION, APPS)
    const spec = normaliseSpec(lastSpec())
    expect(spec.title).toBe('Open bitcoin: link with')
    expect(spec.options?.map((option) => [option.message, option.detail, option.selected === true])).toEqual([
      ['Alpha', 'https://alpha.example', false],
      ['Beta', 'https://beta.example', false],
      ['Gamma', 'https://gamma.example', false],
      ['Your system\'s app', 'Asked about every time.', true]
    ])
    expect(spec.buttons).toEqual(['Cancel', 'Open'])
    expect(spec.checkboxLabel).toBe('Always use the one I pick for bitcoin: links')
    expect(spec.message).toBe(QUESTION.url)
    expect(spec.guarded).toEqual([1])
  })

  it('answers the app picked, and whether Always was ticked', async () => {
    answer({ option: 'app-1', checkboxChecked: true })
    expect(await chooseLinkApp(TAB, QUESTION, APPS)).toEqual({ kind: 'app', origin: 'https://beta.example', remember: true })
  })

  it('answers the system\'s app when it is the one picked, ticked or not', async () => {
    answer({ option: 'system', checkboxChecked: true })
    expect(await chooseLinkApp(TAB, QUESTION, APPS)).toEqual({ kind: 'system' })
  })

  it('cancels on Cancel, Escape and an answer that names nothing the list held', async () => {
    answer({ response: 0, option: 'app-0' })
    expect(await chooseLinkApp(TAB, QUESTION, APPS)).toEqual({ kind: 'cancel' })
    answer({ response: 1 })
    expect(await chooseLinkApp(TAB, QUESTION, APPS)).toEqual({ kind: 'cancel' })
    answer({ option: 'app-9' })
    expect(await chooseLinkApp(TAB, QUESTION, APPS)).toEqual({ kind: 'cancel' })
  })

  it('ends with a new page in the tab, as the question is about the page that asked', async () => {
    await chooseLinkApp(TAB, QUESTION, APPS)
    expect(askQuestion.mock.calls.at(-1)?.[2]).toEqual({ endOnNavigation: true })
  })
})

describe('linkPickerQuestion', () => {
  it('names the page asking in the header and shows the whole link', () => {
    const spec = linkPickerQuestion(QUESTION, APPS)
    expect(spec.origin).toBe('https://shop.example')
    expect(spec.message).toBe(QUESTION.url)
  })

  it('shows a link that carries a line break or a bidi override with those characters escaped', () => {
    const spec = linkPickerQuestion({ ...QUESTION, url: 'bitcoin:abc‮def\nmore' }, APPS)
    expect(spec.message).not.toMatch(/[‮\n]/u)
  })

  it('leaves room for the system\'s app when more apps than the list holds are offered', () => {
    const many = Array.from({ length: MAX_OPTIONS + 3 }, (_unused, index) => app(`App${String(index)}`))
    const options = normaliseSpec(linkPickerQuestion(QUESTION, many)).options ?? []
    expect(options).toHaveLength(MAX_OPTIONS)
    expect(options.at(-1)?.message).toBe('Your system\'s app')
    expect(options.filter((option) => option.selected === true)).toHaveLength(1)
  })
})
