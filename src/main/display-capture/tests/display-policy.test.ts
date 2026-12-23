import { describe, expect, it, vi } from 'vitest'
import { createDisplayPolicy, type DisplayPolicyDeps } from '../display-policy.js'

const TAB = { id: 1 } as never

function setup (overrides: Partial<DisplayPolicyDeps> = {}): { deps: DisplayPolicyDeps, policy: ReturnType<typeof createDisplayPolicy> } {
  const deps: DisplayPolicyDeps = {
    isApp: (origin) => origin === 'https://app.example' || origin === 'https://declined.example',
    declaresScreen: (origin) => origin === 'https://app.example' || origin === 'https://declined.example',
    blockedByDefault: () => false,
    storedBlock: () => false,
    noteBlocked: vi.fn(),
    appGrants: { held: vi.fn(() => false), request: vi.fn(async () => await Promise.resolve(true)) },
    ...overrides
  }
  return { deps, policy: createDisplayPolicy(deps) }
}

describe('the display policy', () => {
  it('shows a website the picker with no grant', async () => {
    const { policy, deps } = setup()
    expect(policy.mayAsk('https://a.example')).toBe(true)
    expect(await policy.decide(TAB, 'https://a.example')).toBe(true)
    expect(deps.noteBlocked).not.toHaveBeenCalled()
  })

  it('refuses a website when the default is block, and tells the chip', async () => {
    const { policy, deps } = setup({ blockedByDefault: () => true })
    expect(policy.mayAsk('https://a.example')).toBe(false)
    expect(await policy.decide(TAB, 'https://a.example')).toBe(false)
    expect(deps.noteBlocked).toHaveBeenCalledWith(TAB, 'https://a.example')
  })

  it('refuses a website whose own answer is block, and no other', async () => {
    const { policy, deps } = setup({ storedBlock: (origin) => origin === 'https://blocked.example' })
    expect(await policy.decide(TAB, 'https://blocked.example')).toBe(false)
    expect(deps.noteBlocked).toHaveBeenCalledOnce()
    expect(policy.mayAsk('https://a.example')).toBe(true)
  })

  it('asks the app grant for an app that declares the kind', async () => {
    const { policy, deps } = setup({ appGrants: { held: vi.fn(() => true), request: vi.fn(async () => await Promise.resolve(false)) } })
    expect(await policy.decide(TAB, 'https://app.example')).toBe(false)
    expect(deps.appGrants.request).toHaveBeenCalledWith(TAB, 'https://app.example', 'media.screen')
    expect(policy.mayAsk('https://app.example')).toBe(true)
    expect(deps.noteBlocked).not.toHaveBeenCalled()
  })

  it('answers the synchronous check for an app only from a grant already held', () => {
    expect(setup().policy.mayAsk('https://app.example')).toBe(false)
  })

  describe('an app that declares screen sharing and holds no grant', () => {
    const DECLINED = 'https://declined.example'

    it('is refused when the person blocked screen sharing by default or for the site, before the app branch, and the chip is told', async () => {
      for (const overrides of [{ blockedByDefault: () => true }, { storedBlock: (origin: string) => origin === DECLINED }]) {
        const { policy, deps } = setup(overrides)
        expect(policy.mayAsk(DECLINED)).toBe(false)
        expect(await policy.decide(TAB, DECLINED)).toBe(false)
        expect(deps.noteBlocked).toHaveBeenCalledWith(TAB, DECLINED)
        expect(deps.appGrants.request).not.toHaveBeenCalled()
      }
    })

    it('takes the app branch when nothing blocks it: the grant decides', async () => {
      const { policy, deps } = setup({ appGrants: { held: vi.fn(() => false), request: vi.fn(async () => await Promise.resolve(false)) } })
      expect(policy.mayAsk(DECLINED)).toBe(false)
      expect(await policy.decide(TAB, DECLINED)).toBe(false)
      expect(deps.appGrants.request).toHaveBeenCalledWith(TAB, DECLINED, 'media.screen')
    })

    it('keeps the person\'s block over a held grant', async () => {
      const { policy, deps } = setup({ storedBlock: () => true, appGrants: { held: vi.fn(() => true), request: vi.fn(async () => await Promise.resolve(true)) } })
      expect(policy.mayAsk('https://app.example')).toBe(false)
      expect(await policy.decide(TAB, 'https://app.example')).toBe(false)
      expect(deps.appGrants.request).not.toHaveBeenCalled()
    })

    it('shows an app that declares no screen sharing the picker, as a website', async () => {
      const { policy, deps } = setup({ declaresScreen: () => false })
      expect(policy.mayAsk('https://app.example')).toBe(true)
      expect(await policy.decide(TAB, 'https://app.example')).toBe(true)
      expect(deps.appGrants.request).not.toHaveBeenCalled()
    })
  })
})
