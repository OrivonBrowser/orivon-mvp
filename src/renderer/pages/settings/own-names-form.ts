// The form for a way of writing addresses, apart from its drawing: what a draft is and the words for every way main can refuse one, under the field to
// blame. Main judges a draft; this only says what it found in a person's terms.

export interface Draft {
  name: string
  written: string
  opens: string
}

export type Field = keyof Draft

/** What main answers to an add or an edit that it refused. */
export interface Refusal {
  readonly field?: string
  readonly reason: string
}

export const emptyDraft = (): Draft => ({ name: '', written: '', opens: '' })
export const draftOf = ({ name, written, opens }: Draft): Draft => ({ name, written, opens })

const MESSAGES: Record<Field, Record<string, string>> = {
  name: {
    required: 'Give it a name.',
    'too-long': 'Use 60 characters or fewer.',
    format: 'Use a name without line breaks or other control characters.'
  },
  written: {
    required: 'Say how you write it, for example ~{name}.',
    'too-long': 'Use 100 characters or fewer.',
    space: 'Leave out the spaces.',
    format: 'Put each changing part in braces, as {name}, with 1 to 20 lower-case letters.',
    placeholders: 'Use one or two different parts in braces, such as {name} and {place}.',
    apart: 'Put something between the two parts in braces.',
    sign: 'Add a sign such as ~ or : so this is not read as an ordinary word.'
  },
  opens: {
    required: 'Say what it opens.',
    'too-long': 'Use 2048 characters or fewer.',
    unknown: 'Use only the parts in braces that you wrote above.',
    placeholders: 'Use at least one of the parts in braces that you wrote above.',
    address: 'That does not make an address Orivon can open.'
  }
}

const GENERAL: Record<string, string> = {
  private: 'These cannot be changed in a private window.',
  limit: 'There are as many as can be kept. Remove one first.',
  'not-found': 'That entry is no longer in the list.'
}

const isField = (value: unknown): value is Field => typeof value === 'string' && Object.hasOwn(MESSAGES, value)

/** The field to put the message under, and the message. A refusal with no field is shown under the form. */
export function problemFor (refusal: Refusal): { field: Field | null, text: string } {
  const field = isField(refusal.field) ? refusal.field : null
  const text = (field === null ? undefined : MESSAGES[field][refusal.reason]) ?? GENERAL[refusal.reason] ?? 'That cannot be saved.'
  return { field, text }
}

/** The line under the form: what the draft opens, or an example while it opens nothing yet. */
export function exampleText (example: { readonly written: string, readonly opens: string } | null): string {
  return example === null
    ? 'For example, written ~{name} and opening https://github.com/{name}, then ~bob opens https://github.com/bob.'
    : `${example.written} opens ${example.opens}`
}
