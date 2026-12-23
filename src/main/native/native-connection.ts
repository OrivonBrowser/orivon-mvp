// One program while it runs: its lines, read one batch at a time (nothing is read ahead of the asker), a line written to it, and its end. However it
// ends, every process it started is ended with it.
import type { ChildProcess } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { fail } from '../../broker/errors.js'
import { DRAIN_MS, ERRORS_KEPT_CHARS, MAX_LINE_BYTES } from './limits.js'
import { killTree } from './process-kill.js'

export interface NativeEnd {
  /** The exit code, or null when the browser ended it. */
  readonly code: number | null
  /** The last of its error output. */
  readonly errors: string
}

export type NativeRead = { readonly lines: readonly string[] } | { readonly end: NativeEnd }

export interface NativeConnectionHandle {
  /** The next lines, waiting for at least one; `end` once they are all read and the program is gone. One read at a time. */
  read: () => Promise<NativeRead>
  send: (line: unknown) => Promise<void>
  /** Ends the program and everything it started, `graceMs` after the polite signal at most; resolves once it is gone. Called again, the shorter of the two waits holds. */
  close: (graceMs?: number) => Promise<void>
  /** Resolves when the program is gone, its output read. */
  readonly ended: Promise<NativeEnd>
  readonly running: () => boolean
}

export function connectionOf (child: ChildProcess, options: { readonly maxLineBytes?: number, readonly drainMs?: number } = {}): NativeConnectionHandle {
  const maxLine = options.maxLineBytes ?? MAX_LINE_BYTES
  const decoder = new StringDecoder('utf8')
  let ready: string[] = []
  let readyBytes = 0
  let part = ''
  let errors = ''
  let closedByUs = false
  let exited = false
  let end: NativeEnd | undefined
  let waiting: ((read: NativeRead) => void) | undefined
  let settle!: (end: NativeEnd) => void
  const ended = new Promise<NativeEnd>((resolve) => { settle = resolve })

  const deliver = (): void => {
    if (waiting === undefined) return
    if (ready.length > 0) {
      const lines = ready
      ready = []
      readyBytes = 0
      child.stdout?.resume()
      const answer = waiting
      waiting = undefined
      answer({ lines })
    } else if (end !== undefined) {
      const answer = waiting
      waiting = undefined
      answer({ end })
    }
  }

  const overlong = (): void => {
    part = ''
    errors = `${errors}\nOrivon ended the program: it printed a line longer than it may`.slice(-ERRORS_KEPT_CHARS)
    child.stdout?.destroy()
    closedByUs = true
    void killTree(child) // orivon:floating-ok -- killTree never rejects
  }

  const push = (line: string): void => {
    const text = line.endsWith('\r') ? line.slice(0, -1) : line
    ready.push(text)
    readyBytes += Buffer.byteLength(text)
  }

  child.stdout?.on('data', (chunk: Buffer) => {
    const pieces = (part + decoder.write(chunk)).split('\n')
    part = pieces.pop() ?? ''
    for (const piece of pieces) {
      if (Buffer.byteLength(piece) > maxLine) { overlong(); return }
      push(piece)
    }
    if (Buffer.byteLength(part) > maxLine) { overlong(); return }
    if (readyBytes > maxLine) child.stdout?.pause()
    deliver()
  })
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (text: string) => { errors = (errors + text).slice(-ERRORS_KEPT_CHARS) })
  // A program that ends while a line is being written makes the pipe fail: the send says so, and nothing else may.
  child.stdin?.on('error', () => undefined)

  const finish = (code: number | null): void => {
    if (end !== undefined) return
    part += decoder.end()
    if (part !== '') push(part)
    part = ''
    end = { code: closedByUs ? null : code, errors }
    settle(end)
    deliver()
  }

  child.once('exit', (code) => {
    exited = true
    // What it started and left behind is ended too, and its output is read for a moment longer: a process it left may hold the pipes open.
    void killTree(child) // orivon:floating-ok -- killTree never rejects
    const drain = setTimeout(() => { child.stdout?.destroy(); child.stderr?.destroy(); finish(code) }, options.drainMs ?? DRAIN_MS)
    child.once('close', () => { clearTimeout(drain); finish(code) })
    child.stdout?.resume()
  })
  child.once('error', () => { exited = true; finish(null) })

  return {
    read: async () => {
      if (waiting !== undefined) throw fail('invalid', 'the lines are already being read')
      return await new Promise<NativeRead>((resolve) => { waiting = resolve; deliver() })
    },
    send: async (line) => {
      if (typeof line !== 'string' || line.includes('\n') || line.includes('\r') || Buffer.byteLength(line) > maxLine) throw fail('invalid', 'a line is text of at most the line bound, with no line end')
      const stdin = child.stdin
      if (exited || closedByUs || stdin === null || !stdin.writable) throw fail('closed', 'the program is gone')
      await new Promise<void>((resolve, reject) => {
        stdin.write(`${line}\n`, (error) => { if (error === null || error === undefined) resolve(); else reject(fail('closed', 'the program is gone')) })
      })
    },
    close: async (graceMs) => {
      if (end !== undefined) return
      if (!exited) closedByUs = true
      await killTree(child, graceMs === undefined ? {} : { graceMs })
      await ended
    },
    ended,
    running: () => !exited && end === undefined
  }
}
