// The words the Models page puts around what main sends: how a connection is paid, how it is doing, what it used today, and what each way of
// connecting one says before it asks for anything. Plain strings and functions of numbers, so a test reads each of them. The sentences of a
// failure and of a sign-in come from main, fixed there; these are the page's own.
import type { ModelRowView } from '../../../main/standards/models-view.js'

export const MODELS_BLURB = 'The models that answer when a site or an AI agent asks for one. Orivon asks them in this order, top first, and a site never learns which one answered.'
export const NO_MODELS_TITLE = 'No model is connected'
export const NO_MODELS_HOW = 'Connect your own Claude Code here. An API key, a server on this computer or a ChatGPT plan is connected on the page of the AI models package. Nothing leaves your computer until you do.'

export type Billing = ModelRowView['billing']

/** How the person pays for a connection's answers, in a word and in a sentence. */
export const BILLING_WORDS: Readonly<Record<Billing, { readonly label: string, readonly detail: string }>> = {
  subscription: { label: 'Subscription', detail: 'Your plan pays; its usage limit applies.' },
  'per-request': { label: 'Per request', detail: 'Each call is billed to your account by the service.' },
  none: { label: 'No charge', detail: 'It runs on a computer of yours, so Orivon counts nothing to pay.' }
}

export type Tone = 'ok' | 'warn' | 'danger' | 'idle'

/** The time of day on this computer's clock, 24-hour; the date too when it is not the day of `now`. */
export function clockWords (at: number, now: number): string {
  const when = new Date(at)
  const time = `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
  const today = new Date(now)
  if (when.getFullYear() === today.getFullYear() && when.getMonth() === today.getMonth() && when.getDate() === today.getDate()) return time
  return `${String(when.getFullYear())}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')} ${time}`
}

/** A count with a thousands separator that does not depend on the computer's language. */
export const countWords = (value: number): string => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** How a connection is doing, in one line and a tone for its dot. A row that is turned off is not asked, whatever its health. */
export function healthWords (row: Pick<ModelRowView, 'state' | 'words' | 'on' | 'since' | 'retryAt'>, now: number): { readonly tone: Tone, readonly words: string } {
  if (!row.on) return { tone: 'idle', words: 'Turned off in Nodes' }
  switch (row.state) {
    case 'connected':
      return { tone: 'ok', words: 'Connected' }
    case 'needs-sign-in': {
      const lead = 'Needs sign-in'
      return { tone: 'danger', words: row.words === '' ? lead : `${lead}: ${row.words}` }
    }
    case 'usage-limit': {
      const waiting = row.retryAt !== undefined && row.retryAt > now
      return { tone: 'warn', words: `Usage limit reached. ${waiting ? `Orivon does not know when it lifts and asks again at ${clockWords(row.retryAt ?? now, now)}.` : 'Orivon asks again with the next call.'}` }
    }
    case 'failing': {
      const since = row.since === undefined ? '' : ` since ${clockWords(row.since, now)}`
      return { tone: 'danger', words: `Failing${since}${row.words === '' ? '' : `: ${row.words}`}` }
    }
  }
}

/** The models a connection offers: the first few by name, and how many more. */
export function modelsWords (models: ReadonlyArray<Pick<ModelRowView['models'][number], 'name'>>): string {
  if (models.length === 0) return 'No models listed'
  const names = models.slice(0, 3).map((model) => model.name)
  const more = models.length - names.length
  return more > 0 ? `${names.join(', ')} and ${String(more)} more` : names.join(', ')
}

/** What a connection answered today, from the call record: how many calls and the tokens they used. */
export function usageWords (row: Pick<ModelRowView, 'calls' | 'inputTokens' | 'outputTokens'>): string {
  if (row.calls === 0) return 'No calls today'
  const calls = row.calls === 1 ? '1 call today' : `${countWords(row.calls)} calls today`
  return `${calls}, ${countWords(row.inputTokens)} tokens in and ${countWords(row.outputTokens)} out`
}

/** The line under the name: what kind it is, how it is paid, and where it runs. */
export function kindWords (row: Pick<ModelRowView, 'kindLabel' | 'billing' | 'program'>): string {
  return [row.kindLabel, BILLING_WORDS[row.billing].label, row.program.version !== '' ? `version ${row.program.version}` : 'on this computer'].join(' · ')
}

/** What removing the connection drops, said before it is done. */
export function removeWords (row: Pick<ModelRowView, 'name'>): string {
  return `Disconnecting ${row.name} ends the programs Orivon started, forgets the connection and its record of calls and its place in the order. Anything that asked for a model is answered by the next connection. Your Claude Code itself is not touched.`
}

export const ROW_BUTTONS = { up: 'Move up', down: 'Move down', disconnect: 'Disconnect', check: 'Check again', tryAgain: 'Try again now' } as const

/** Said to a screen reader after a move. */
export const movedWords = (name: string, place: number, total: number): string => `${name} is now ${place === 1 ? 'first' : `${String(place)} of ${String(total)}`}`

export type EffortLevel = NonNullable<ModelRowView['choice']['effort']>

/** What each level of reasoning effort is called, lowest first. */
export const EFFORT_WORDS: Readonly<Record<EffortLevel, string>> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }

/** The words of the choice of a model and an effort that a connected row offers under its name. */
export const CHOICE_WORDS = {
  model: 'Model',
  effort: 'Effort',
  /** The first option of the model list, which stands for the connection's own default. */
  modelDefault: 'Default',
  /** The first option of the effort list: the model's own default applies. */
  effortDefault: 'Model’s default',
  /** The option that stands for a choice the connection no longer offers: it is shown, never chosen. */
  modelGone: 'No longer offered',
  effortGone: 'Not offered by this model',
  modelStale: 'The model you chose is no longer offered, so calls use the default.',
  effortStale: 'The effort you chose is not offered by the model that runs, so its own default is used.',
  effortHelp: 'A higher effort thinks longer and uses more of the plan.',
  detect: 'Detect again',
  detected: 'Asked Claude Code for its models again.'
} as const

/** The name of the group a row's two selects are in, said to a screen reader. */
export const choiceGroupWords = (name: string): string => `Model and effort for ${name}`

/** The first option of the model list: "Default", and the model it stands for unless that model is itself named Default (the program’s own alias), which already says it. */
export function defaultModelWords (defaultName: string): string {
  const name = defaultName.trim()
  if (name === '') return CHOICE_WORDS.modelDefault
  return /^default\b/i.test(name) ? name : `${CHOICE_WORDS.modelDefault} (${name})`
}

export const OTHERS_WORDS = (count: number): string => count === 1
  ? 'One more integration also answers, and is asked in its place in this order. It is listed under Nodes.'
  : `${String(count)} more integrations also answer, and are asked in their places in this order. They are listed under Nodes.`

export const PRIVATE_WORDS = 'In a private window a connection lasts until the window closes, and nothing it records is kept.'
export const CLAUDE_SHEET = {
  title: 'Connect your own Claude Code',
  how: 'Orivon uses your own Claude Code, under your plan’s terms. It starts the program you installed and signed in, with fixed settings, as you would run it yourself. It never reads, copies or keeps its sign-in, and what it answers counts against your plan’s limits.',
  terms: 'Anthropic says it does not permit third-party developers to route requests through plan credentials on behalf of their users, and that this does not prevent an end user from signing in to the unmodified Claude Code with their own subscription. The responsibility for how you use your plan is yours.',
  looking: 'Looking for Claude Code on this computer…'
} as const

/** What the check of the person's Claude Code found, in a sentence. */
export function claudeFoundWords (check: { readonly ok: boolean, readonly words: string, readonly version: string, readonly plan: string }): string {
  if (!check.ok) return check.words
  const plan = check.plan === '' ? '' : ` signed in with your ${check.plan.charAt(0).toUpperCase()}${check.plan.slice(1)} plan`
  return `Found Claude Code ${check.version}${plan}.`
}

/** The words for a request main refused. Main states the ones it knows; anything else reads as a plain failure. */
export function refusedWords (reply: { readonly reason?: string, readonly words?: string } | undefined): string {
  if (reply === undefined) return 'Nothing answered. Try again.'
  if (reply.words !== undefined && reply.words !== '') return reply.words
  return reply.reason === 'invalid-request' ? 'That was not a request Orivon could read. Check what you typed.' : 'It did not work.'
}
