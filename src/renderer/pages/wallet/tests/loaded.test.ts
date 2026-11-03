import { describe, expect, it } from 'vitest'
import { loaded } from '../views/loaded.js'
import type { PageContext } from '../types.js'

function page (): { ctx: () => PageContext, bump: () => void, repaints: () => number } {
  let version = 0
  let repaints = 0
  return {
    ctx: () => ({ version, repaint: () => { repaints += 1 } }) as unknown as PageContext,
    bump: () => { version += 1 },
    repaints: () => repaints
  }
}

const settled = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('what a view fetched', () => {
  it('fetches once for a count, shows nothing until it arrives, and draws again when it does', async () => {
    const view = page()
    let fetches = 0
    const held = loaded(async () => { fetches += 1; return await Promise.resolve(`answer ${String(fetches)}`) })
    expect(held.read(view.ctx())).toBeNull()
    expect(held.read(view.ctx())).toBeNull()
    expect(fetches).toBe(1)
    await settled()
    expect(view.repaints()).toBe(1)
    expect(held.read(view.ctx())).toBe('answer 1')
    expect(fetches).toBe(1)
  })

  it('fetches again for a newer count and shows the answer it holds meanwhile', async () => {
    const view = page()
    let fetches = 0
    const held = loaded(async () => { fetches += 1; return await Promise.resolve(`answer ${String(fetches)}`) })
    held.read(view.ctx())
    await settled()
    view.bump()
    expect(held.read(view.ctx())).toBe('answer 1')
    await settled()
    expect(held.read(view.ctx())).toBe('answer 2')
  })

  it('never lets an older fetch overwrite a newer one, and keeps what it holds for a reply that was not an answer', async () => {
    const view = page()
    const resolvers: Array<(value: string | null) => void> = []
    const held = loaded<string>(async () => await new Promise((resolve) => { resolvers.push(resolve) }))
    held.read(view.ctx())
    view.bump()
    held.read(view.ctx())
    resolvers[1]?.('new')
    await settled()
    resolvers[0]?.('old')
    await settled()
    expect(held.read(view.ctx())).toBe('new')
    view.bump()
    held.read(view.ctx())
    resolvers[2]?.(null)
    await settled()
    expect(held.read(view.ctx())).toBe('new')
  })

  it('fetches again after a refresh, keeping the answer it holds, and forgets it after a reset', async () => {
    const view = page()
    let fetches = 0
    const held = loaded(async () => { fetches += 1; return await Promise.resolve(fetches) })
    held.read(view.ctx())
    await settled()
    held.refresh()
    expect(held.read(view.ctx())).toBe(1)
    await settled()
    expect(fetches).toBe(2)
    held.reset()
    expect(held.read(view.ctx())).toBeNull()
  })
})
