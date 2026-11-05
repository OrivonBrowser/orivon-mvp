import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrant } from '../../../broker/grants/code-grant-storage.js'
import type { Grant } from '../../../contracts/index.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import type { UncheckedSourceAnswer, UncheckedSourceFacts } from '../../consent/unchecked-source-prompt.js'
import { LoadChoicesStore } from '../load-choices.js'
import { codeOfKey, heldCodeGrants, usedBy } from '../held-code-grants.js'

// Grants of risk 8 and above to standard codes, given while a site's files were checked, are asked about again the first time it loads from a
// source nothing can check, beside its capability grants, and a grant given while the page was already unchecked is not.
const askAbout = vi.fn<(caller: DialogCaller | undefined, facts: UncheckedSourceFacts, signal?: AbortSignal) => Promise<UncheckedSourceAnswer>>()
vi.mock('../../consent/unchecked-source-prompt.js', () => ({ askAboutUncheckedSource: askAbout }))

const { createUncheckedSource } = await import('../unchecked-source.js')

const ORIGIN = 'https://pick.eth'
const NOTICE = { host: 'pick.eth', row: 'https', server: 'pick.example.org', navigation: true }
const SIGN = 'CRYPTO_ACCESS_0_1'
const READ = 'ETH_NET_0_1_READONLY'

/** The risk of each group, as the standards' view reports it after the section's floor. */
const RISKS: Record<string, number> = { [`${SIGN}:sign`]: 9, [`${SIGN}:public`]: 3, [`${READ}:read`]: 5 }
const view = {
  describe: (code: string) => ({ code, title: code, definedBy: code, groups: Object.keys(RISKS).filter((key) => key.startsWith(`${code}:`)).map((key) => ({ id: key.split(':')[1] as string, words: `words of ${key}`, risk: RISKS[key] as number })) })
}

function rig (initial: CodeGrant[]) {
  const held = new Map<string, CodeGrant[]>([[ORIGIN, [...initial]]])
  const revoked: Array<[string, string, string]> = []
  const confirmed: Array<[string, string, string, string]> = []
  const use = {
    granted: (origin: string) => held.get(origin) ?? [],
    hasGrantsSync: (origin: string) => (held.get(origin) ?? []).length > 0,
    confirmGivenUnder: (origin: string, code: string, group: string, under: 'checked' | 'unchecked-https' | 'unchecked-http') => {
      confirmed.push([origin, code, group, under])
      held.set(origin, (held.get(origin) ?? []).map((each) => each.code === code && each.group === group ? { ...each, givenUnder: under } : each))
      return true
    },
    revoke: (origin: string, code: string, group?: string) => {
      revoked.push([origin, code, group ?? ''])
      held.set(origin, (held.get(origin) ?? []).filter((grant) => !(grant.code === code && grant.group === group)))
      return true
    }
  }
  const listeners: Array<(origin: string, scope?: 'code') => void> = []
  const broker = {
    app: { grants: async () => [] as Grant[], persistedAppsSync: () => [] },
    onGrantsChanged: (listener: (origin: string, scope?: 'code') => void) => { listeners.push(listener); return () => {} },
    revokePersisted: async () => true
  }
  const choices = new LoadChoicesStore(null)
  const reloads: string[] = []
  const source = createUncheckedSource({
    broker, choices,
    tabsOn: (origin) => [{ reload: () => { reloads.push(origin) } }],
    callerFor: () => ({ id: 'tab' }) as unknown as DialogCaller,
    heldKinds: [heldCodeGrants({ use, view: view as never, iconOf: () => 'code-network' })]
  })
  return { held, revoked, confirmed, choices, reloads, source, notify: (scope?: 'code') => { for (const listener of listeners) listener(ORIGIN, scope) } }
}

const grant = (code: string, group: string, givenUnder?: 'checked' | 'unchecked-https' | 'unchecked-http'): CodeGrant => ({ principal: ORIGIN, code, group, grantedAt: 0, duration: 'remembered', askedAtInstall: false, ...(givenUnder === undefined ? {} : { givenUnder }) })
const keyOf = (code: string, group: string): string => `use:${code}:${group}`

beforeEach(() => { askAbout.mockReset() })

describe('the code grants a site is asked about again', () => {
  it('holds a site with a group at risk 8 or above given while its files were checked', () => {
    expect(rig([grant(SIGN, 'sign', 'checked')]).source.holds(ORIGIN)).toEqual(['https', 'http', 'node'])
  })

  it('holds for a group with no record of the page it was given on, since nothing says the person saw an unchecked one', () => {
    expect(rig([grant(SIGN, 'sign')]).source.holds(ORIGIN)).toEqual(['https', 'http', 'node'])
  })

  it('does not hold for a group below risk 8', () => {
    expect(rig([grant(SIGN, 'public', 'checked'), grant(READ, 'read', 'checked')]).source.holds(ORIGIN)).toEqual([])
  })

  it('does not hold over the transport a group was given under, or a stronger one, and holds over a weaker one', () => {
    expect(rig([grant(SIGN, 'sign', 'unchecked-https')]).source.holds(ORIGIN)).toEqual(['http', 'node'])
    expect(rig([grant(SIGN, 'sign', 'unchecked-http')]).source.holds(ORIGIN)).toEqual(['node'])
  })

  it('does not hold for a code no module describes now', () => {
    expect(rig([grant('GONE_0_1', 'x', 'checked')]).source.holds(ORIGIN)).toEqual([])
  })

  it('stops holding once the group is confirmed over every transport', () => {
    const { source, choices } = rig([grant(SIGN, 'sign', 'checked')])
    choices.confirmGrants(ORIGIN, [keyOf(SIGN, 'sign')], 'https')
    expect(source.holds(ORIGIN)).toEqual(['http', 'node'])
    choices.confirmGrants(ORIGIN, [keyOf(SIGN, 'sign')], 'http')
    expect(source.holds(ORIGIN)).toEqual(['node'])
    choices.confirmGrants(ORIGIN, [keyOf(SIGN, 'sign')], 'node')
    expect(source.holds(ORIGIN)).toEqual([])
  })

  it('forgets a confirmation when the group is taken away, so a group given again is asked about again', () => {
    const rigged = rig([grant(SIGN, 'sign', 'checked')])
    rigged.choices.confirmGrants(ORIGIN, [keyOf(SIGN, 'sign')], 'https')
    rigged.held.set(ORIGIN, [])
    rigged.notify('code')
    expect(rigged.choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
  })
})

describe('a group given on an unchecked page, over the transport it was given under', () => {
  const HTTP = { ...NOTICE, row: 'http' }

  it('is asked about again when the site next loads over plain HTTP, and not when it loads over HTTPS', async () => {
    const { source } = rig([grant(SIGN, 'sign', 'unchecked-https')])
    askAbout.mockResolvedValue({ load: false, kept: [], dropped: [] })
    await source.held(NOTICE)
    expect(askAbout).not.toHaveBeenCalled()
    await source.held(HTTP)
    expect(askAbout.mock.calls[0]?.[1]).toMatchObject({ scheme: 'http', others: [{ key: keyOf(SIGN, 'sign') }] })
  })

  it('is confirmed for the transport it was asked over, and stays held over the ones it was not', async () => {
    const { source, choices } = rig([grant(SIGN, 'sign', 'unchecked-https')])
    askAbout.mockResolvedValue({ load: true, kept: [keyOf(SIGN, 'sign')], dropped: [] })
    await source.held(HTTP)
    expect(choices.confirmedGrants(ORIGIN, 'http')).toEqual([keyOf(SIGN, 'sign')])
    expect(source.holds(ORIGIN)).toEqual(['node'])
  })

  it('keeps a confirmation of a held group while it is held over either transport', () => {
    const rigged = rig([grant(SIGN, 'sign', 'unchecked-https')])
    rigged.choices.confirmGrants(ORIGIN, [keyOf(SIGN, 'sign')], 'http')
    rigged.notify('code')
    expect(rigged.choices.confirmedGrants(ORIGIN, 'http')).toEqual([keyOf(SIGN, 'sign')])
  })

  it('is never asked about when it was given over plain HTTP, on either server transport', async () => {
    const { source } = rig([grant(SIGN, 'sign', 'unchecked-http')])
    await source.held(NOTICE)
    await source.held(HTTP)
    expect(askAbout).not.toHaveBeenCalled()
  })
})

describe('the question for a site that holds code grants', () => {
  const answer = (over: Partial<UncheckedSourceAnswer>): UncheckedSourceAnswer => ({ load: true, kept: [], dropped: [], ...over })

  it('lists each group with its words, its code and the risk the table gives it', async () => {
    const { source } = rig([grant(SIGN, 'sign', 'checked'), grant(SIGN, 'public', 'checked')])
    askAbout.mockResolvedValue(answer({ load: false }))
    await source.held(NOTICE)
    expect(askAbout.mock.calls[0]?.[1].others).toEqual([{ key: keyOf(SIGN, 'sign'), words: `words of ${SIGN}:sign`, detail: SIGN, risk: 9, icon: 'code-network' }])
  })

  it('on Load takes back the group switched off, confirms the rest and loads the site again', async () => {
    const { source, revoked, choices, reloads } = rig([grant(SIGN, 'sign', 'checked')])
    askAbout.mockResolvedValue(answer({ dropped: [keyOf(SIGN, 'sign')] }))
    await source.held(NOTICE)
    expect(revoked).toEqual([[ORIGIN, SIGN, 'sign']])
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
    expect(reloads).toEqual([ORIGIN])
    expect(source.holds(ORIGIN)).toEqual([])
  })

  it('on Load with the switch on keeps the group and does not ask again over that transport', async () => {
    const { source, revoked, choices } = rig([grant(SIGN, 'sign', 'checked')])
    askAbout.mockResolvedValue(answer({ kept: [keyOf(SIGN, 'sign')] }))
    await source.held(NOTICE)
    expect(revoked).toEqual([])
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual([keyOf(SIGN, 'sign')])
    expect(source.holds(ORIGIN)).toEqual(['http', 'node'])
  })

  it('on Not now changes nothing', async () => {
    const { source, revoked, choices } = rig([grant(SIGN, 'sign', 'checked')])
    askAbout.mockResolvedValue(answer({ load: false }))
    await source.held(NOTICE)
    expect(revoked).toEqual([])
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
    expect(source.holds(ORIGIN)).toEqual(['https', 'http', 'node'])
  })
})

describe('the rows of a request for a code, and the hold asked at the moment of its use', () => {
  const HTTP_CALLER = { stillOn: () => true } as unknown as DialogCaller
  const everything = (): boolean => true
  const abandoned = (): AbortSignal => new AbortController().signal
  const tick = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

  it('names the code and the group of a row, and no other kind of row', () => {
    expect(codeOfKey(keyOf(SIGN, 'sign'))).toBe(SIGN)
    expect(codeOfKey(`account-specific:integration:${ORIGIN}#token`)).toBeUndefined()
    const wanted = usedBy([SIGN], undefined)
    expect(wanted(keyOf(SIGN, 'sign')) && wanted(keyOf(SIGN, 'public'))).toBe(true)
    expect(wanted(keyOf(READ, 'read')), 'another code').toBe(false)
    expect(wanted(`account-specific:integration:${ORIGIN}#token`)).toBe(false)
    expect(usedBy([SIGN], ['public'])(keyOf(SIGN, 'sign')), 'a group the request narrowed away').toBe(false)
    expect(usedBy([SIGN], ['sign'])(keyOf(SIGN, 'sign'))).toBe(true)
  })

  it('lists the broad groups given while the files were checked, for the codes asked, minus what the person confirmed over plain HTTP', () => {
    const { source, choices } = rig([grant(SIGN, 'sign', 'checked'), grant(SIGN, 'public', 'checked'), grant(READ, 'read', 'checked')])
    expect(source.heldAtUse(ORIGIN, usedBy([SIGN, READ], undefined)).map((row) => row.key)).toEqual([keyOf(SIGN, 'sign')])
    expect(source.heldAtUse(ORIGIN, usedBy([SIGN], ['public']))).toEqual([])
    choices.confirmGrants(ORIGIN, [keyOf(SIGN, 'sign')], 'https')
    expect(source.heldAtUse(ORIGIN, everything), 'a confirmation over https never covers plain HTTP').toHaveLength(1)
    choices.confirmGrants(ORIGIN, [keyOf(SIGN, 'sign')], 'http')
    expect(source.heldAtUse(ORIGIN, everything)).toEqual([])
  })

  it('lists nothing for a group given under plain HTTP, and lists one given under https, which plain HTTP is weaker than', () => {
    expect(rig([grant(SIGN, 'sign', 'unchecked-http')]).source.heldAtUse(ORIGIN, everything)).toEqual([])
    expect(rig([grant(SIGN, 'sign', 'unchecked-https')]).source.heldAtUse(ORIGIN, everything)).toHaveLength(1)
  })

  it('asks the question the load asks, over plain HTTP, about the rows asked for alone', async () => {
    const { source } = rig([grant(SIGN, 'sign', 'checked'), grant(READ, 'read', 'checked')])
    askAbout.mockResolvedValue({ load: true, kept: [keyOf(SIGN, 'sign')], dropped: [] })
    await source.askAtUse(ORIGIN, HTTP_CALLER, usedBy([SIGN], undefined), abandoned())
    expect(askAbout.mock.calls[0]?.[1]).toMatchObject({ origin: ORIGIN, scheme: 'http', grants: [], others: [{ key: keyOf(SIGN, 'sign') }] })
    expect(askAbout.mock.calls[0]?.[1].others).toHaveLength(1)
  })

  it('on Load takes back the rows switched off and keeps the rest as given under plain HTTP, without a reload or a confirmation for a load', async () => {
    const rigged = rig([grant(SIGN, 'sign', 'checked'), grant(SIGN, 'transfer', 'checked')])
    RISKS[`${SIGN}:transfer`] = 9
    askAbout.mockResolvedValue({ load: true, kept: [keyOf(SIGN, 'sign')], dropped: [keyOf(SIGN, 'transfer')] })
    const done = await rigged.source.askAtUse(ORIGIN, HTTP_CALLER, everything, abandoned())
    delete RISKS[`${SIGN}:transfer`]

    expect(done.outcome).toBe('kept')
    expect(done.dropped.map((row) => row.key)).toEqual([keyOf(SIGN, 'transfer')])
    expect(rigged.revoked).toEqual([[ORIGIN, SIGN, 'transfer']])
    expect(rigged.confirmed).toEqual([[ORIGIN, SIGN, 'sign', 'unchecked-http']])
    expect(rigged.reloads).toEqual([])
    expect(rigged.choices.confirmedGrants(ORIGIN, 'http')).toEqual([])
  })

  it('on Not now, or any way out, takes back every row asked about and says it was refused', async () => {
    const rigged = rig([grant(SIGN, 'sign', 'checked')])
    askAbout.mockResolvedValue({ load: false, kept: [], dropped: [] })
    const done = await rigged.source.askAtUse(ORIGIN, HTTP_CALLER, everything, abandoned())

    expect(done).toMatchObject({ outcome: 'refused', dropped: [{ key: keyOf(SIGN, 'sign') }] })
    expect(rigged.revoked).toEqual([[ORIGIN, SIGN, 'sign']])
    expect(rigged.confirmed).toEqual([])
  })

  it('takes nothing back when the page left or the request gave up, and says it was withdrawn', async () => {
    const left = rig([grant(SIGN, 'sign', 'checked')])
    askAbout.mockResolvedValue({ load: false, kept: [], dropped: [] })
    expect(await left.source.askAtUse(ORIGIN, { stillOn: () => false } as unknown as DialogCaller, everything, abandoned())).toEqual({ outcome: 'withdrawn', dropped: [] })
    const gaveUp = new AbortController()
    askAbout.mockImplementation(async () => { gaveUp.abort(); return { load: false, kept: [], dropped: [] } })
    expect(await left.source.askAtUse(ORIGIN, HTTP_CALLER, everything, gaveUp.signal)).toEqual({ outcome: 'withdrawn', dropped: [] })
    expect(left.revoked).toEqual([])
  })

  it('asks one site one question at a time, looks again at its turn, and a request that gave up while it waited is withdrawn', async () => {
    const rigged = rig([grant(SIGN, 'sign', 'checked')])
    let settle!: (value: UncheckedSourceAnswer) => void
    askAbout.mockImplementation(async () => await new Promise<UncheckedSourceAnswer>((resolve) => { settle = resolve }))
    const first = rigged.source.askAtUse(ORIGIN, HTTP_CALLER, everything, abandoned())
    const quit = new AbortController()
    const waiting = rigged.source.askAtUse(ORIGIN, HTTP_CALLER, everything, quit.signal)
    const second = rigged.source.askAtUse(ORIGIN, HTTP_CALLER, everything, abandoned())
    await tick()
    quit.abort()
    settle({ load: true, kept: [keyOf(SIGN, 'sign')], dropped: [] })

    expect((await first).outcome).toBe('kept')
    expect(await waiting).toEqual({ outcome: 'withdrawn', dropped: [] })
    expect(await second, 'the turn found nothing left to ask').toEqual({ outcome: 'kept', dropped: [] })
    expect(askAbout).toHaveBeenCalledTimes(1)
  })
})
