import type { ChildProcess } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { killTree } from '../process-kill.js'
import { startProgram } from '../start-program.js'
import { alive, eventually } from './support.js'

/** A shell that starts a child, both deaf to the polite signal, and prints the child's id. */
async function deaf (): Promise<{ shell: ChildProcess, child: number }> {
  const shell = startProgram('/bin/sh', ['-c', 'trap "" TERM; sleep 300 & echo $!; wait; sleep 300'], { env: { PATH: '/usr/bin:/bin' }, cwd: '/' })
  const child = await new Promise<number>((resolve) => { shell.stdout?.once('data', (chunk: Buffer) => { resolve(Number(chunk.toString().trim())) }) })
  return { shell, child }
}

describe.skipIf(process.platform === 'win32')('ending a program that ignores the polite signal', () => {
  it('makes it stop, with every process it started, once the grace is over and not before', async () => {
    const { shell, child } = await deaf()
    const ended = killTree(shell, { graceMs: 400 })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect([shell.signalCode, alive(child)]).toEqual([null, true])
    await ended
    expect(shell.signalCode).toBe('SIGKILL')
    expect(await eventually(() => !alive(child))).toBe(true)
  })
})

describe('ending a program on Windows', () => {
  it('asks the system\'s own tool to end the whole tree', async () => {
    const asked: Array<{ file: string, args: readonly string[], shell: unknown }> = []
    const child = { pid: 4321, exitCode: null, signalCode: null, once: (_event: string, then: () => void) => { setTimeout(then, 0) } } as unknown as ChildProcess
    await killTree(child, { platform: 'win32', start: (file, args, options) => { asked.push({ file, args, shell: options.shell }) } })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.file).toMatch(/System32.taskkill\.exe$/)
    expect(asked[0]).toMatchObject({ args: ['/PID', '4321', '/T', '/F'], shell: false })
  })
})
