import { afterEach, describe, expect, it } from 'vitest'
import { setTabTunnelSource, tabKindShowing } from '../../../route/tab-tunnel.js'
import { roadForPage } from '../page-road.js'
import type { PageRoadDeps } from '../page-road.js'

const SITE = 'https://reader.example'
const PAGES: Record<number, string> = { 7: 'socks5', 8: 't-0123456789abcdef', 9: 'own' }

function road (): { deps: PageRoadDeps, sent: Array<readonly [string, string | undefined]> } {
  const sent: Array<readonly [string, string | undefined]> = []
  return {
    sent,
    deps: {
      wayOf: (sender) => PAGES[sender]!,
      routeOf: (origin) => origin !== undefined && tabKindShowing(origin) !== undefined ? 'tunnel' : 'ordinary',
      sendBy: (origin) => async () => { sent.push(['by the site\'s route', origin === undefined ? undefined : tabKindShowing(origin)]); return new Response('') },
      sendIn: (tunnel) => async () => { sent.push(['in the profile of', tunnel]); return new Response('') }
    }
  }
}
afterEach(() => { setTabTunnelSource(undefined) })
const shown = (tunnel: string | undefined): void => {
  setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: () => undefined, isInTab: () => true, kindShowing: () => tunnel, choiceShowing: () => tunnel })
}

describe('the road of a page read for a page', () => {
  it('is the tunnel of the page the call began in, though a direct tab shows its website', async () => {
    const { deps, sent } = road()
    for (const [sender, tunnel] of [[7, 'socks5'], [8, 't-0123456789abcdef']] as const) {
      const { routeOf, sendBy } = roadForPage(deps, sender)
      expect(routeOf(SITE)).toBe('tunnel')
      await sendBy(SITE)('https://read.example/')
      expect(sent.at(-1)).toEqual(['in the profile of', tunnel])
    }
  })

  it('is the website\'s own for a page in no tunnel, though another tab shows it through one, and what the tabs show when no page began it', async () => {
    shown('socks5')
    const { deps, sent } = road()
    expect(roadForPage(deps, 9).routeOf(SITE)).toBe('ordinary')
    await roadForPage(deps, 9).sendBy(SITE)('https://read.example/')
    expect(roadForPage(deps, undefined).routeOf(SITE)).toBe('tunnel')
    await roadForPage(deps, undefined).sendBy(SITE)('https://read.example/')
    expect(sent).toEqual([['by the site\'s route', undefined], ['by the site\'s route', 'socks5']])
  })
})
