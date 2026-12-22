// Bundled against the shim by ./e2e-node-missing-modules.test.ts into the fixture app's page script: what a program counts on from
// `repl`. `repl.start` over a pair of streams with no terminal: an expression, a `let` that lives on to a second input, `_` and
// `_error`, a multi-line input and `.break`, an uncaught error, `defineCommand`, `.help`, `.clear`, `.exit`, a custom `eval` and
// `writer`, and every byte the server writes to its output stream. Each step returns its own error rather than throwing, so a red
// test names the call that failed. Run under Node 24 itself this file gives the same answers to every case but the ones the spec
// marks Orivon's.

import repl from 'repl'
import { PassThrough } from 'stream'
import { attempt, failed, publish, until } from './missing-modules-support.js'
import type { Failure, Outcome } from './missing-modules-support.js'

const PROMPT = 'repl> '

/** A REPL on two streams of its own, and everything it has written to the second so far. */
interface Session {
  readonly server: repl.REPLServer
  readonly input: PassThrough
  readonly written: () => string
}

function open (options: repl.ReplOptions = {}): Session {
  const input = new PassThrough()
  const output = new PassThrough()
  let text = ''
  output.on('data', (chunk: Buffer) => { text += String(chunk) })
  const server = repl.start({ prompt: PROMPT, input, output, terminal: false, useColors: false, ...options })
  return { server, input, written: () => text }
}

/** The prompt of a line that goes on: Node writes `| ` where a terminal would write `... `. */
const CONTINUED = '| '

const shown = (text: string, prompt: string): number => text.split(prompt).length - 1

/** What was written, with each frame of a stack named alike: the place a frame names is the bundle's, which no run pins. */
const unframed = (text: string): string => text.replace(/\n {4}at [^\n]*/g, '\n    at <a frame of the stack>')

/** Feeds one line and waits for the server to show its prompt again (`prompt`), which it does after the result of an input. */
async function send (session: Session, line: string, prompt: string = PROMPT): Promise<string> {
  const before = session.written()
  const seen = shown(before, prompt)
  session.input.write(`${line}\n`)
  await until(() => shown(session.written(), prompt) > seen, `the prompt after ${JSON.stringify(line)}`)
  return unframed(session.written().slice(before.length))
}

/** Waits for the first prompt, which a server shows once it has started. */
async function started (session: Session): Promise<string> {
  await until(() => shown(session.written(), PROMPT) > 0, 'the first prompt')
  return session.written()
}

export interface ReplResults {
  /** The names `repl` exports, its two modes and what `writer` prints. */
  readonly shape?: Outcome<{
    exports: string[]
    modes: [string, string]
    startIsFunction: boolean
    serverIsFunction: boolean
    recoverableIsError: boolean
    writer: { object: string, nested: string, text: string }
    isValidSyntax: [boolean, boolean]
  }>
  /** An expression, a `let` that lives on to a second input, `_`, strings and objects, and what the server wrote for each. */
  readonly expressions?: Outcome<{
    first: string
    answers: Array<[string, string]>
    transcript: string
    started: { type: string, prompt: string, terminal: boolean }
  }>
  /** A multi-line input, the continuation it writes, `.break` and what comes after it. */
  readonly multiline?: Outcome<{ opened: string, continued: string, broken: string, after: string, whole: string }>
  /** `throw`, a missing name and a syntax error: what is printed, and `_error`. */
  readonly errors?: Outcome<{ thrown: string, string: string, missing: string, errorVariable: string, afterwards: string, syntax: string }>
  /** `defineCommand`: the action, its argument, `.help` listing it, and the commands the server keeps. */
  readonly commands?: Outcome<{
    help: string
    ran: string
    argumentSeen: string
    unknown: string
    kept: string[]
    helpLines: string[]
    bad: Failure | 'returned'
  }>
  /** `.clear`, `.exit` and `close()`: what is written and the events that follow. */
  readonly ending?: Outcome<{
    clear: string
    contextCleared: string
    exit: string[]
    closed: { events: string[], writesAfterClose: string }
  }>
  /** A custom `eval` and `writer`, and a context of the program's own. */
  readonly custom?: Outcome<{
    eval: { calls: Array<[string, boolean]>, written: string }
    writer: string
    context: { value: string, hasGlobalNames: boolean }
    ignoreUndefined: string
    useGlobal: string
  }>

  /** Set when a step the page could not catch ended the run. */
  readonly error?: string
}

async function shape (): Promise<NonNullable<ReplResults['shape']>> {
  // `writer` and `isValidSyntax` are typed with a `this` and without, which a call through the module cannot satisfy.
  const print = repl.writer as unknown as (value: unknown) => string
  const isValidSyntax = (repl as unknown as { isValidSyntax: (code: string) => boolean }).isValidSyntax
  return {
    exports: Object.keys(repl).sort(),
    modes: [String(repl.REPL_MODE_SLOPPY), String(repl.REPL_MODE_STRICT)],
    startIsFunction: typeof repl.start === 'function',
    serverIsFunction: typeof repl.REPLServer === 'function',
    recoverableIsError: new repl.Recoverable(new SyntaxError('x')) instanceof SyntaxError,
    writer: { object: print({ a: 1, b: [1, 2] }), nested: print({ a: { b: { c: { d: 1 } } } }), text: print('text') },
    isValidSyntax: [isValidSyntax('1 + 1'), isValidSyntax('1 +')]
  }
}

async function expressions (): Promise<NonNullable<ReplResults['expressions']>> {
  const session = open()
  const first = await started(session)
  const answers: Array<[string, string]> = []
  for (const line of ['1 + 2', 'let x = 5', 'x * 2', '_', "'a' + 'b'", '[1, 2, { a: 1 }]', 'const o = { n: 1 }', 'o.n + x', 'undefined', 'x = 7', 'var v = 1']) {
    answers.push([line, await send(session, line)])
  }
  const result = {
    first,
    answers,
    transcript: session.written(),
    started: { type: typeof session.server, prompt: session.server.getPrompt(), terminal: session.server.terminal }
  }
  session.server.close()
  return result
}

async function multiline (): Promise<NonNullable<ReplResults['multiline']>> {
  const session = open()
  await started(session)
  const opened = await send(session, 'function f () {', CONTINUED)
  const continued = await send(session, 'return 1', CONTINUED)
  const broken = await send(session, '.break')
  const after = await send(session, '1 + 1')
  const whole = session.written()
  session.server.close()
  return { opened, continued, broken, after, whole }
}

async function errors (): Promise<NonNullable<ReplResults['errors']>> {
  const session = open()
  await started(session)
  const thrown = await send(session, "throw new Error('boom')")
  const string = await send(session, "throw 'text'")
  const missing = await send(session, 'nothingByThatName')
  const errorVariable = await send(session, '_error.message')
  const afterwards = await send(session, '2 * 21')
  const syntax = await send(session, '1 +* 2')
  session.server.close()
  return { thrown, string, missing, errorVariable, afterwards, syntax }
}

async function commands (): Promise<NonNullable<ReplResults['commands']>> {
  const session = open()
  await started(session)
  let argument = ''
  session.server.defineCommand('hello', {
    help: 'Say hello',
    action (name: string) {
      argument = name
      this.clearBufferedCommand()
      this.output.write(`Hello ${name}\n`)
      this.displayPrompt()
    }
  })
  const ran = await send(session, '.hello world')
  const help = await send(session, '.help')
  const unknown = await send(session, '.nothing')
  const bad = failed(() => session.server.defineCommand('bad', { help: 'x' } as unknown as repl.REPLCommand))
  const result = {
    help: help.split('\n').find((line) => line.startsWith('.hello')) ?? '',
    ran,
    argumentSeen: argument,
    unknown,
    kept: Object.keys(session.server.commands).sort(),
    helpLines: help.split('\n'),
    bad
  }
  session.server.close()
  return result
}

async function ending (): Promise<NonNullable<ReplResults['ending']>> {
  const cleared = open()
  await started(cleared)
  await send(cleared, 'let kept = 1')
  const clear = await send(cleared, '.clear')
  const contextCleared = await send(cleared, 'typeof kept')
  cleared.server.close()

  const exiting = open()
  await started(exiting)
  const exitEvents: string[] = []
  exiting.server.on('exit', () => { exitEvents.push('exit') })
  exiting.server.on('close', () => { exitEvents.push('close') })
  exiting.input.write('.exit\n')
  await until(() => exitEvents.includes('exit'), 'the exit event')
  await until(() => exitEvents.includes('close'), 'the close event')

  const closing = open()
  await started(closing)
  const closeEvents: string[] = []
  closing.server.on('exit', () => { closeEvents.push('exit') })
  closing.server.on('close', () => { closeEvents.push('close') })
  closing.server.close()
  await until(() => closeEvents.includes('close'), 'the close event of close()')
  const before = closing.written()
  closing.input.write('1 + 1\n')
  await new Promise((resolve) => { setImmediate(resolve) })
  return { clear, contextCleared, exit: exitEvents, closed: { events: closeEvents, writesAfterClose: closing.written().slice(before.length) } }
}

async function custom (): Promise<NonNullable<ReplResults['custom']>> {
  const calls: Array<[string, boolean]> = []
  const evaluated = open({
    eval (code, _context, _file, callback) {
      calls.push([code.trim(), typeof callback === 'function'])
      callback(null, `answered ${code.trim()}`)
    }
  })
  await started(evaluated)
  const written = await send(evaluated, 'anything')
  evaluated.server.close()

  const printing = open({ writer: (value: unknown) => `<<${String(value)}>>` })
  await started(printing)
  const writer = await send(printing, '6 * 7')
  printing.server.close()

  const context = open()
  await started(context)
  context.server.context.fromProgram = 'given'
  const value = await send(context, 'fromProgram')
  const hasGlobalNames = (await send(context, "typeof Math + ' ' + typeof JSON")).includes('object object')
  context.server.close()

  const quiet = open({ ignoreUndefined: true })
  await started(quiet)
  const ignoreUndefined = await send(quiet, 'undefined') + '|' + await send(quiet, '3')
  quiet.server.close()

  const global = open({ useGlobal: true })
  await started(global)
  await send(global, 'globalThis.orivonReplMarker = 11')
  const useGlobal = await send(global, 'orivonReplMarker')
  global.server.close()
  delete (globalThis as unknown as Record<string, unknown>).orivonReplMarker

  return { eval: { calls, written }, writer, context: { value, hasGlobalNames }, ignoreUndefined, useGlobal }
}

publish<ReplResults>(async () => ({
  shape: await attempt(shape),
  expressions: await attempt(expressions),
  multiline: await attempt(multiline),
  errors: await attempt(errors),
  commands: await attempt(commands),
  ending: await attempt(ending),
  custom: await attempt(custom)
}))
