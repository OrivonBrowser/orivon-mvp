// Bundled against the shim by ./e2e-node-missing-modules.test.ts into the fixture app's page script: what a program counts on from
// `inspector`. A `Session` that connects, `post`s `Runtime.evaluate` (a number, an object by value, a promise it awaits, a thrown
// value) and hears `Runtime.consoleAPICalled`; the failures of a method that does not exist and of a session that is not
// connected; `url`, `close` and `waitForDebugger` with no inspector open; and `open`, whose arguments are checked and which a page
// refuses by name. Each step returns its own error rather than throwing, so a red test names the call that failed. Run under Node 24
// itself this file gives the same answers to every case but the ones the spec marks Orivon's.

import inspector from 'inspector'
import inspectorPromises from 'inspector/promises'
import { attempt, failed, publish } from './missing-modules-support.js'
import type { Failure, Outcome } from './missing-modules-support.js'

/** What `post` called back with: the error if there was one, or the answer. */
interface Posted {
  readonly called: 'before post returned' | 'later' | 'never'
  readonly error: Failure | null
  readonly result: unknown
}

function post (session: inspector.Session, method: string, params?: object): Posted {
  let called: Posted['called'] = 'never'
  let error: Failure | null = null
  let result: unknown
  let returned = false
  const callback = (failure: Error | null, answer?: object): void => {
    called = returned ? 'later' : 'before post returned'
    if (failure !== null) {
      const { name, code, message } = failure as Error & { code?: string }
      error = { name, code, message }
    } else {
      result = answer
    }
  }
  if (params === undefined) {
    session.post(method, callback)
  } else {
    session.post(method, params, callback)
  }
  returned = true
  return { called, error, result }
}

export interface InspectorResults {
  /** The names `inspector` and `inspector/promises` export. */
  readonly shape?: Outcome<{ exports: string[], promisesExports: string[], promisesSessionIsOwn: boolean }>
  /** `Runtime.evaluate` through a `Session`. */
  readonly evaluate?: Outcome<{
    number: Posted
    string: Posted
    objectByValue: Posted
    awaited: Posted
    notAwaited: { type: unknown, subtype: unknown }
    thrown: { text: unknown, valueThrown: unknown, line: unknown, column: unknown, result: unknown }
    syntaxError: { text: unknown, type: unknown }
    sloppyGlobal: Posted
    indirect: { globalThisIsPage: boolean, thisIsGlobal: boolean }
    heapUsage: { usedSize: string, totalSize: string }
    enableAndDisable: [Posted, Posted]
  }>
  /** `Runtime.consoleAPICalled` heard after `Runtime.enable`, by a session that enabled it and one that did not. */
  readonly notifications?: Outcome<{
    heard: Array<{ type: unknown, first: unknown }>
    otherSessionHeard: number
    afterDisable: number
    beforeEnable: number
  }>
  /** What a session refuses: an unknown method, a call before `connect`, one after `disconnect` and a connect twice. */
  readonly refused?: Outcome<{
    unknownMethod: Posted
    unknownDomain: Posted
    notConnected: Failure | 'returned'
    afterDisconnect: Failure | 'returned'
    connectTwice: Failure | 'returned'
    badMethod: Failure | 'returned'
    badCallback: Failure | 'returned'
    mainThread: Failure | 'returned'
  }>
  /** `url`, `close`, `waitForDebugger` and `open` on a page where no inspector is open. */
  readonly closed?: Outcome<{
    url: string
    close: string
    waitForDebugger: Failure | 'returned'
    openWithABadPort: Failure | 'returned'
    openRefused: Failure | 'returned'
    urlAfterwards: string
  }>
  /** The promise form of a session. */
  readonly promises?: Outcome<{
    value: unknown
    thrown: unknown
    unknown: Failure | 'resolved'
  }>

  /** Set when a step the page could not catch ended the run. */
  readonly error?: string
}

async function shape (): Promise<NonNullable<InspectorResults['shape']>> {
  return {
    exports: Object.keys(inspector).sort(),
    promisesExports: Object.keys(inspectorPromises).sort(),
    promisesSessionIsOwn: inspectorPromises.Session !== inspector.Session
  }
}

async function evaluate (): Promise<NonNullable<InspectorResults['evaluate']>> {
  const session = new inspector.Session()
  session.connect()
  const number = post(session, 'Runtime.evaluate', { expression: '1 + 2' })
  const string = post(session, 'Runtime.evaluate', { expression: '"a" + "b"' })
  const objectByValue = post(session, 'Runtime.evaluate', { expression: '({ a: 1, b: [true, null] })', returnByValue: true })
  const awaited = await new Promise<Posted>((resolve) => {
    session.post('Runtime.evaluate', { expression: 'Promise.resolve(5)', awaitPromise: true, returnByValue: true }, (error, answer) => {
      resolve({ called: 'later', error: error === null ? null : { name: error.name, code: (error as Error & { code?: string }).code, message: error.message }, result: answer })
    })
  })
  const notAwaited = (post(session, 'Runtime.evaluate', { expression: 'Promise.resolve(5)' }).result as { result: { type: unknown, subtype: unknown } }).result
  const thrown = post(session, 'Runtime.evaluate', { expression: 'throw "oops"' }).result as { result: unknown, exceptionDetails: { text: unknown, exception: { value: unknown }, lineNumber: unknown, columnNumber: unknown } }
  const syntax = post(session, 'Runtime.evaluate', { expression: '1 +' }).result as { exceptionDetails: { text: unknown, exception: { type: unknown } } }
  post(session, 'Runtime.evaluate', { expression: 'globalThis.orivonInspectorMarker = 41 + 1' })
  const sloppyGlobal = post(session, 'Runtime.evaluate', { expression: 'orivonInspectorMarker' })
  delete (globalThis as unknown as Record<string, unknown>).orivonInspectorMarker
  const where = post(session, 'Runtime.evaluate', { expression: '[typeof globalThis, this === globalThis].join()' }).result as { result: { value: string } }
  const usage = post(session, 'Runtime.getHeapUsage').result as { usedSize: unknown, totalSize: unknown }
  const enabled = post(session, 'Runtime.enable')
  const disabled = post(session, 'Runtime.disable')
  session.disconnect()
  return {
    number,
    string,
    objectByValue,
    awaited,
    notAwaited: { type: notAwaited.type, subtype: notAwaited.subtype },
    thrown: { text: thrown.exceptionDetails.text, valueThrown: thrown.exceptionDetails.exception.value, line: thrown.exceptionDetails.lineNumber, column: thrown.exceptionDetails.columnNumber, result: thrown.result },
    syntaxError: { text: syntax.exceptionDetails.text, type: syntax.exceptionDetails.exception.type },
    sloppyGlobal,
    indirect: { globalThisIsPage: where.result.value.startsWith('object'), thisIsGlobal: where.result.value.endsWith('true') },
    heapUsage: { usedSize: typeof usage.usedSize, totalSize: typeof usage.totalSize },
    enableAndDisable: [enabled, disabled]
  }
}

async function notifications (): Promise<NonNullable<InspectorResults['notifications']>> {
  const listening = new inspector.Session()
  const bystander = new inspector.Session()
  listening.connect()
  bystander.connect()
  const heard: Array<{ type: unknown, first: unknown }> = []
  let bystanderHeard = 0
  listening.on('Runtime.consoleAPICalled', (message) => {
    const params = (message as unknown as { params: { type: unknown, args: Array<{ value?: unknown }> } }).params
    heard.push({ type: params.type, first: params.args[0]?.value })
  })
  bystander.on('Runtime.consoleAPICalled', () => { bystanderHeard++ })
  inspector.console.log('before enable')
  const beforeEnable = heard.length
  post(listening, 'Runtime.enable')
  inspector.console.log('hello')
  inspector.console.warn('careful')
  inspector.console.error('failed')
  post(listening, 'Runtime.disable')
  inspector.console.log('after disable')
  const afterDisable = heard.length
  listening.disconnect()
  bystander.disconnect()
  return { heard, otherSessionHeard: bystanderHeard, afterDisable, beforeEnable }
}

async function refused (): Promise<NonNullable<InspectorResults['refused']>> {
  const session = new inspector.Session()
  const notConnected = failed(() => { session.post('Runtime.enable') })
  session.connect()
  const unknownMethod = post(session, 'Orivon.nothingByThatName')
  const unknownDomain = post(session, 'Debugger.setBreakpoint', {})
  const connectTwice = failed(() => { session.connect() })
  const badMethod = failed(() => { session.post(5 as unknown as string) })
  const badCallback = failed(() => { session.post('Runtime.enable', {}, 'x' as never) })
  const mainThread = failed(() => { session.connectToMainThread() })
  session.disconnect()
  const afterDisconnect = failed(() => { session.post('Runtime.enable') })
  return { unknownMethod, unknownDomain, notConnected, afterDisconnect, connectTwice, badMethod, badCallback, mainThread }
}

async function closed (): Promise<NonNullable<InspectorResults['closed']>> {
  const answers = {
    url: String(inspector.url()),
    close: String(inspector.close()),
    waitForDebugger: failed(() => { inspector.waitForDebugger() }),
    openWithABadPort: failed(() => { inspector.open(70000) }),
    openRefused: failed(() => { inspector.open(0, '127.0.0.1', false) }),
    urlAfterwards: String(inspector.url() === undefined ? undefined : 'a url')
  }
  inspector.close()
  return answers
}

async function promises (): Promise<NonNullable<InspectorResults['promises']>> {
  const session = new inspectorPromises.Session()
  session.connect()
  const value = await session.post('Runtime.evaluate', { expression: '6 * 7', returnByValue: true })
  const thrown = await session.post('Runtime.evaluate', { expression: 'throw "later"' }) as unknown as { exceptionDetails: { exception: { value: unknown } } }
  let unknown: Failure | 'resolved' = 'resolved'
  try {
    await session.post('Orivon.nothingByThatName')
  } catch (error) {
    const { name, code, message } = error as Error & { code?: string }
    unknown = { name, code, message }
  }
  session.disconnect()
  return { value: (value as unknown as { result: unknown }).result, thrown: thrown.exceptionDetails.exception.value, unknown }
}

publish<InspectorResults>(async () => ({
  // `closed` goes first: once a session has been connected, Node's `waitForDebugger` blocks for a client where it throws here.
  closed: await attempt(closed),
  shape: await attempt(shape),
  evaluate: await attempt(evaluate),
  notifications: await attempt(notifications),
  refused: await attempt(refused),
  promises: await attempt(promises)
}))
