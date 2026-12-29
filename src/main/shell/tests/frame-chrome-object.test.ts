import { beforeEach, describe, expect, it, vi } from 'vitest'

const frames = vi.hoisted(() => ({ run: [] as Array<{ id: string, script: string }>, gone: false, fails: false }))
vi.mock('electron', () => ({
  webFrameMain: {
    fromId: (processId: number, routingId: number) => frames.gone
      ? undefined
      : { executeJavaScript: async (script: string) => { frames.run.push({ id: `${String(processId)}/${String(routingId)}`, script }); if (frames.fails) throw new Error('the frame runs no script') } }
  }
}))

const { giveFramesChromeObject } = await import('../frame-chrome-object.js')

type Navigated = (event: unknown, url: string, code: number, status: string, isMainFrame: boolean, processId: number, routingId: number) => void
let navigated: Navigated

const commit = (url: string, isMainFrame = false): void => { navigated({}, url, 200, 'OK', isMainFrame, 7, 3) }

beforeEach(() => {
  frames.run.length = 0
  frames.gone = false
  frames.fails = false
  giveFramesChromeObject({ on: ((name: string, listener: Navigated) => { expect(name).toBe('did-frame-navigate'); navigated = listener }) as never })
})

describe('giveFramesChromeObject', () => {
  it.each(['https://player.test/embed/1', 'http://127.0.0.1:8080/frame', 'about:srcdoc', 'blob:https://a.test/1', 'data:text/html,x'])('gives a frame at %s the members when its document commits', (url) => {
    commit(url)
    expect(frames.run.map((one) => one.id)).toEqual(['7/3'])
    expect(frames.run[0]?.script).toMatch(/^\(function installChromeObject ?\(\)[\s\S]*\)\(\)$/)
  })

  it('leaves the top frame to the preload, which is there before the page\'s first script', () => {
    commit('https://site.test/', true)
    expect(frames.run).toEqual([])
  })

  it.each(['chrome-extension://abcdef/panel.html', 'orivon://settings/', 'https://accounts.google.com/signin', 'https://accounts.youtube.com/x', 'not an address'])('leaves a frame at %s as it is', (url) => {
    commit(url)
    expect(frames.run).toEqual([])
  })

  it('does nothing about a frame that is already gone', () => {
    frames.gone = true
    expect(() => { commit('https://player.test/') }).not.toThrow()
  })

  it('lets a frame that runs no script go without them, with no unhandled rejection', async () => {
    frames.fails = true
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    commit('https://player.test/')
    await new Promise((resolve) => { setImmediate(resolve) })
    process.off('unhandledRejection', unhandled)
    expect(frames.run).toHaveLength(1)
    expect(unhandled).not.toHaveBeenCalled()
  })
})
