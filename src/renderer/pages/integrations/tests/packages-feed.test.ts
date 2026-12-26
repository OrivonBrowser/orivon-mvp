import { describe, expect, it, vi } from 'vitest'
import { PackagesFeed } from '../packages-feed.js'
import type { PackageCard } from '../types.js'

const card = (name: string, extra: Partial<PackageCard> = {}): PackageCard => ({ name, title: name, builtIn: false, verified: false, hasGui: false, members: [], ...extra })
const PNG = 'data:image/png;base64,AAAA'

describe('PackagesFeed', () => {
  it('reads the cards without their pictures, once, until the registry changes', async () => {
    const ask = vi.fn(async () => ({ ok: true, packages: [card('a')] }))
    const feed = new PackagesFeed(ask)
    expect(await feed.refresh()).toBe(true)
    expect(ask).toHaveBeenCalledExactlyOnceWith('packages', { pictures: false })
    expect(feed.cards.map((each) => each.name)).toEqual(['a'])
    expect(feed.available).toBe(true)
    expect(await feed.refresh()).toBe(false)
    expect(ask).toHaveBeenCalledTimes(1)
    feed.invalidate()
    expect(await feed.refresh()).toBe(false)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('says a read changed what is drawn only when the cards or their icons did', async () => {
    let packages = [card('a')]
    const feed = new PackagesFeed(async () => ({ ok: true, packages }))
    await feed.refresh()
    feed.invalidate()
    packages = [card('a'), card('b')]
    expect(await feed.refresh()).toBe(true)
    expect(feed.cards).toHaveLength(2)
  })

  it('says when a read changed nothing but the Web3 marks of the cards, and not when anything else came with them', async () => {
    let packages = [card('a'), card('b')]
    const feed = new PackagesFeed(async () => ({ ok: true, packages }))
    expect(await feed.refresh()).toBe(true)
    expect(feed.marksOnly).toBe(false)
    feed.invalidate()
    packages = [{ ...card('a'), levelMark: { level: 4, by: 'Attila' } }, card('b')]
    expect(await feed.refresh()).toBe(true)
    expect(feed.marksOnly).toBe(true)
    feed.invalidate()
    packages = [{ ...card('a'), levelMark: { level: 2, by: 'Attila' } }, { ...card('b'), levelMark: { level: null, why: 'asking' } }]
    expect(await feed.refresh()).toBe(true)
    expect(feed.marksOnly).toBe(true)
    feed.invalidate()
    packages = [{ ...card('a'), levelMark: { level: 1, by: 'Attila' } }, { ...card('b'), summary: 'new words' }]
    expect(await feed.refresh()).toBe(true)
    expect(feed.marksOnly).toBe(false)
    feed.invalidate()
    expect(await feed.refresh()).toBe(false)
    expect(feed.marksOnly).toBe(false)
  })

  it('says a mark that landed on one integration of a package is a change of marks only', async () => {
    const withMark = (levelMark?: { level: 4, by: string }): PackageCard => ({ ...card('a'), members: [{ type: 'network-node', name: 'Node', entry: 'n', ...(levelMark === undefined ? {} : { levelMark }) }] })
    let packages = [withMark()]
    const feed = new PackagesFeed(async () => ({ ok: true, packages }))
    await feed.refresh()
    feed.invalidate()
    packages = [withMark({ level: 4, by: 'Attila' })]
    expect(await feed.refresh()).toBe(true)
    expect(feed.marksOnly).toBe(true)
  })

  it('shares one read between callers that ask at once', async () => {
    const ask = vi.fn(async () => ({ ok: true, packages: [] }))
    const feed = new PackagesFeed(ask)
    const [first, second] = await Promise.all([feed.refresh(), feed.refresh()])
    expect([first, second]).toEqual([true, true])
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('keeps a card it can read and drops one it cannot', async () => {
    const feed = new PackagesFeed(async () => ({ ok: true, packages: [card('a'), { name: 5 }, null, 'x', { ...card('b'), members: 'none' }] }))
    await feed.refresh()
    expect(feed.cards.map((each) => each.name)).toEqual(['a'])
  })

  it('draws no card when main says it cannot, and no icon that is not a vetted data address', async () => {
    const unavailable = new PackagesFeed(async () => ({ ok: false, reason: 'unavailable' }))
    await unavailable.refresh()
    expect([unavailable.available, unavailable.cards]).toEqual([false, []])
    const icons = new PackagesFeed(async () => ({ ok: true, packages: [], icons: { 'x#1': PNG, 'x#2': 'https://evil.example/a.png', 'x#3': 'data:text/html;base64,AAAA' } }))
    await icons.refresh()
    expect(icons.icons).toEqual({ 'x#1': PNG })
  })

  it('keeps what it had when main cannot be asked, and asks again next time', async () => {
    let fails = false
    const ask = vi.fn(async () => { if (fails) throw new Error('gone'); return { ok: true, packages: [card('a')] } })
    const feed = new PackagesFeed(ask)
    await feed.refresh()
    feed.invalidate()
    fails = true
    expect(await feed.refresh()).toBe(false)
    expect(feed.cards).toHaveLength(1)
    fails = false
    expect(await feed.refresh()).toBe(false)
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('reads once more for a change made while the read it joins was under way', async () => {
    const answers: Array<() => void> = []
    const ask = vi.fn(async () => await new Promise<unknown>((resolve) => { answers.push(() => { resolve({ ok: true, packages: [] }) }) }))
    const feed = new PackagesFeed(ask)
    const first = feed.refresh()
    feed.invalidate()
    const second = feed.refresh()
    answers[0]?.()
    await vi.waitFor(() => { expect(ask).toHaveBeenCalledTimes(2) })
    answers[1]?.()
    await Promise.all([first, second])
    expect(ask).toHaveBeenCalledTimes(2)
  })

  describe('pictures', () => {
    const named = card('com.example.a', { hasPicture: true })

    it('asks for a picture once, by name, and keeps it', async () => {
      const ask = vi.fn(async (type: string) => type === 'packages' ? { ok: true, packages: [named] } : { ok: true, picture: PNG })
      const feed = new PackagesFeed(ask)
      await feed.refresh()
      expect(feed.pictureOf('com.example.a')).toBeUndefined()
      expect(await feed.loadPicture(named)).toBe(true)
      expect(feed.pictureOf('com.example.a')).toBe(PNG)
      expect(await feed.loadPicture(named)).toBe(false)
      expect(ask.mock.calls.filter(([type]) => type === 'packagePicture')).toEqual([['packagePicture', { name: 'com.example.a' }]])
    })

    it('shares one request between two cards that come into view at once', async () => {
      const ask = vi.fn(async () => ({ ok: true, picture: PNG }))
      const feed = new PackagesFeed(ask)
      expect(await Promise.all([feed.loadPicture(named), feed.loadPicture(named)])).toEqual([true, true])
      expect(ask).toHaveBeenCalledTimes(1)
    })

    it('does not ask for a package that names none, and does not ask again for one that has none', async () => {
      const ask = vi.fn(async () => ({ ok: true }))
      const feed = new PackagesFeed(ask)
      expect(await feed.loadPicture(card('b'))).toBe(false)
      expect(ask).not.toHaveBeenCalled()
      expect(await feed.loadPicture(named)).toBe(false)
      expect(await feed.loadPicture(named)).toBe(false)
      expect(ask).toHaveBeenCalledTimes(1)
    })

    it('draws only a picture that is the shape main vets', async () => {
      const feed = new PackagesFeed(async () => ({ ok: true, picture: 'https://evil.example/a.png' }))
      expect(await feed.loadPicture(named)).toBe(false)
      expect(feed.pictureOf('com.example.a')).toBeUndefined()
    })

    it('asks again when a failure kept it from the first time, never after an answer', async () => {
      let fails = true
      const ask = vi.fn(async () => { if (fails) throw new Error('gone'); return { ok: true, picture: PNG } })
      const feed = new PackagesFeed(ask)
      expect(await feed.loadPicture(named)).toBe(false)
      fails = false
      expect(await feed.loadPicture(named)).toBe(true)
    })

    it('forgets the picture of a package whose card changed, and of one that is gone', async () => {
      let packages = [named, card('other', { hasPicture: true })]
      const ask = vi.fn(async (type: string) => type === 'packages' ? { ok: true, packages } : { ok: true, picture: PNG })
      const feed = new PackagesFeed(ask)
      await feed.refresh()
      await feed.loadPicture(named)
      await feed.loadPicture(packages[1] as PackageCard)
      feed.invalidate()
      packages = [{ ...named, summary: 'new words' }]
      await feed.refresh()
      expect(feed.pictureOf('com.example.a')).toBeUndefined()
      expect(feed.pictureOf('other')).toBeUndefined()
    })

    it('keeps the picture of a package whose Web3 mark changed: a verdict is no new picture', async () => {
      let packages = [named]
      const ask = vi.fn(async (type: string) => type === 'packages' ? { ok: true, packages } : { ok: true, picture: PNG })
      const feed = new PackagesFeed(ask)
      await feed.refresh()
      await feed.loadPicture(named)
      feed.invalidate()
      packages = [{ ...named, levelMark: { level: 3, by: 'Attila' } }]
      await feed.refresh()
      expect(feed.pictureOf('com.example.a')).toBe(PNG)
    })

    it('keeps the picture of a package whose card did not change', async () => {
      const ask = vi.fn(async (type: string) => type === 'packages' ? { ok: true, packages: [named] } : { ok: true, picture: PNG })
      const feed = new PackagesFeed(ask)
      await feed.refresh()
      await feed.loadPicture(named)
      feed.invalidate()
      await feed.refresh()
      expect(feed.pictureOf('com.example.a')).toBe(PNG)
    })
  })
})
