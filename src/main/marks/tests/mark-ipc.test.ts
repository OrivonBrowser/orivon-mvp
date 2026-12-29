import { describe, expect, it, vi } from 'vitest'
import type { IpcMainEvent, WebContents } from 'electron'
import { MARK_FEED_CHANNEL, MARK_WATCH_CHANNEL } from '../../channels.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { createLimiter, installMarkWatchIpc, MESSAGES_PER_SECOND, sendToFrame } from '../mark-ipc.js'
import type { MarkSender } from '../mark-ipc.js'

interface Rig {
  send: (payload: unknown, over?: { frame?: unknown, sender?: unknown }) => void
  seen: Array<{ kind: string, sender: MarkSender, args: unknown[] }>
  remove: () => void
  registered: () => number
}

function rig (allow?: (key: number) => boolean): Rig {
  const window = { name: 'window' } as unknown as ShellWindow
  const mainFrame = { url: 'https://site.example/shop?x=1', origin: 'https://site.example' }
  const sender = { id: 7, mainFrame }
  const listeners = new Set<(event: IpcMainEvent, payload: unknown) => void>()
  const ipc = {
    on: (channel: string, listener: (event: IpcMainEvent, payload: unknown) => void) => { expect(channel).toBe(MARK_WATCH_CHANNEL); listeners.add(listener) },
    removeListener: (_channel: string, listener: (event: IpcMainEvent, payload: unknown) => void) => { listeners.delete(listener) }
  }
  const windows = { findTab: (contents: unknown) => contents === sender ? { window, tabId: 't1' } : null }
  const seen: Rig['seen'] = []
  const record = (kind: string) => (from: MarkSender, ...args: unknown[]) => { seen.push({ kind, sender: from, args }) }
  const remove = installMarkWatchIpc(ipc, windows, { hello: record('hello'), subjects: record('subjects'), press: record('press') }, allow)
  return {
    seen,
    remove,
    registered: () => listeners.size,
    send: (payload, over = {}) => {
      const frame = 'frame' in over ? over.frame : mainFrame
      const from = 'sender' in over ? over.sender : sender
      for (const listener of listeners) listener({ sender: from, senderFrame: frame } as unknown as IpcMainEvent, payload)
    }
  }
}

describe('installMarkWatchIpc', () => {
  it('delivers a message from the top frame of a tab, with the origin read from the frame, never from the message', () => {
    const { send, seen } = rig()
    send({ type: 'hello', origin: 'https://evil.example' })
    send({ type: 'subjects', doc: 'd1', items: [{ slot: 0, v: 1, of: 'ipfs://a', size: 'm', origin: 'https://evil.example' }] })
    send({ type: 'press', doc: 'd1', slot: 2 })
    expect(seen.map((entry) => entry.kind)).toEqual(['hello', 'subjects', 'press'])
    expect(seen[1]?.args).toEqual(['d1', [{ slot: 0, v: 1, of: 'ipfs://a', size: 'm' }]])
    expect(seen[2]?.args).toEqual(['d1', 2])
    for (const entry of seen) expect(entry.sender).toMatchObject({ tabId: 't1', origin: 'https://site.example' })
  })

  it('ignores a sender that is not a tab of a shell window, a subframe and a message with no frame', () => {
    const { send, seen } = rig()
    const other = { id: 9, mainFrame: { url: 'https://site.example/', origin: 'https://site.example' } }
    send({ type: 'hello' }, { sender: other, frame: other.mainFrame })
    send({ type: 'hello' }, { frame: { url: 'https://site.example/shop', origin: 'https://site.example' } })
    send({ type: 'hello' }, { frame: null })
    expect(seen).toEqual([])
  })

  it('ignores a top frame that is not http or https', () => {
    for (const url of ['file:///etc/passwd', 'orivon://settings/', 'chrome-extension://abc/page.html', 'about:blank', 'data:text/html,x', '']) {
      const frame = { url }
      const tab = { id: 1, mainFrame: frame }
      const seen: string[] = []
      let listener: ((event: IpcMainEvent, payload: unknown) => void) | undefined
      installMarkWatchIpc({ on: (_c, fn) => { listener = fn }, removeListener: () => undefined }, { findTab: () => ({ window: {} as ShellWindow, tabId: 't' }) }, { hello: () => { seen.push(url) }, subjects: () => undefined, press: () => undefined })
      listener?.({ sender: tab, senderFrame: frame } as unknown as IpcMainEvent, { type: 'hello' })
      expect(seen, url).toEqual([])
    }
  })

  it('ignores a sandboxed document at a site\'s address, and sends it nothing', () => {
    const frame = { url: 'https://site.example/upload.html', origin: 'null', send: vi.fn() }
    const tab = { id: 1, mainFrame: frame, isDestroyed: () => false }
    const seen: unknown[] = []
    let listener: ((event: IpcMainEvent, payload: unknown) => void) | undefined
    installMarkWatchIpc({ on: (_c, fn) => { listener = fn }, removeListener: () => undefined }, { findTab: () => ({ window: {} as ShellWindow, tabId: 't' }) }, { hello: (from) => { seen.push(from) }, subjects: () => undefined, press: () => undefined })
    listener?.({ sender: tab, senderFrame: frame } as unknown as IpcMainEvent, { type: 'hello' })
    expect(seen).toEqual([])
    expect(sendToFrame(tab as unknown as WebContents, 'https://site.example', { type: 'config', doc: 'd' })).toBe(false)
    expect(frame.send).not.toHaveBeenCalled()
  })

  it('drops anything the wire does not allow', () => {
    const { send, seen } = rig()
    const tooLong = 'x'.repeat(2050)
    for (const payload of [null, 'hello', {}, { type: 'nope' }, { type: 'subjects', doc: 'd', items: [{ slot: -1, v: 1, of: 'a', size: 'm' }] },
      { type: 'subjects', doc: 'd', items: [{ slot: 0, v: 1, of: tooLong, size: 'm' }] }, { type: 'subjects', doc: 'd', items: [{ slot: 0, v: 1, of: 'a', size: 'xl' }] },
      { type: 'subjects', items: [] }, { type: 'press', doc: 'd', slot: 99999 }, { type: 'press', doc: '', slot: 1 }]) send(payload)
    expect(seen).toEqual([])
  })

  it('lets a flood of messages use up its allowance but never the hello that turns the watcher on', () => {
    const { send, seen } = rig(createLimiter(MESSAGES_PER_SECOND, 1000, () => 0))
    for (let message = 0; message < MESSAGES_PER_SECOND + 10; message += 1) send({ type: 'press', doc: 'd', slot: 1 })
    send({ type: 'hello' })
    expect(seen.filter((entry) => entry.kind === 'press')).toHaveLength(MESSAGES_PER_SECOND)
    expect(seen.at(-1)?.kind).toBe('hello')
  })

  it('stops listening when removed', () => {
    const { remove, registered } = rig()
    expect(registered()).toBe(1)
    remove()
    expect(registered()).toBe(0)
  })
})

describe('createLimiter', () => {
  it('lets a key through up to the limit in a window, and again in the next', () => {
    let now = 0
    const allow = createLimiter(2, 1000, () => now)
    expect([allow(1), allow(1), allow(1), allow(2)]).toEqual([true, true, false, true])
    now = 1000
    expect(allow(1)).toBe(true)
  })
})

describe('sendToFrame', () => {
  const contentsAt = (url: string, destroyed = false) => {
    const send = vi.fn()
    return { send, contents: { isDestroyed: () => destroyed, mainFrame: { url, origin: new URL(url).origin, send } } as unknown as WebContents }
  }

  it('sends to the top frame only while it is still at the origin', () => {
    const here = contentsAt('https://site.example/shop')
    expect(sendToFrame(here.contents, 'https://site.example', { type: 'pulse', doc: 'd' })).toBe(true)
    expect(here.send).toHaveBeenCalledWith(MARK_FEED_CHANNEL, { type: 'pulse', doc: 'd' })
    const moved = contentsAt('https://other.example/')
    expect(sendToFrame(moved.contents, 'https://site.example', { type: 'pulse', doc: 'd' })).toBe(false)
    expect(moved.send).not.toHaveBeenCalled()
  })

  it('sends nothing to a destroyed tab, and a frame that throws is a refusal', () => {
    const gone = contentsAt('https://site.example/', true)
    expect(sendToFrame(gone.contents, 'https://site.example', { type: 'pulse', doc: 'd' })).toBe(false)
    const broken = { isDestroyed: () => false, get mainFrame (): never { throw new Error('torn down') } } as unknown as WebContents
    expect(sendToFrame(broken, 'https://site.example', { type: 'pulse', doc: 'd' })).toBe(false)
  })
})
