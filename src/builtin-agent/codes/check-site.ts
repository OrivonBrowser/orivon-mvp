// The tool that looks at a site of the workspace running, so the agent finds what a build cannot tell it: a page that throws, a file that is not there, a layout
// that is wrong. The page turns the folder into a CAR itself, as `keep_site` does, and hands it to the browser with one call of the code (previewInspectFolder),
// which runs it in a view nobody sees, with no network, and keeps nothing. The call is one of the code's read groups, so it asks the person nothing. What comes
// back is told to the model as a short report and a picture; the model never writes or reads a byte of the folder.
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { CodeHandle } from '../../contracts/index.js'
import type { FunctionSpec, StandardModule } from '../../standards/module-format.js'
import type { TypeSpec } from '../../standards/type-spec.js'
import { MAX_WORKSPACE_FILES } from '../workspace/bounds.js'
import { refusalOf } from './results.js'
import type { CallCard, CallOutcome } from './results.js'
import { answered, carOfWorkspaceFolder, failed, plural, sizeWords } from './site-folder.js'
import type { Ended, FolderLimits, FolderSource, FolderWords } from './site-folder.js'

export const CHECK_SITE_TOOL = 'check_site'
export const CHECK_FUNCTION = 'previewInspectFolder'
/** The functions of the code that the tool replaces: with the tool made, the model has one way to look at a site, so neither is offered as a tool of its own. */
export const CHECKED_FUNCTIONS: readonly string[] = ['previewInspect', CHECK_FUNCTION]

/** What the browser takes of a folder besides its bytes: the blocks of its CAR, which the code's definition states in words and not as a bound, and the levels of folders. */
const INSPECTED_BLOCKS = 4096
const INSPECTED_LEVELS = 64

const CHECK_WORDS: FolderWords = { to: 'check', done: 'checked', unit: 'check', article: 'a check', hint: ' Make the built folder smaller.' }

/** The most lines of each kind the report lists, the characters kept of each line, and the characters of the page's own words it quotes. */
const LISTED = { errors: 10, console: 15, loads: 15 } as const
const MAX_LINE_CHARS = 240
const MAX_EXCERPT_CHARS = 2000
const MAX_PICTURE_BYTES = 262_144
const KIB = 1024

export interface CheckSiteDeps {
  readonly files: FolderSource
  /** A call of a function of `code` ended this way. */
  readonly counted: (code: string, outcome: CallOutcome) => void
  /** Smaller bounds than the code's, for a test. */
  readonly limits?: Partial<FolderLimits>
}

/** The bounds of one option as the code's own definition states them. */
interface OptionBounds {
  readonly min: number
  readonly max: number
}

interface CheckBounds {
  readonly carBytes: number
  readonly width: OptionBounds
  readonly height: OptionBounds
  readonly pathChars: number
}

const argOf = (spec: FunctionSpec | undefined, name: string): TypeSpec | undefined => spec?.args.find((arg) => arg.name === name)?.type

function integerBounds (type: TypeSpec | undefined): OptionBounds | null {
  return type?.kind === 'integer' ? { min: type.min, max: type.max } : null
}

/** The bounds the code states for the call, read from its own definition so the page states no number of its own; null when the code does not define the call this way. */
function boundsOf (module: StandardModule): CheckBounds | null {
  const spec = Object.hasOwn(module.functions, CHECK_FUNCTION) ? module.functions[CHECK_FUNCTION] : undefined
  const car = argOf(spec, 'car')
  const options = argOf(spec, 'options')
  if (car?.kind !== 'bytes' || options?.kind !== 'object') return null
  const width = integerBounds(options.fields['width'])
  const height = integerBounds(options.fields['height'])
  const path = options.fields['path']
  return width === null || height === null || path?.kind !== 'string' ? null : { carBytes: car.maxBytes, width, height, pathChars: path.maxLength }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string => typeof value === 'string' ? value : ''
const count = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0

/** One line of the report from what the page said: a single line, cut. */
const lineOf = (value: unknown): string => {
  const one = text(value).replace(/\s+/g, ' ').trim()
  return one.length > MAX_LINE_CHARS ? `${one.slice(0, MAX_LINE_CHARS)}...` : one
}

const placeOf = (source: unknown, line: unknown): string => {
  const where = lineOf(source)
  const at = count(line)
  return where === '' ? '' : ` (${where}${at > 0 ? `:${String(at)}` : ''})`
}

const listOf = (entries: unknown, make: (entry: Record<string, unknown>) => string, shown: number): { readonly lines: string[], readonly total: number } => {
  const all = Array.isArray(entries) ? (entries as unknown[]).filter(isRecord) : []
  return { lines: all.slice(0, shown).map(make), total: all.length }
}

/** The report's section for a list: its heading with how many there are, each line, and how many were left out. */
function section (heading: string, list: { readonly lines: readonly string[], readonly total: number }): string[] {
  if (list.total === 0) return []
  const more = list.total - list.lines.length
  return [`${heading} (${String(list.total)}):`, ...list.lines.map((line) => `- ${line}`), ...(more > 0 ? [`- and ${String(more)} more`] : [])]
}

const STATUS_WORDS: Readonly<Record<string, string>> = {
  loaded: 'The page loaded.',
  failed: 'The page did not load.',
  timeout: 'The page did not finish loading in time.',
  crashed: 'The page crashed.'
}

const NO_NETWORK = 'The check has no network, so a request for an address outside the folder is always turned away: that is a limit of the check, not necessarily a bug of the site. A file the folder lacks is a bug.'
const LIMITS_OF_THE_CHECK = 'This check only shows the page as it loads: it cannot click, type or scroll, it cannot show a dialog (a call to alert, confirm or prompt is ignored and only shows in the console), and it cannot see anything that needs the network.'

const pictureOf = (value: Record<string, unknown>): { readonly bytes: Uint8Array, readonly mediaType: 'image/png' | 'image/jpeg', readonly width: number, readonly height: number, readonly cut: boolean } | null => {
  const { screenshot, mediaType } = value
  if (!(screenshot instanceof Uint8Array) || screenshot.byteLength === 0 || screenshot.byteLength > MAX_PICTURE_BYTES) return null
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg') return null
  return { bytes: screenshot, mediaType, width: count(value['width']), height: count(value['height']), cut: value['cut'] === true }
}

const base64Of = (bytes: Uint8Array): string => {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

interface Looked {
  readonly words: string
  readonly card: string
  readonly picture: ReturnType<typeof pictureOf>
}

/** The report of what the browser answered, the line for the card, and the picture; null when the answer is not one the code defines. */
function reportOf (answer: unknown, folder: string, page: string | undefined): Looked | null {
  if (!isRecord(answer) || typeof answer['status'] !== 'string' || !Object.hasOwn(STATUS_WORDS, answer['status'])) return null
  const status = answer['status']
  const errors = listOf(answer['errors'], (entry) => `${lineOf(entry['message'])}${placeOf(entry['source'], entry['line'])}`, LISTED.errors)
  const logged = Array.isArray(answer['console']) ? (answer['console'] as unknown[]).filter(isRecord) : []
  const failedLogs = logged.filter((entry) => entry['level'] === 'error')
  const consoleList = listOf(logged, (entry) => `${entry['level'] === 'error' ? 'error' : 'warning'}: ${lineOf(entry['message'])}${placeOf(entry['source'], entry['line'])}`, LISTED.console)
  const loads = listOf(answer['loads'], (entry) => `${lineOf(entry['path'])}: ${lineOf(entry['reason'])}`, LISTED.loads)
  const left = count(answer['omitted'])
  const picture = pictureOf(answer)
  const visible = text(answer['text']).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  const excerpt = visible.length > MAX_EXCERPT_CHARS ? `${visible.slice(0, MAX_EXCERPT_CHARS)}...` : visible
  const shut = (answer['textCut'] === true || visible.length > MAX_EXCERPT_CHARS) ? ', cut' : ''
  const title = lineOf(answer['title'])
  const nothing = errors.total === 0 && consoleList.total === 0 && loads.total === 0
  const noNetwork = loads.lines.some((line) => /network/i.test(line))

  const words = [
    `Looked at ${folder}${page === undefined ? '' : `, page ${page}`} running, with no network. ${STATUS_WORDS[status] ?? ''}`,
    ...(title === '' ? [] : [`Title: ${title}`]),
    ...(status === 'loaded' && nothing ? ['No error, no console warning or error and no failed load.'] : []),
    ...section('Errors the page threw', errors),
    ...section('Console warnings and errors', consoleList),
    ...section('Loads that failed or were turned away', loads),
    ...(left > 0 ? [`${plural(left, 'more line')} of these kinds were left out.`] : []),
    ...(noNetwork ? [NO_NETWORK] : []),
    ...(excerpt === '' ? ['Visible text: none.'] : [`Visible text (${plural(visible.length, 'character')}${shut}):`, excerpt]),
    picture === null ? 'Picture: none was made.' : `Picture: ${String(picture.width)} by ${String(picture.height)} pixels, ${picture.mediaType === 'image/png' ? 'PNG' : 'JPEG'}, ${String(Math.max(1, Math.round(picture.bytes.byteLength / KIB)))} KiB${picture.cut ? ', cut: the page is taller than the picture shows' : ''}.`,
    LIMITS_OF_THE_CHECK
  ].join('\n')

  const problems = [
    ...(errors.total > 0 ? [plural(errors.total, 'error')] : []),
    ...(failedLogs.length > 0 ? [plural(failedLogs.length, 'console error')] : []),
    ...(loads.total > 0 ? [plural(loads.total, 'failed load')] : [])
  ]
  return { words, card: `checked: ${status}, ${problems.length === 0 ? 'no problems' : problems.join(', ')}`, picture }
}

/** The tool for the handle of the code that defines the call that looks at a folder, or null when the person's grant or the code's definition leaves it out. */
export function checkSiteTool (handle: CodeHandle, module: StandardModule, deps: CheckSiteDeps): AgentTool<any> | null {
  const bounds = boundsOf(module)
  if (bounds === null || typeof handle[CHECK_FUNCTION] !== 'function') return null
  const limits: FolderLimits = { files: deps.limits?.files ?? MAX_WORKSPACE_FILES, carBytes: deps.limits?.carBytes ?? bounds.carBytes, blocks: deps.limits?.blocks ?? INSPECTED_BLOCKS }

  const maxPath = bounds.pathChars
  async function look (params: Record<string, unknown>, signal: AbortSignal | undefined): Promise<Ended | { readonly looked: Looked }> {
    if (signal?.aborted === true) return failed('Nothing was checked: the agent was stopped.', 'not checked: the agent was stopped')
    const given = params['page']
    if (given !== undefined && given !== null && typeof given !== 'string') return failed('Nothing was checked: page is the path of a file of the folder, as text.', 'not checked: page is not text')
    const page = typeof given === 'string' && given !== '' ? given.replace(/^\/+/, '') : undefined
    if (page !== undefined && page.length > maxPath) return failed(`Nothing was checked: page is longer than ${plural(maxPath, 'character')}.`, 'not checked: page is too long')
    const made = await carOfWorkspaceFolder(deps.files, params['folder'], limits, CHECK_WORDS)
    if ('ok' in made) return made
    const options: Record<string, unknown> = page === undefined ? {} : { path: page }
    for (const name of ['width', 'height', 'fullPage']) if (params[name] !== undefined && params[name] !== null) options[name] = params[name]
    let answer: unknown
    try {
      answer = await (handle[CHECK_FUNCTION] as (...given: unknown[]) => Promise<unknown>)(made.car, options)
    } catch (error) {
      const refusal = refusalOf(error)
      deps.counted(module.code, refusal.outcome)
      const code = isRecord(error) && typeof error['code'] === 'string' ? error['code'] : ''
      const words = code === 'invalid' ? `The browser did not take the folder as one it can run, or did not take an option of the check as it was sent. It takes one folder of at most ${sizeWords(limits.carBytes)}, ${plural(INSPECTED_BLOCKS, 'block')} and ${plural(INSPECTED_LEVELS, 'level')} of folders.${CHECK_WORDS.hint}` : refusal.words
      return failed(`Nothing was checked. ${words}`, `not checked: ${refusal.card}`, refusal.declined === true)
    }
    const looked = reportOf(answer, made.folder, page)
    if (looked === null) {
      deps.counted(module.code, 'failed')
      return failed('Nothing was checked: the browser answered in a form that could not be read.', 'not checked: the answer could not be read')
    }
    deps.counted(module.code, 'ok')
    return { looked }
  }

  const sizes = (name: 'width' | 'height'): Record<string, unknown> => ({ type: 'integer', minimum: bounds[name].min, maximum: bounds[name].max })
  return {
    name: CHECK_SITE_TOOL,
    label: 'Check a site',
    description: `Look at your site running, as a person would see it once it is open, and fix what you see. Give the folder build wrote, such as mysite/dist; with none, the one build output there is. It answers a short report (whether the page loaded, its title, the errors it threw, ` +
      `its console warnings and errors, the files that failed to load, its visible text) and a picture of the page. The check has no network and cannot click or type, so it cannot see what needs either. Nothing is kept or sent anywhere, and the person is asked nothing. ` +
      `A folder holds at most ${plural(limits.files, 'file')} and ${sizeWords(limits.carBytes)} as one folder.`,
    parameters: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'The folder to look at, such as mysite/dist. Leave out for the one build output there is.' },
        page: { type: 'string', description: 'A file of the folder to open instead of its index, such as about.html.' },
        width: { ...sizes('width'), description: 'The width of the window in pixels.' },
        height: { ...sizes('height'), description: 'The height of the window in pixels.' },
        fullPage: { type: 'boolean', description: 'Take the picture of the whole page, not only what the window shows.' }
      }
    } as never,
    execute: async (_id, params: Record<string, unknown>, signal): Promise<AgentToolResult<CallCard>> => {
      try {
        const made = await look(params, signal)
        if ('ok' in made) return answered(made)
        const { looked } = made
        const image = looked.picture === null ? [] : [{ type: 'image' as const, data: base64Of(looked.picture.bytes), mimeType: looked.picture.mediaType }]
        return { content: [{ type: 'text', text: looked.words }, ...image], details: { card: looked.card } }
      } catch {
        return answered(failed('The folder could not be checked just now. Nothing was checked; try again.', 'not checked: could not be read'))
      }
    }
  }
}
