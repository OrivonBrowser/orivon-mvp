// The answers of the official codes that are the person's no. Most refusals reach a caller as a rejection (`denied`, read in results.ts), but a function that
// puts its own question to the person answers a no as a value: the announce, the upload and the name's record resolve with a verdict or a status, and a
// reader that counted every resolved call `ok` would show the person "done" for what they refused. This table is the one place that says which values are a no.
// A test reads each line against the module it names, so a line cannot outlive the module's field and a module cannot gain a no that is missing here.
export interface DeclineAnswer {
  readonly code: string
  readonly fn: string
  /** The member of the function's result that holds the answer. */
  readonly field: string
  readonly value: string
}

/**
 * What the check before publishing and the person's yes leave as a verdict: `declined` is Not now and `dismissed` a sheet closed without an answer; `exclude`
 * and `ask-agent` are the other two buttons of the check's sheet, and each ends with nothing published, because the person did not let this go as it was.
 */
const PUBLISH_NOS = ['declined', 'dismissed', 'exclude', 'ask-agent'] as const

const of = (code: string, fn: string, field: string, values: readonly string[]): DeclineAnswer[] => values.map((value) => ({ code, fn, field, value }))

export const DECLINES: readonly DeclineAnswer[] = Object.freeze([
  ...of('IPFS_0_2', 'provide', 'verdict', PUBLISH_NOS),
  ...of('IPFS_0_2', 'namePublish', 'verdict', PUBLISH_NOS),
  ...of('SWARM_0_4', 'upload', 'verdict', PUBLISH_NOS),
  ...of('SWARM_0_4', 'uploadStatus', 'verdict', PUBLISH_NOS),
  ...of('NAMES_0_2', 'setRecord', 'status', ['declined'])
])

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether `value`, what the function `fn` of `code` resolved with, is one of the person's no answers: a string that is exactly a listed value, in a member of the record itself. */
export function isDeclined (code: string, fn: string, value: unknown): boolean {
  if (!isRecord(value)) return false
  return DECLINES.some((entry) => entry.code === code && entry.fn === fn && Object.hasOwn(value, entry.field) && value[entry.field] === entry.value)
}
