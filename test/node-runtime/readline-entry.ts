// Bundled against the shim by ./e2e-node-readline.test.ts into the fixture app's page script: what a program counts on from
// `readline` and `readline/promises`. `createInterface` over a `Readable` of lines (`\r\n`, `\n` and a lone `\r`, a last line with no
// newline), the `line`, `close`, `pause` and `resume` events and `for await`; `question` with a callback and with an `AbortSignal`;
// the promise `question` and its `AbortError`; `Readline` (`cursorTo`, `moveCursor`, `clearLine`, `clearScreenDown`, `commit`,
// `rollback`, `autoCommit`) and the same four functions of `readline`, each written to a stream; an interface over fake terminal
// streams (typed keys, a left-arrow edit, history up, what it writes, and raw mode); and `emitKeypressEvents`. Each step returns its
// own error rather than throwing, so a red test names the call that failed. A case waits for the state it expects, and never for a
// stretch of the clock. Run under Node 24 itself this file gives the same answers to every case.

import readline, { Interface, clearLine, clearScreenDown, createInterface, cursorTo, emitKeypressEvents, moveCursor } from 'readline'
import readlinePromises, { Readline } from 'readline/promises'
import { PassThrough, Readable, Writable } from 'stream'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, or what a promise rejected with, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try {
    return await step()
  } catch (error) {
    return { error: String((error as Error)?.stack ?? error) }
  }
}

function failureOf (error: unknown): Failure {
  const { name, code, message } = error as { name: string, code?: string, message: string }
  return { name, code, message }
}

function failed (step: () => unknown): Failure | 'returned' {
  try {
    step()
    return 'returned'
  } catch (error) {
    return failureOf(error)
  }
}

async function rejected (step: () => Promise<unknown>): Promise<Failure | 'resolved'> {
  try {
    await step()
    return 'resolved'
  } catch (error) {
    return failureOf(error)
  }
}

/** Resolves on the next turn of the event loop after every callback queued so far has run. */
const turn = async (): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, 1) })

/** Resolves once `ready` says so, asking after each turn: a wait on state, never on a stretch of the clock. */
async function until (ready: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 5000; i++) {
    if (ready()) return
    await turn()
  }
  throw new Error(`${label} never happened`)
}

/** A stream that keeps what is written to it, as text, and is a terminal of `columns` columns when it is given them. */
function sink (columns?: number): { stream: Writable, chunks: string[] } {
  const chunks: string[] = []
  const stream = new Writable({ write (chunk: Buffer | string, _encoding, done) { chunks.push(String(chunk)); done() } })
  if (columns !== undefined) Object.assign(stream, { columns, rows: 24, isTTY: true })
  return { stream, chunks }
}

/** A readable that is a terminal: it keeps the raw modes it is put into. */
function terminalInput (): { stream: PassThrough, rawModes: boolean[] } {
  const rawModes: boolean[] = []
  const stream = new PassThrough()
  Object.assign(stream, { isTTY: true, setRawMode (mode: boolean) { rawModes.push(mode); return stream } })
  return { stream, rawModes }
}

/** The lines an interface over `chunks` gives, until the input ends, with the events it told. */
async function linesOf (chunks: string[], options: { crlfDelay?: number } = {}): Promise<{ lines: string[], closeEvents: number, closed: boolean }> {
  const rl = createInterface({ input: Readable.from(chunks), ...options })
  const lines: string[] = []
  let closeEvents = 0
  rl.on('line', (line) => { lines.push(line) })
  rl.on('close', () => { closeEvents++ })
  await until(() => closeEvents > 0, 'the close of the interface')
  await turn()
  return { lines, closeEvents, closed: (rl as unknown as { closed: boolean }).closed }
}

export interface ReadlineResults {
  /** What the module exports, and that `readline.promises` is the module `readline/promises`. */
  readonly shape?: Outcome<{ exports: string[], promisesIsTheModule: boolean, promisesExports: string[], interfaceIsFunction: boolean, createIsInterface: boolean, withoutNew: boolean }>
  /** An interface over a `Readable`: `\r\n`, `\n`, a `\r` alone, a pair split between two chunks, an empty line, a last line with no newline; and its events. */
  readonly lines?: Outcome<{
    mixed: { lines: string[], closeEvents: number, closed: boolean }
    loneCarriageReturn: string[]
    splitPair: string[]
    noNewline: string[]
    empty: string[]
    infiniteDelay: string[]
  }>
  /** `for await` over an interface, and a `break` that closes it. */
  readonly iterator?: Outcome<{ lines: string[], afterBreak: { got: string[], closed: boolean } }>
  /** `pause`, `resume`, `prompt`, `setPrompt` and `getPrompt` on an interface with an output stream. */
  readonly prompting?: Outcome<{ defaultPrompt: string, set: string, written: string[], events: string[], closeEventsAfterClose: number }>
  /** `question` with a callback: the prompt written, the answer, and an `AbortSignal` that aborts a question that waits (its callback never runs, and what comes next is a line). */
  readonly callbackQuestion?: Outcome<{
    answered: { answer: string, written: string[], lineEvents: string[] }
    aborted: { called: boolean, written: string[], lineAfterAbort: string[] }
    alreadyAborted: { called: boolean, written: string[] }
    refused: { badSignal: Failure | 'returned' }
  }>
  /** The promise `question`: the answer, an `AbortSignal` that aborts while it waits and one that aborted before, with Node's `AbortError`. */
  readonly promiseQuestion?: Outcome<{
    answer: { value: string, written: string[] }
    aborted: Failure | 'resolved'
    abortedWritten: string[]
    alreadyAborted: Failure | 'resolved'
    alreadyAbortedWritten: string[]
    reasonIsCause: boolean
    badSignal: Failure | 'resolved'
    closedInterface: Failure | 'resolved'
  }>
  /** `Readline`: what each call keeps until `commit`, what `rollback` drops, and `autoCommit`. */
  readonly readlineClass?: Outcome<{
    keptUntilCommit: { before: string[], returnsItself: boolean, after: string[] }
    rolledBack: { after: string[] }
    autoCommit: { sync: string[], later: string[] }
    commitResult: string
    refused: { notStream: Failure | 'returned', notWritable: Failure | 'returned', badClearLine: Failure | 'returned' }
  }>
  /** The four functions of `readline`, each writing its escape sequence to a stream, and what they answer. */
  readonly functions?: Outcome<{ written: string[], returned: boolean[], callbackRuns: number }>
  /** An interface over fake terminal streams: the line and the cursor after each key, what it writes, the history and raw mode. */
  readonly terminal?: Outcome<{
    initial: { rawModes: boolean[], written: string[], terminal: boolean, columns: unknown }
    typed: { line: string, cursor: number }
    afterLeft: { line: string, cursor: number }
    afterInsert: { line: string, cursor: number }
    afterEnter: { lines: string[], line: string, history: string[] }
    afterUp: { line: string, cursor: number }
    afterEnterAgain: { lines: string[], history: string[] }
    afterBackspaceAndHome: { line: string, cursor: number }
    afterControlU: { line: string, cursor: number }
    written: string[]
    closed: { rawModes: boolean[], closeEvents: number }
  }>
  /** `emitKeypressEvents` on a stream: the keypress events of typed letters, arrows, controls, a meta key and a character outside ASCII. */
  readonly keypress?: Outcome<{ events: Array<{ str: string | undefined, sequence: string, name: string | undefined, ctrl: boolean, meta: boolean, shift: boolean, code: string | undefined }> }>
  readonly error?: string
}

function shape (): NonNullable<ReadlineResults['shape']> {
  return {
    exports: Object.keys(readline).sort(),
    promisesIsTheModule: (readline as unknown as { promises: unknown }).promises === readlinePromises,
    promisesExports: Object.keys(readlinePromises).sort(),
    interfaceIsFunction: typeof Interface === 'function',
    createIsInterface: createInterface(new PassThrough()) instanceof Interface,
    withoutNew: (Interface as unknown as (input: unknown) => unknown)(new PassThrough()) instanceof Interface
  }
}

async function lines (): Promise<NonNullable<ReadlineResults['lines']>> {
  return {
    mixed: await linesOf(['one\r\ntwo\nthree\r\n\nfour']),
    loneCarriageReturn: (await linesOf(['a\rb\n'])).lines,
    splitPair: (await linesOf(['one\r', '\ntwo\n', 'th', 'ree\r\n'])).lines,
    noNewline: (await linesOf(['first\nlast'])).lines,
    empty: (await linesOf(['\n\n'])).lines,
    infiniteDelay: (await linesOf(['x\r', '\ny\n'], { crlfDelay: Infinity })).lines
  }
}

async function iterator (): Promise<NonNullable<ReadlineResults['iterator']>> {
  const got: string[] = []
  for await (const line of createInterface({ input: Readable.from(['alpha\r\nbeta\ngamma']) })) got.push(line)
  const rl = createInterface({ input: Readable.from(['one\ntwo\nthree\n']) })
  const first: string[] = []
  for await (const line of rl) {
    first.push(line)
    break
  }
  await turn()
  return { lines: got, afterBreak: { got: first, closed: (rl as unknown as { closed: boolean }).closed } }
}

async function prompting (): Promise<NonNullable<ReadlineResults['prompting']>> {
  const output = sink()
  const input = new PassThrough()
  const rl = createInterface({ input, output: output.stream, terminal: false })
  const defaultPrompt = rl.getPrompt()
  rl.setPrompt('ask> ')
  const set = rl.getPrompt()
  rl.prompt()
  const events: string[] = []
  let closeEvents = 0
  rl.on('pause', () => { events.push('pause') })
  rl.on('resume', () => { events.push('resume') })
  rl.on('close', () => { closeEvents++ })
  rl.pause()
  rl.resume()
  rl.close()
  rl.close()
  await turn()
  return { defaultPrompt, set, written: output.chunks, events, closeEventsAfterClose: closeEvents }
}

async function callbackQuestion (): Promise<NonNullable<ReadlineResults['callbackQuestion']>> {
  const answeredInput = new PassThrough()
  const answeredOutput = sink()
  const answeredRl = createInterface({ input: answeredInput, output: answeredOutput.stream, terminal: false })
  const lineEvents: string[] = []
  answeredRl.on('line', (line) => { lineEvents.push(line) })
  const answer = await new Promise<string>((resolve) => {
    answeredRl.question('name? ', resolve)
    answeredInput.write('Ada\nnext\n')
  })
  await until(() => lineEvents.length > 0, 'the line after the answer')
  answeredRl.close()

  const abortedInput = new PassThrough()
  const abortedOutput = sink()
  const abortedRl = createInterface({ input: abortedInput, output: abortedOutput.stream, terminal: false })
  const controller = new AbortController()
  let called = false
  abortedRl.question('wait? ', { signal: controller.signal }, () => { called = true })
  controller.abort()
  const lineAfterAbort: string[] = []
  abortedRl.on('line', (line) => { lineAfterAbort.push(line) })
  abortedInput.write('later\n')
  await until(() => lineAfterAbort.length > 0, 'the line after the abort')
  abortedRl.close()

  const beforeInput = new PassThrough()
  const beforeOutput = sink()
  const beforeRl = createInterface({ input: beforeInput, output: beforeOutput.stream, terminal: false })
  const done = new AbortController()
  done.abort()
  let beforeCalled = false
  beforeRl.question('never? ', { signal: done.signal }, () => { beforeCalled = true })
  beforeInput.write('ignored\n')
  await turn()
  await turn()
  beforeRl.close()

  const refusing = createInterface({ input: new PassThrough(), terminal: false })
  const refused = { badSignal: failed(() => { refusing.question('q? ', { signal: 5 as unknown as AbortSignal }, () => undefined) }) }
  refusing.close()
  return {
    answered: { answer, written: answeredOutput.chunks, lineEvents },
    aborted: { called, written: abortedOutput.chunks, lineAfterAbort },
    alreadyAborted: { called: beforeCalled, written: beforeOutput.chunks },
    refused
  }
}

async function promiseQuestion (): Promise<NonNullable<ReadlineResults['promiseQuestion']>> {
  const input = new PassThrough()
  const output = sink()
  const rl = readlinePromises.createInterface({ input, output: output.stream, terminal: false })
  const pending = rl.question('name? ')
  input.write('Ada\n')
  const value = await pending
  const answer = { value, written: [...output.chunks] }

  const controller = new AbortController()
  const before = output.chunks.length
  const waiting = rl.question('wait? ', { signal: controller.signal })
  controller.abort()
  const aborted = await rejected(async () => await waiting)
  const abortedWritten = output.chunks.slice(before)

  const reason = new Error('the reason given')
  const withReason = new AbortController()
  const reasoned = rl.question('reasoned? ', { signal: withReason.signal })
  withReason.abort(reason)
  let reasonIsCause = false
  try {
    await reasoned
  } catch (error) {
    reasonIsCause = (error as { cause?: unknown }).cause === reason
  }

  const done = new AbortController()
  done.abort()
  const beforeAgain = output.chunks.length
  const alreadyAborted = await rejected(async () => await rl.question('never? ', { signal: done.signal }))
  const alreadyAbortedWritten = output.chunks.slice(beforeAgain)
  const badSignal = await rejected(async () => await rl.question('bad? ', { signal: 5 as unknown as AbortSignal }))
  rl.close()
  const closedInterface = await rejected(async () => await rl.question('closed? '))
  return { answer, aborted, abortedWritten, alreadyAborted, alreadyAbortedWritten, reasonIsCause, badSignal, closedInterface }
}

async function readlineClass (): Promise<NonNullable<ReadlineResults['readlineClass']>> {
  const output = sink()
  const writer = new Readline(output.stream)
  const returnsItself = writer.cursorTo(5, 2) === writer
  writer.moveCursor(1, -1).clearLine(0).clearLine(-1).clearLine(1).clearScreenDown()
  const before = [...output.chunks]
  const committed = await writer.commit()
  const after = [...output.chunks]

  const dropped = sink()
  const rolled = new Readline(dropped.stream)
  rolled.cursorTo(3).clearLine(0)
  rolled.rollback()
  await rolled.commit()
  const rolledBack = { after: [...dropped.chunks] }

  const auto = sink()
  const automatic = new Readline(auto.stream, { autoCommit: true })
  automatic.cursorTo(7)
  automatic.clearLine(0)
  const sync = [...auto.chunks]
  await until(() => auto.chunks.length > 0, 'the automatic commit')
  await turn()
  return {
    keptUntilCommit: { before, returnsItself, after },
    rolledBack,
    autoCommit: { sync, later: [...auto.chunks] },
    commitResult: String(committed),
    refused: {
      notStream: failed(() => new Readline({} as unknown as Writable)),
      // A `Map`, whose name a bundle never changes: the name of a stream class a bundle declares can be renamed there, and an error message reads it.
      notWritable: failed(() => new Readline(new Map() as unknown as Writable)),
      badClearLine: failed(() => new Readline(sink().stream).clearLine(7 as unknown as -1))
    }
  }
}

async function functions (): Promise<NonNullable<ReadlineResults['functions']>> {
  const output = sink()
  let callbackRuns = 0
  const returned = [
    cursorTo(output.stream, 3),
    cursorTo(output.stream, 3, 4),
    moveCursor(output.stream, -2, 1),
    moveCursor(output.stream, 0, -3),
    clearLine(output.stream, -1),
    clearLine(output.stream, 0),
    clearLine(output.stream, 1),
    clearScreenDown(output.stream, () => { callbackRuns++ })
  ]
  await until(() => callbackRuns > 0, 'the callback of clearScreenDown')
  return {
    written: output.chunks,
    returned,
    callbackRuns
  }
}

async function terminal (): Promise<NonNullable<ReadlineResults['terminal']>> {
  const input = terminalInput()
  const output = sink(40)
  const rl = createInterface({ input: input.stream, output: output.stream, terminal: true, prompt: '> ' })
  const lines: string[] = []
  let closeEvents = 0
  rl.on('line', (line) => { lines.push(line) })
  rl.on('close', () => { closeEvents++ })
  const state = (): { line: string, cursor: number } => ({ line: rl.line, cursor: rl.cursor as number })
  const initial = { rawModes: [...input.rawModes], written: [...output.chunks], terminal: (rl as unknown as { terminal: boolean }).terminal, columns: (rl as unknown as { columns: unknown }).columns }
  rl.prompt()
  input.stream.write('abc')
  await until(() => rl.line === 'abc', 'the typed letters')
  const typed = state()
  input.stream.write('\x1b[D')
  await until(() => rl.cursor === 2, 'the left arrow')
  const afterLeft = state()
  input.stream.write('X')
  await until(() => rl.line === 'abXc', 'the inserted letter')
  const afterInsert = state()
  input.stream.write('\r')
  await until(() => lines.length === 1, 'the first line')
  const afterEnter = { lines: [...lines], line: rl.line, history: [...(rl as unknown as { history: string[] }).history] }
  rl.prompt()
  input.stream.write('\x1b[A')
  await until(() => rl.line === 'abXc', 'the history entry')
  const afterUp = state()
  input.stream.write('\r')
  await until(() => lines.length === 2, 'the second line')
  const afterEnterAgain = { lines: [...lines], history: [...(rl as unknown as { history: string[] }).history] }
  rl.prompt()
  input.stream.write('hello\x7f\x01')
  await until(() => rl.line === 'hell' && rl.cursor === 0, 'a backspace and the start of the line')
  const afterBackspaceAndHome = state()
  input.stream.write('\x15')
  await until(() => rl.line === 'hell', 'control-u at the start of the line')
  input.stream.write('\x05\x15')
  await until(() => rl.line === '', 'control-e then control-u')
  const afterControlU = state()
  rl.close()
  await until(() => closeEvents > 0, 'the close of the terminal interface')
  return {
    initial,
    typed,
    afterLeft,
    afterInsert,
    afterEnter,
    afterUp,
    afterEnterAgain,
    afterBackspaceAndHome,
    afterControlU,
    written: output.chunks,
    closed: { rawModes: input.rawModes, closeEvents }
  }
}

async function keypress (): Promise<NonNullable<ReadlineResults['keypress']>> {
  const input = new PassThrough()
  emitKeypressEvents(input)
  const events: Array<{ str: string | undefined, sequence: string, name: string | undefined, ctrl: boolean, meta: boolean, shift: boolean, code: string | undefined }> = []
  input.on('keypress', (str: string | undefined, key: { sequence: string, name?: string, ctrl: boolean, meta: boolean, shift: boolean, code?: string }) => {
    events.push({ str, sequence: key.sequence, name: key.name, ctrl: key.ctrl, meta: key.meta, shift: key.shift, code: key.code })
  })
  const typed = ['a', 'B', '\x1b[A', '\x1b[1;5C', '\x03', '\r', '\t', '\x7f', '\u00e9', '\x1bx', '\x1b[3~', '\x1bOP', '\x1b[Z', ' ']
  input.write(typed.join(''))
  await until(() => events.length >= typed.length, 'the keypress events')
  return { events }
}

async function run (): Promise<ReadlineResults> {
  return {
    shape: await attempt(shape),
    lines: await attempt(lines),
    iterator: await attempt(iterator),
    prompting: await attempt(prompting),
    callbackQuestion: await attempt(callbackQuestion),
    promiseQuestion: await attempt(promiseQuestion),
    readlineClass: await attempt(readlineClass),
    functions: await attempt(functions),
    terminal: await attempt(terminal),
    keypress: await attempt(keypress)
  }
}

;(globalThis as unknown as { readlineE2e: { run: () => Promise<ReadlineResults> } }).readlineE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
