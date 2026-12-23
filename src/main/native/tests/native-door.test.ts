import { spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, readdirSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KILL_GRACE_MS, MAX_RUNNING, QUIT_GRACE_MS } from '../limits.js'
import { forgetNativeReading, nativeReading } from '../report.js'
import { alive, doorOf, eventually, fixture, readAll } from './support.js'
import type { Fixture } from './support.js'

const posix = process.platform !== 'win32'

describe.skipIf(!posix)('a door to the declared programs', () => {
  let fx: Fixture
  beforeEach(() => { fx = fixture({ ORIVON_KEPT: 'kept', ORIVON_DROPPED: 'dropped' }); forgetNativeReading() })
  afterEach(() => { fx.remove() })

  it('runs a declared command, exchanges lines, and ends the program on close', async () => {
    const { door } = doorOf(fx)
    const { id } = await door.connect({ program: 'fixture', command: 'echo' })
    await door.send(id, 'one')
    await door.send(id, 'two')
    const first = await door.read(id)
    expect('lines' in first && first.lines[0]).toBe('one')
    await door.close(id)
    await expect(door.send(id, 'three')).rejects.toMatchObject({ code: 'closed' })
  })

  it('passes each declared argument as written, with no shell between, and only the listed environment', async () => {
    const { door } = doorOf(fx)
    const { id } = await door.connect({ program: 'fixture', command: 'show' })
    const out = await readAll(door, id)
    expect(out.lines).toEqual(['a;b $(echo no) {word}', 'kept|'])
    expect(out.code).toBe(0)
  })

  it('starts in a private folder that is empty, and removes it once the program is gone', async () => {
    const { door } = doorOf(fx)
    const { id } = await door.connect({ program: 'fixture', command: 'where' })
    const out = await readAll(door, id)
    expect(out.lines[0]?.startsWith(join(realpathSync(fx.dir), 'work', 'run-')), out.lines[0]).toBe(true)
    expect(Number(out.lines[1])).toBe(0)
    expect(readdirSync(fx.workRoot)).toEqual([])
  })

  it('refuses what the declaration does not name, and takes no argument from the connect', async () => {
    const { door } = doorOf(fx)
    const ask = async (payload: unknown): Promise<unknown> => await door.connect(payload)
    for (const payload of [
      null,
      { program: 'other', command: 'echo' },
      { program: 'fixture', command: 'nope' },
      { program: 'fixture', command: 'constructor' },
      { program: 'fixture' }
    ]) await expect(ask(payload), JSON.stringify(payload)).rejects.toMatchObject({ code: 'invalid' })
    expect(existsSync(fx.workRoot) ? readdirSync(fx.workRoot) : []).toEqual([])
    const { id } = await door.connect({ program: 'fixture', command: 'show', slots: { word: 'x' }, args: ['-c', 'echo added'] })
    expect((await readAll(door, id)).lines).toEqual(['a;b $(echo no) {word}', 'kept|'])
  })

  it('starts nothing without the grant, or while the integration does not run', async () => {
    const held = doorOf(fx)
    held.state.granted = []
    await expect(held.door.connect({ program: 'fixture', command: 'echo' })).rejects.toMatchObject({ code: 'denied' })
    held.state.granted = ['fixture']
    held.state.runs = false
    await expect(held.door.connect({ program: 'fixture', command: 'echo' })).rejects.toMatchObject({ code: 'denied' })
  })

  it('judges the file at each start, through the link and never a remembered target', async () => {
    const good = join(fx.dir, 'good')
    copyFileSync('/bin/sh', good)
    chmodSync(good, 0o700)
    const script = join(fx.dir, 'script')
    writeFileSync(script, '#!/bin/sh\n', { mode: 0o700 })
    unlinkSync(fx.bin)
    symlinkSync(good, fx.bin)
    const { door } = doorOf(fx)
    const first = await door.connect({ program: 'fixture', command: 'echo' })
    await door.close(first.id)
    unlinkSync(fx.bin)
    symlinkSync(script, fx.bin)
    await expect(door.connect({ program: 'fixture', command: 'echo' })).rejects.toMatchObject({ code: 'unavailable', platformCode: 'not-native' })
    unlinkSync(fx.bin)
    symlinkSync(good, fx.bin)
    chmodSync(good, 0o722)
    await expect(door.connect({ program: 'fixture', command: 'echo' })).rejects.toMatchObject({ platformCode: 'writable-by-others' })
  })

  it('says why each start was refused in the report, with no path and no argument', async () => {
    const { door, logs } = doorOf(fx, { file: 'orivon-absent', refuseWhile: [] })
    await expect(door.connect({ program: 'fixture', command: 'echo' })).rejects.toMatchObject({ platformCode: 'not-found' })
    expect(nativeReading()).toEqual([{ program: 'fixture', running: 0, refused: 'not-found' }])
    expect(logs.join('\n')).not.toContain(fx.dir)
  })

  it('refuses while something the declaration names is there', async () => {
    const marker = join(fx.dir, 'policy')
    writeFileSync(marker, '')
    const { door } = doorOf(fx, { refuseWhile: [join(fx.dir, 'absent'), marker] })
    await expect(door.connect({ program: 'fixture', command: 'echo' })).rejects.toMatchObject({ code: 'unavailable', platformCode: 'refused-here' })
    unlinkSync(marker)
    await expect(door.connect({ program: 'fixture', command: 'echo' })).resolves.toHaveProperty('id')
    await door.closeAll()
  })

  it('reports a program that is running, then not', async () => {
    const { door } = doorOf(fx)
    const { id } = await door.connect({ program: 'fixture', command: 'echo' })
    expect(nativeReading()).toEqual([{ program: 'fixture', running: 1 }])
    await door.close(id)
    expect(nativeReading()).toEqual([{ program: 'fixture', running: 0 }])
  })

  it('tells the exit code and the end of the error output', async () => {
    const { door } = doorOf(fx)
    const { id } = await door.connect({ program: 'fixture', command: 'fail' })
    expect(await door.wait(id)).toEqual({ code: 3, errors: 'bad\n' })
  })

  const started = async (held: ReturnType<typeof doorOf>): Promise<{ id: string, child: number }> => {
    const { id } = await held.door.connect({ program: 'fixture', command: 'tree' })
    const read = await held.door.read(id)
    const child = Number('lines' in read ? read.lines[0] : NaN)
    expect(alive(child)).toBe(true)
    return { id, child }
  }

  it.each([
    ['close', async (held: ReturnType<typeof doorOf>, id: string) => { await held.door.close(id) }],
    ['the host ending', async (held: ReturnType<typeof doorOf>) => { await held.door.closeAll() }],
    ['the grant being taken back', async (held: ReturnType<typeof doorOf>) => { held.state.granted = []; await held.door.recheck() }],
    ['the integration being switched off', async (held: ReturnType<typeof doorOf>) => { held.state.runs = false; await held.door.recheck() }],
    ['the declaration changing', async (held: ReturnType<typeof doorOf>) => { held.state.programs = [{ ...held.state.programs[0]!, env: [] }]; await held.door.recheck() }]
  ])('ends the whole process tree on %s', async (_why, end) => {
    const held = doorOf(fx)
    const { id, child } = await started(held)
    await end(held, id)
    expect(await eventually(() => !alive(child))).toBe(true)
  })

  it('ends what a program left behind when it exits by itself', async () => {
    const { door } = doorOf(fx)
    const { id } = await door.connect({ program: 'fixture', command: 'leave' })
    const read = await door.read(id)
    const child = Number('lines' in read ? read.lines[0] : NaN)
    expect(await eventually(() => !alive(child))).toBe(true)
  })

  it.runIf(process.platform === 'linux')('takes a program that ended and was not collected yet as ended', async () => {
    // The shell becomes a program that collects no child, so the one that exits stays in the process table.
    const parent = spawn('/bin/sh', ['-c', 'sleep 0 & echo $!; exec sleep 30'], { stdio: ['ignore', 'pipe', 'ignore'] })
    try {
      const pid = await new Promise<number>((resolve) => { parent.stdout.once('data', (data) => { resolve(Number(String(data).trim())) }) })
      expect(await eventually(() => !alive(pid))).toBe(true)
      expect(alive(parent.pid!)).toBe(true)
    } finally {
      parent.kill('SIGKILL')
    }
  })

  const deaf = async (held: ReturnType<typeof doorOf>): Promise<number> => {
    const { id } = await held.door.connect({ program: 'fixture', command: 'deaf' })
    const read = await held.door.read(id)
    return Number('lines' in read ? read.lines[0] : NaN)
  }

  /** How long `work` took, in milliseconds. */
  const lasted = async (work: () => Promise<void>): Promise<number> => {
    const from = performance.now()
    await work()
    return performance.now() - from
  }

  it('has ended a program that ignores the polite signal, its children too, within the short wait of a quit', async () => {
    const held = doorOf(fx)
    const child = await deaf(held)
    expect(await lasted(async () => { await held.door.closeAll(QUIT_GRACE_MS) })).toBeLessThan(KILL_GRACE_MS / 2)
    expect(await eventually(() => !alive(child), 500)).toBe(true)
  })

  it('does not wait out the longer grace of a program that was already being ended when the quit came', async () => {
    const held = doorOf(fx)
    const child = await deaf(held)
    held.state.granted = []
    const revoked = held.door.recheck()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await lasted(async () => { await held.door.closeAll(QUIT_GRACE_MS) })).toBeLessThan(KILL_GRACE_MS / 2)
    expect(await eventually(() => !alive(child), 500)).toBe(true)
    await revoked
  })

  it('starts nothing when it was shut while the grant was read a last time before the start', async () => {
    const held = doorOf(fx)
    let reads = 0
    let answer = (): void => {}
    let reached = (): void => {}
    const last = new Promise<void>((resolve) => { reached = resolve })
    const waiting = new Promise<void>((resolve) => { answer = resolve })
    Object.defineProperty(held.state, 'grantWait', { get: () => { if ((reads += 1) !== 2) return undefined; reached(); return waiting } })
    const asked = expect(held.door.connect({ program: 'fixture', command: 'deaf' })).rejects.toMatchObject({ code: 'denied' })
    await last
    await held.door.closeAll(QUIT_GRACE_MS)
    answer()
    await asked
    expect(held.logs).toEqual([])
    expect(existsSync(fx.workRoot)).toBe(false)
  })

  it('runs a few programs at once and refuses one more, however they are asked for, until one has ended', async () => {
    const held = doorOf(fx)
    const echo = { program: 'fixture', command: 'echo' }
    const asked = await Promise.allSettled(Array.from({ length: MAX_RUNNING + 2 }, async () => await held.door.connect(echo)))
    const ids = asked.flatMap((each) => each.status === 'fulfilled' ? [each.value.id] : [])
    expect(ids).toHaveLength(MAX_RUNNING)
    expect(asked.flatMap((each) => each.status === 'rejected' ? [each.reason] : [])).toEqual([expect.objectContaining({ code: 'limit' }), expect.objectContaining({ code: 'limit' })])
    expect(nativeReading()).toEqual([{ program: 'fixture', running: MAX_RUNNING, refused: 'limit' }])
    await expect(held.door.connect(echo)).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining(String(MAX_RUNNING)) })
    await held.door.close(ids[0])
    await expect(held.door.connect(echo)).resolves.toHaveProperty('id')
    await held.door.closeAll()
  })

  it('counts neither a program that ended by itself, its lines unread, nor a start that was refused', async () => {
    const held = doorOf(fx)
    for (let at = 0; at < MAX_RUNNING; at += 1) {
      const { id } = await held.door.connect({ program: 'fixture', command: 'fail' })
      await held.door.wait(id)
    }
    held.state.granted = []
    for (let at = 0; at < MAX_RUNNING; at += 1) await expect(held.door.connect({ program: 'fixture', command: 'echo' })).rejects.toMatchObject({ code: 'denied' })
    held.state.granted = ['fixture']
    await expect(held.door.connect({ program: 'fixture', command: 'echo' })).resolves.toHaveProperty('id')
    await held.door.closeAll()
  })

  it('takes no new program once it is shut', async () => {
    const { door } = doorOf(fx)
    await door.closeAll()
    await expect(door.connect({ program: 'fixture', command: 'echo' })).rejects.toMatchObject({ code: 'denied' })
  })

})
