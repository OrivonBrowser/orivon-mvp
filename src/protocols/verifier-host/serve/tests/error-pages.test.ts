import { describe, expect, it } from 'vitest'
import { CUT_SHORT_PAGE, reloadSeconds, renderCutShortPage, renderErrorPage, renderProxyAsksPage } from '../error-pages.js'

describe('the error page', () => {
  it('offers the gateways with the link it was given, and says what they would see and that nothing was sent', () => {
    const { html } = renderErrorPage('unavailable', 'ipfs://abc', 'the node is off', { href: '/.orivon/load-through-gateways?token=t&to=%2F', tunnelled: false })
    expect(html).toContain('id="load-through-gateways" href="/.orivon/load-through-gateways?token=t&#38;to=%2F"')
    expect(html).toContain('Load through public gateways')
    expect(html).toContain("this computer&#39;s address")
    expect(html).toContain('Nothing has been sent to any gateway')
    expect(html).toContain('Settings under Web3')
  })

  it('names the tunnel\'s exit instead of this computer for a website in the tunnel', () => {
    const { html } = renderErrorPage('unavailable', 'x', 'd', { href: '/.orivon/load-through-gateways', tunnelled: true })
    expect(html).toContain("the tunnel&#39;s exit address")
    expect(html).not.toContain("this computer&#39;s address")
  })

  it('offers nothing when it was not asked to', () => {
    expect(renderErrorPage('unavailable', 'x', 'd').html).not.toContain('Load through public gateways')
  })
})

describe('an error page for a failure that passes by itself', () => {
  it('loads again by itself, with no script, says so and keeps Try again', () => {
    const { html } = renderErrorPage('not-synced', 'https://a.eth', 'syncing', undefined, 4)
    expect(html).toContain('<meta http-equiv="refresh" content="4">')
    expect(html).toContain('This page opens by itself as soon as it can.')
    expect(html).toContain('Try again')
    expect(html).not.toContain('<script')
  })

  it('never loads again when no time was given, or when the failure will not pass', () => {
    expect(renderErrorPage('not-synced', 'x', 'd').html).not.toContain('refresh')
    expect(renderErrorPage('unverifiable', 'x', 'd', undefined, 4).html).not.toContain('refresh')
  })

  it('waits until just past the next attempt, and never less than a floor', () => {
    expect(reloadSeconds(0)).toBe(3)
    expect(reloadSeconds(3_000)).toBe(4)
    expect(reloadSeconds(299_500)).toBe(301)
  })
})

describe('the page while a proxy asks for a sign-in nobody gave', () => {
  it.each(['not-synced', 'unavailable'] as const)('says so for %s, with a button to be asked again and no reload of its own', (failure) => {
    const page = renderProxyAsksPage(failure, 'https://a.eth/<x>')
    expect(page?.status).toBe(renderErrorPage(failure, 'x', 'd').status)
    expect(page?.html).toContain('<h1>Your proxy asks for a sign-in</h1>')
    expect(page?.html).toContain('<a class="retry" id="sign-in-to-proxy" href="">Sign in to the proxy</a>')
    expect(page?.html).toContain('https://a.eth/&#60;x&#62;')
    expect(page?.html).not.toMatch(/refresh|<script|Load through public gateways/)
  })

  it.each(['not-found', 'unverifiable', 'invalid-name', 'unsupported'] as const)('is not shown for %s, which a sign-in would not change', (failure) => {
    expect(renderProxyAsksPage(failure, 'x')).toBeUndefined()
  })
})

describe('the page of a network that cuts every long answer', () => {
  it('says so, and what gets past it, for a failure another network would change', () => {
    for (const failure of ['not-synced', 'unavailable'] as const) {
      const page = renderCutShortPage(failure, 'https://a.eth/<x>', 'why & what', 61)
      expect(page?.html).toContain(CUT_SHORT_PAGE.title)
      expect(page?.html).toContain('A VPN opens this site')
      expect(page?.html).toContain('content="61"')
      expect(page?.html).toContain('a.eth/&#60;x&#62;')
      expect(page?.html).toContain('why &#38; what')
      expect(page?.html).not.toContain('in a moment')
    }
    expect(renderCutShortPage('unverifiable', 'x', 'y')).toBeUndefined()
    expect(renderCutShortPage('not-found', 'x', 'y')).toBeUndefined()
  })
})
