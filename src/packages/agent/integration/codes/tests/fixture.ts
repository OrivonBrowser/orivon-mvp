// A code with a read, a write that spends and a stream, for the tests of the tools made from codes, and a handle that records the calls it is made.
import type { CodeHandle } from '../../../../../contracts/index.js'
import type { StandardModule } from '../../../../../standards/module-format.js'

export const FIXTURE_CODE = 'NOTES_0_1'

export const fixtureModule: StandardModule = {
  format: 'orivon-standard/1',
  code: FIXTURE_CODE,
  kind: 'data-gathering',
  title: 'Notes',
  waitWords: 'your notes',
  description: 'Read notes, and keep a note.',
  groups: {
    read: { words: 'Read notes', risk: 2, section: 'read', learns: 'nothing', privacy: 'nothing' },
    keep: { words: 'Keep notes', risk: 4, section: 'write', learns: 'the note', privacy: 'the note' },
    watch: { words: 'Watch notes', risk: 2, section: 'read', learns: 'nothing', privacy: 'nothing' }
  },
  functions: {
    find: { group: 'read', args: [{ name: 'title', type: { kind: 'string', maxLength: 10 } }, { name: 'limit', type: { kind: 'integer', min: 1, max: 5 }, optional: true }], result: { kind: 'object', fields: { text: { kind: 'string', maxLength: 100 } } }, deadlineMs: 1000, effect: 'local' },
    amount: { group: 'read', args: [{ name: 'value', type: { kind: 'string', maxLength: 66, format: 'quantity' } }], result: { kind: 'boolean' }, deadlineMs: 1000, effect: 'none' },
    keep: { group: 'keep', args: [{ name: 'title', type: { kind: 'string', maxLength: 10 } }, { name: 'body', type: { kind: 'bytes', maxBytes: 8 } }], result: { kind: 'object', fields: { id: { kind: 'string', maxLength: 10 } } }, deadlineMs: 1000, effect: 'local' },
    follow: { group: 'watch', args: [], result: { kind: 'stream', item: { kind: 'string', maxLength: 10 }, final: { kind: 'boolean' } }, deadlineMs: 1000, effect: 'local' },
    odd: { group: 'missing', args: [], result: { kind: 'boolean' }, deadlineMs: 1000, effect: 'none' }
  },
  behaviour: { text: 'x', vectors: [] }
} as StandardModule

export interface Recorded {
  readonly fn: string
  readonly args: readonly unknown[]
}

/** A handle for the functions named, which records each call and answers with `answer` (or rejects with what it returns when that is an Error). */
export function recordingHandle (names: readonly string[], answer: (call: Recorded) => unknown = () => ({ text: 'ok' })): { readonly handle: CodeHandle, readonly calls: Recorded[] } {
  const calls: Recorded[] = []
  const handle: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  handle['code'] = FIXTURE_CODE
  for (const name of names) {
    handle[name] = async (...args: unknown[]) => {
      const call = { fn: name, args }
      calls.push(call)
      const result = answer(call)
      if (result instanceof Error) throw result
      return result
    }
  }
  return { handle: Object.freeze(handle) as unknown as CodeHandle, calls }
}

export const refusedWith = (code: string): Error => Object.assign(new Error('refused'), { code })
