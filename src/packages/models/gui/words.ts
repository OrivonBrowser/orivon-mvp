// The words the page puts around what the host sends: how a connection is paid, how it is doing, what it used today, and what each way of connecting one says before it asks for anything. Plain strings
// and functions of numbers, so a test reads each of them. The sentences of a failure and of a sign-in come from the host, fixed there; these are the page's own.
import type { Billing, ConnectionRow, EffortLevel, MoveNotes } from '../gui-wire.js'

export const PAGE_TITLE = 'Models'
export const MODELS_BLURB = 'The models that answer when a site or an AI agent asks for one. Orivon asks them in this order, top first, and a site never learns which one answered.'
export const NO_MODELS_TITLE = 'No model is connected'
export const NO_MODELS_HOW = 'Connect an API key, a server on this computer or your ChatGPT plan. Nothing leaves your computer until you do.'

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
export function healthWords (row: Pick<ConnectionRow, 'kind' | 'state' | 'words' | 'on' | 'since' | 'retryAt'>, now: number): { readonly tone: Tone, readonly words: string } {
  if (!row.on) return { tone: 'idle', words: 'Turned off' }
  switch (row.state) {
    case 'connected':
      return { tone: 'ok', words: 'Connected' }
    case 'needs-sign-in': {
      const lead = row.kind === 'chatgpt-plan' ? 'Needs sign-in' : 'Needs a new key'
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
export function modelsWords (models: ReadonlyArray<{ readonly name: string }>): string {
  if (models.length === 0) return 'No models listed'
  const names = models.slice(0, 3).map((model) => model.name)
  const more = models.length - names.length
  return more > 0 ? `${names.join(', ')} and ${String(more)} more` : names.join(', ')
}

/** What a connection answered today: how many calls and the tokens they used. */
export function usageWords (row: Pick<ConnectionRow, 'calls' | 'inputTokens' | 'outputTokens'>): string {
  if (row.calls === 0) return 'No calls today'
  const calls = row.calls === 1 ? '1 call today' : `${countWords(row.calls)} calls today`
  return `${calls}, ${countWords(row.inputTokens)} tokens in and ${countWords(row.outputTokens)} out`
}

/** The line under a connection's name: what kind it is, how it is paid, and where it runs. */
export function kindWords (row: Pick<ConnectionRow, 'kindLabel' | 'billing' | 'local'>): string {
  const parts = [row.kindLabel, BILLING_WORDS[row.billing].label]
  if (row.local) parts.push('reached directly on this computer or a home network')
  return parts.join(' · ')
}

/** What removing a connection drops, said before it is done. */
export function removeWords (row: Pick<ConnectionRow, 'kind' | 'name'>): string {
  const common = 'its record of calls and its place in the order. Anything that asked for a model is answered by the next connection.'
  if (row.kind === 'chatgpt-plan') return `Removing ${row.name} signs this browser out of your ChatGPT plan at the service and deletes the sign-in from this computer, ${common}`
  if (row.kind === 'ollama' || row.kind === 'openai-compatible') return `Removing ${row.name} deletes its address and any key from this computer, ${common}`
  return `Removing ${row.name} deletes its key from this computer, ${common}`
}

export const ROW_BUTTONS = { up: 'Move up', down: 'Move down', remove: 'Remove', check: 'Check again', tryAgain: 'Try again now', signIn: 'Sign in again', turnOn: 'Turn on', turnOff: 'Turn off', keep: 'Keep it' } as const

/** Said to a screen reader after a move. */
export const movedWords = (name: string, place: number, total: number): string => `${name} is now ${place === 1 ? 'first' : `${String(place)} of ${String(total)}`}`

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
  effortHelp: 'A higher effort thinks longer and uses more of the plan or key.'
} as const

/** The name of the group a row's two selects are in, said to a screen reader. */
export const choiceGroupWords = (name: string): string => `Model and effort for ${name}`

/** The first option of the model list: "Default", and the model it stands for unless that model is itself named Default, which already says it. */
export function defaultModelWords (defaultName: string): string {
  const name = defaultName.trim()
  if (name === '') return CHOICE_WORDS.modelDefault
  return /^default\b/i.test(name) ? name : `${CHOICE_WORDS.modelDefault} (${name})`
}

export const FALLBACK_TITLE = 'When a plan’s limit is reached, ask a connection paid per request'
export const FALLBACK_WORDS = 'This can cost money. A connection paid per request bills each call to your account at the service’s price, so Orivon does it only if you turn this on. Off, a call that a spent plan could not answer goes to a connection that costs nothing counted, or fails.'

export const KEYS_THIS_RUN = 'No system keyring is available, so a key is kept for this run only and asked for again after a restart.'

export const ADD_BUTTONS = { key: 'Add an API key', local: 'Add a server on this computer', plan: 'Add your ChatGPT plan' } as const

export const KEY_SHEET = {
  title: 'Connect an API key',
  how: 'Orivon asks the service for its models with this key before it keeps anything. The key is encrypted by your system and kept on this computer. It is never shown again, never given to a site or an AI agent, and used only to talk to the service you pick.',
  paid: 'Each call is billed to your account by the service.'
} as const

export const LOCAL_SHEET = {
  title: 'Connect a server on this computer',
  how: 'Orivon asks this server directly at the address you give, from this computer. The request never goes through your tunnel and no other service is told of it. Only localhost, 127.0.0.1 or an address on your home network, such as 192.168.1.20, is accepted.',
  paid: 'Orivon counts nothing to pay for a server of yours.'
} as const

export const PLAN_SHEET = {
  title: 'Connect your ChatGPT plan',
  how: 'Press Open the sign-in page and sign in there, with your password manager or passkey as on any site; Orivon only sees the address the tab ends on, never your password. The tab says when you can close it.',
  fails: 'If it does not finish, the words below say why. Press Cancel and start again; a sign-in that was refused leaves nothing kept. A plan whose limit is spent shows that on its row, and a plan that needs a new sign-in offers it there.',
  waiting: 'Waiting for the sign-in. Cancel stops it.',
  open: 'Open the sign-in page',
  connected: 'Connected your ChatGPT plan.'
} as const

export const SHEET_WORDS = {
  cancel: 'Cancel',
  add: 'Add',
  service: 'Service',
  serverKind: 'Kind of server',
  name: 'Name',
  address: 'Address',
  addressLabel: 'Address of the server',
  addressHint: 'Localhost, 127.0.0.1 or an address on your home network.',
  key: 'API key',
  optionalKey: 'API key (only if the server asks for one)',
  optionalKeyLabel: 'API key, only if the server asks for one'
} as const

export const connectedWords = (name: string, keptKey: boolean): string => `Connected ${name}.${keptKey ? ' Its key is kept and is not shown again.' : ''}`
export const MOVED_SEEN = 'Got it'
/** What the move of an earlier version's connections leaves to say, a line for each thing. */
export function movedLines (moved: MoveNotes): string[] {
  const names = moved.off.join(', ')
  const off = moved.off.length === 0
    ? []
    : [`Orivon turned off ${names} so that you are not billed: your Claude plan used to answer first, and it answers again only once you add the Claude Code package. To use ${moved.off.length === 1 ? 'it' : 'one'} now, press “${ROW_BUTTONS.turnOn}” on its row.`]
  return [...off, ...moved.tied.map(({ asker, connection }) => `${asker} used to ask only ${connection}. Now it asks every connection here that is on, in this order, so what it sends can reach another service. Turn off the ones it must not use.`)]
}
export const removedWords = (name: string): string => `Removed ${name}.`

/** The words for a request the host refused. The host states its own sentence; no answer at all reads as that. */
export function refusedWords (reply: { readonly reason?: string, readonly words?: string } | undefined): string {
  if (reply === undefined) return 'Nothing answered. Try again.'
  if (reply.words !== undefined && reply.words !== '') return reply.words
  return reply.reason === 'invalid-request' ? 'That was not a request Orivon could read. Check what you typed.' : 'It did not work.'
}
