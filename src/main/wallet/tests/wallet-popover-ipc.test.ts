import { afterEach, describe, expect, it, vi } from 'vitest'
import { FAILED_MS } from '../holdings.js'
import { DISMISS_ARM_MS, DISMISS_GAP_MS } from '../dismiss-arm.js'
import { WALLET_POPOVER_CHANGED_CHANNEL, WALLET_POPOVER_COMMAND_CHANNEL } from '../../channels.js'
import { registerWalletPopoverIpc } from '../wallet-popover-ipc.js'
import type { WalletPopoverActions, WalletPopoverCommand } from '../wallet-popover-ipc.js'
import type { PaymentItemView, PaymentsView, PopoverView, SeriesItemView, SeriesView } from '../wallet-popover-view.js'
import { refOf } from '../wallet-summary.js'
import type { Built, Selection } from '../wallet-summary.js'

const URL_OF_PANEL = 'file:///app/wallet-popover/index.html?role=wallet'
const ETH = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const BTC = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const MAIN = { entryId: 'builtin:orivon-mnemonic', accountId: 'a1' }
const SECOND = { entryId: 'builtin:orivon-mnemonic', accountId: 'a2' }

const READY: PopoverView = { state: 'ready', account: { ref: refOf(MAIN), label: 'Main' }, accounts: [], rows: [], activity: [], backup: false, network: 'mainnet' }

function builtFor (network: 'mainnet' | 'sepolia' = 'mainnet', testnets = false): Built {
  return {
    view: READY,
    shown: {
      account: MAIN,
      accounts: [refOf(MAIN), refOf(SECOND)],
      network,
      networks: testnets ? ['mainnet', 'sepolia', 'hoodi'] : ['mainnet'],
      addresses: { ethereum: ETH, bitcoin: BTC }
    }
  }
}

function setup (options: { testnets?: boolean, build?: (selection: Selection, reads?: boolean) => Promise<Built>, now?: () => number } = {}) {
  const frame = { url: URL_OF_PANEL }
  let handler: ((event: unknown, command: WalletPopoverCommand) => Promise<unknown>) | undefined
  const sent: Array<{ channel: string, payload: unknown }> = []
  const panel = {
    mainFrame: frame,
    isDestroyed: () => false,
    send: (channel: string, payload: unknown) => { sent.push({ channel, payload }) },
    ipc: { handle: (channel: string, fn: typeof handler) => { expect(channel).toBe(WALLET_POPOVER_COMMAND_CHANNEL); handler = fn } }
  }
  const build = vi.fn(options.build ?? (async (selection: Selection) => builtFor(selection.network === 'sepolia' ? 'sepolia' : 'mainnet', options.testnets ?? false)))
  const addressOf = vi.fn((to: string) => `orivon://wallet/${to}`)
  let balances: () => void = () => {}
  const stopped = vi.fn()
  let payments: PaymentsView = { items: [], active: 0 }
  let paymentsChanged: () => void = () => {}
  const askAgain = vi.fn((_id: string) => true)
  const dismiss = vi.fn((_id: string) => true)
  const letGo = vi.fn((_id: string) => true)
  const setAside = vi.fn((_id: string) => true)
  let series: SeriesView = { items: [], active: 0, hidden: 0 }
  let seriesChanged: () => void = () => {}
  const stopSeries = vi.fn((_id: string) => true)
  const stoppedSeries = vi.fn()
  let at = 1_000
  const actions: WalletPopoverActions = {
    summary: { build, addressOf },
    payments: { view: () => payments, askAgain, dismiss, letGo, setAside, onChange: (listener) => { paymentsChanged = listener; return () => {} } },
    series: { view: () => series, stop: stopSeries, onChange: (listener) => { seriesChanged = listener; return stoppedSeries } },
    onBalances: (listener) => { balances = listener; return stopped },
    copy: vi.fn(),
    openPage: vi.fn(),
    openSettings: vi.fn(),
    close: vi.fn()
  }
  const height = vi.fn()
  const unregister = registerWalletPopoverIpc(panel as never, URL_OF_PANEL, actions, height, options.now ?? (() => at))
  const ask = async (command: unknown, from: unknown = frame): Promise<unknown> => await (handler as NonNullable<typeof handler>)({ senderFrame: from }, command as WalletPopoverCommand)
  const setPayments = (next: PaymentsView): void => { payments = next; paymentsChanged() }
  const setSeries = (next: SeriesView): void => { series = next; seriesChanged() }
  return { ask, frame, build, addressOf, actions, sent, height, unregister, stopped, askAgain, dismiss, letGo, setAside, setPayments, setSeries, stopSeries, stoppedSeries, wait: (ms: number) => { at += ms }, balancesLanded: () => { balances() } }
}

const later = async (): Promise<void> => await new Promise((resolve) => setImmediate(resolve))

const COMMANDS = [{ type: 'summary' }, { type: 'copyAddress', account: refOf(MAIN), chain: 'ethereum' }, { type: 'openWallet', to: 'wallet' }, { type: 'openSettings' }, { type: 'switchAccount', account: refOf(MAIN) }, { type: 'setNetwork', network: 'mainnet' }, { type: 'payments' }, { type: 'back' }, { type: 'askAgain', payment: 'p1' }, { type: 'dismiss', payment: 'p1' }, { type: 'setAside', payment: 'p1' }, { type: 'armDismiss', payment: 'p1' }, { type: 'letGo', payment: 'p1' }, { type: 'series' }, { type: 'stopSeries', series: 's1' }, { type: 'close' }]

async function refusedEverything (ctx: ReturnType<typeof setup>, from: unknown): Promise<void> {
  for (const command of COMMANDS) expect(await ctx.ask(command, from), command.type).toBeUndefined()
  await later()
  expect(ctx.build).not.toHaveBeenCalled()
  expect(ctx.actions.copy).not.toHaveBeenCalled()
  expect(ctx.actions.openPage).not.toHaveBeenCalled()
  expect(ctx.actions.openSettings).not.toHaveBeenCalled()
  expect(ctx.actions.close).not.toHaveBeenCalled()
}

describe('who may command the wallet popover', () => {
  it('refuses a frame that is not the popover\'s main frame, even at the same address', async () => {
    const ctx = setup()
    await refusedEverything(ctx, { url: URL_OF_PANEL })
  })

  it('refuses a command with no sender frame', async () => {
    await refusedEverything(setup(), null)
  })

  it('refuses the main frame once it has moved to another address', async () => {
    const ctx = setup()
    ctx.frame.url = 'https://evil.example/'
    await refusedEverything(ctx, ctx.frame)
  })

  it('answers the popover\'s own main frame', async () => {
    const { ask, build } = setup()
    expect(await ask({ type: 'summary' })).toEqual(READY)
    expect(build).toHaveBeenCalledWith({}, true)
  })
})

describe('copying an address', () => {
  it('puts main\'s own address on the clipboard, named by the row the popover points at', async () => {
    const { ask, actions } = setup()
    await ask({ type: 'summary' })
    expect(await ask({ type: 'copyAddress', account: refOf(MAIN), chain: 'bitcoin' })).toBe(true)
    expect(actions.copy).toHaveBeenCalledWith(BTC)
  })

  it('copies nothing before main has sent a view', async () => {
    const { ask, actions } = setup()
    expect(await ask({ type: 'copyAddress', account: refOf(MAIN), chain: 'ethereum' })).toBe(false)
    expect(actions.copy).not.toHaveBeenCalled()
  })

  it('copies nothing for an account that is not the one shown, a chain with no address, or a chain that does not exist', async () => {
    const { ask, actions } = setup()
    await ask({ type: 'summary' })
    expect(await ask({ type: 'copyAddress', account: refOf(SECOND), chain: 'ethereum' })).toBe(false)
    expect(await ask({ type: 'copyAddress', account: refOf(MAIN), chain: 'nostr' })).toBe(false)
    expect(await ask({ type: 'copyAddress', account: refOf(MAIN), chain: 'solana' })).toBe(false)
    expect(await ask({ type: 'copyAddress', account: 12, chain: 'ethereum' })).toBe(false)
    expect(await ask({ type: 'copyAddress', account: 'no-newline', chain: 'ethereum' })).toBe(false)
    expect(actions.copy).not.toHaveBeenCalled()
  })

  it('cannot be made to copy text it names: a value in the command is never read', async () => {
    const { ask, actions } = setup()
    await ask({ type: 'summary' })
    await ask({ type: 'copyAddress', account: refOf(MAIN), chain: 'ethereum', address: 'bc1qattacker', text: 'attacker' })
    expect(actions.copy).toHaveBeenCalledTimes(1)
    expect(actions.copy).toHaveBeenCalledWith(ETH)
  })
})

describe('the account and the network the popover shows', () => {
  it('switches only to an account the last view listed, and builds again for it', async () => {
    const { ask, build } = setup()
    await ask({ type: 'summary' })
    expect(await ask({ type: 'switchAccount', account: refOf(SECOND) })).toEqual(READY)
    expect(build).toHaveBeenLastCalledWith({ account: refOf(SECOND) }, true)
    build.mockClear()
    expect(await ask({ type: 'switchAccount', account: refOf({ entryId: 'integration:x', accountId: 'y' }) })).toBeUndefined()
    expect(await ask({ type: 'switchAccount', account: 5 })).toBeUndefined()
    expect(build).not.toHaveBeenCalled()
  })

  it('switches nothing before a view was sent', async () => {
    const { ask, build } = setup()
    expect(await ask({ type: 'switchAccount', account: refOf(MAIN) })).toBeUndefined()
    expect(await ask({ type: 'setNetwork', network: 'mainnet' })).toBeUndefined()
    expect(build).not.toHaveBeenCalled()
  })

  it('sets only a network the last view offered: with test networks off, only mainnet', async () => {
    const { ask, build } = setup({ testnets: false })
    await ask({ type: 'summary' })
    build.mockClear()
    expect(await ask({ type: 'setNetwork', network: 'sepolia' })).toBeUndefined()
    expect(await ask({ type: 'setNetwork', network: 'goerli' })).toBeUndefined()
    expect(await ask({ type: 'setNetwork', network: { toString: () => 'mainnet' } })).toBeUndefined()
    expect(build).not.toHaveBeenCalled()
    expect(await ask({ type: 'setNetwork', network: 'mainnet' })).toEqual(READY)
  })

  it('sets a test network while they are on, and keeps the account chosen before', async () => {
    const { ask, build } = setup({ testnets: true })
    await ask({ type: 'summary' })
    await ask({ type: 'switchAccount', account: refOf(SECOND) })
    expect(await ask({ type: 'setNetwork', network: 'sepolia' })).toEqual(READY)
    expect(build).toHaveBeenLastCalledWith({ account: refOf(SECOND), network: 'sepolia' }, true)
  })
})

describe('the buttons that lead into the wallet page', () => {
  it('opens the address main builds for the target, after the reply', async () => {
    const { ask, actions, addressOf } = setup()
    await ask({ type: 'summary' })
    expect(await ask({ type: 'openWallet', to: 'accounts' })).toBeUndefined()
    expect(actions.openPage).not.toHaveBeenCalled()
    await later()
    expect(addressOf).toHaveBeenCalledWith('accounts')
    expect(actions.openPage).toHaveBeenCalledWith('orivon://wallet/accounts')
  })

  it('opens the Send view for `send`, after the reply, and drops every word next to it', async () => {
    const { ask, actions, addressOf } = setup()
    await ask({ type: 'summary' })
    expect(await ask({ type: 'openWallet', to: 'send' })).toBeUndefined()
    expect(actions.openPage).not.toHaveBeenCalled()
    await later()
    expect(addressOf).toHaveBeenCalledWith('send')
    expect(actions.openPage).toHaveBeenCalledExactlyOnceWith('orivon://wallet/send')
    for (const to of ['Send', 'send ', 'sends', 'transfer', 'pay', '/send', 'wallet/send', 'orivon://wallet/send', ['send'], { send: true }, 0, null]) await ask({ type: 'openWallet', to })
    await later()
    expect(actions.openPage).toHaveBeenCalledTimes(1)
  })

  it('opens nothing for a target it does not know, and never an address the popover wrote', async () => {
    const { ask, actions } = setup()
    await ask({ type: 'openWallet', to: 'https://evil.example/' })
    await ask({ type: 'openWallet', to: { toString: () => 'wallet' } })
    await ask({ type: 'openWallet', to: 'wallet', address: 'https://evil.example/' })
    await later()
    expect(actions.openPage).toHaveBeenCalledTimes(1)
    expect(actions.openPage).toHaveBeenCalledWith('orivon://wallet/wallet')
  })

  it('opens Settings and closes after its reply, and takes a height only when it is a number', async () => {
    const { ask, actions, height } = setup()
    await ask({ type: 'openSettings' })
    await ask({ type: 'close' })
    expect(actions.openSettings).not.toHaveBeenCalled()
    expect(actions.close).not.toHaveBeenCalled()
    await later()
    expect(actions.openSettings).toHaveBeenCalledTimes(1)
    expect(actions.close).toHaveBeenCalledTimes(1)
    await ask({ type: 'contentHeight', height: 312 })
    await ask({ type: 'contentHeight', height: Number.NaN })
    await ask({ type: 'contentHeight', height: Infinity })
    expect(height.mock.calls).toEqual([[312]])
  })
})

const LOADING: Built = { ...builtFor(), view: { ...READY, rows: [{ chain: 'ethereum', name: 'Ethereum', address: ETH, short: 'x', balance: { state: 'loading', words: 'verifying...' } }] } as PopoverView }

describe('a row that still waits', () => {
  afterEach(() => { vi.useRealTimers() })

  it('is read again after the failed answer has aged out, until it is answered, and no longer once the popover is gone', async () => {
    vi.useFakeTimers()
    let answered = false
    const { ask, build, sent, unregister } = setup({ build: async () => answered ? builtFor() : LOADING })
    await ask({ type: 'summary' })
    build.mockClear()
    await vi.advanceTimersByTimeAsync(FAILED_MS - 1)
    expect(build).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(build).toHaveBeenCalledWith({}, true)
    expect(sent.at(-1)?.payload).toBe(LOADING.view)
    answered = true
    await vi.advanceTimersByTimeAsync(FAILED_MS)
    expect(sent.at(-1)?.payload).toBe(READY)
    build.mockClear()
    await vi.advanceTimersByTimeAsync(FAILED_MS * 3)
    expect(build).not.toHaveBeenCalled()
    answered = false
    await ask({ type: 'summary' })
    unregister()
    build.mockClear()
    await vi.advanceTimersByTimeAsync(FAILED_MS * 3)
    expect(build).not.toHaveBeenCalled()
  })

  it('reads for the first time when the wallet finishes starting', async () => {
    let started = false
    const { ask, build, sent, balancesLanded } = setup({ build: async () => started ? builtFor() : { view: { state: 'setting-up' } } })
    await ask({ type: 'summary' })
    build.mockClear()
    started = true
    balancesLanded()
    await later()
    await later()
    expect(build).toHaveBeenCalledWith({}, true)
    expect(sent.at(-1)?.payload).toBe(READY)
  })
})

describe('when a balance lands', () => {
  it('pushes one new view for a burst, built from what is known and starting no read', async () => {
    const { ask, build, sent, balancesLanded } = setup()
    await ask({ type: 'summary' })
    build.mockClear()
    balancesLanded()
    balancesLanded()
    balancesLanded()
    await later()
    await later()
    expect(build).toHaveBeenCalledTimes(1)
    expect(build).toHaveBeenCalledWith({}, false)
    expect(sent).toEqual([{ channel: WALLET_POPOVER_CHANGED_CHANNEL, payload: READY }])
  })

  it('keeps the address a copy would put on the clipboard in step with the view pushed last', async () => {
    let address = ETH
    const { ask, actions, balancesLanded } = setup({ build: async () => ({ ...builtFor(), shown: { ...(builtFor().shown as NonNullable<Built['shown']>), addresses: { ethereum: address } } }) })
    await ask({ type: 'summary' })
    address = '0x0000000000000000000000000000000000000001'
    balancesLanded()
    await later()
    await later()
    await ask({ type: 'copyAddress', account: refOf(MAIN), chain: 'ethereum' })
    expect(actions.copy).toHaveBeenCalledWith('0x0000000000000000000000000000000000000001')
  })

  it('lets the newest ask be the one that counts when an older one lands after it', async () => {
    const pending: Array<(built: Built) => void> = []
    const { ask, actions } = setup({ build: async () => await new Promise<Built>((resolve) => { pending.push(resolve) }) })
    const withAddress = (address: string): Built => ({ ...builtFor(), shown: { ...(builtFor().shown as NonNullable<Built['shown']>), addresses: { ethereum: address } } })
    const first = ask({ type: 'summary' })
    const second = ask({ type: 'summary' })
    pending[1]?.(withAddress('0x00000000000000000000000000000000000000b2'))
    await second
    pending[0]?.(withAddress('0x00000000000000000000000000000000000000a1'))
    expect(await first).toEqual(READY)
    await ask({ type: 'copyAddress', account: refOf(MAIN), chain: 'ethereum' })
    expect(actions.copy).toHaveBeenCalledWith('0x00000000000000000000000000000000000000b2')
  })

  it('stops listening for balances when the popover is gone', async () => {
    const { unregister, stopped } = setup()
    unregister()
    expect(stopped).toHaveBeenCalledTimes(1)
  })

  it('keeps no view from a build that was still running when the popover was gone', async () => {
    let finish: (built: Built) => void = () => {}
    const { ask, unregister, actions } = setup({ build: async () => await new Promise<Built>((resolve) => { finish = resolve }) })
    const asked = ask({ type: 'summary' })
    unregister()
    finish(builtFor())
    await asked
    expect(await ask({ type: 'copyAddress', account: refOf(MAIN), chain: 'ethereum' })).toBe(false)
    expect(actions.copy).not.toHaveBeenCalled()
  })

  it('says nothing when the view could not be built', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { ask } = setup({ build: async () => { throw new Error('the wallet is gone') } })
    expect(await ask({ type: 'summary' })).toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

const ITEM: PaymentItemView = { id: 'p1', title: '25.00 USD to shop.eth', status: 'waiting', legs: [{ icon: 'done', text: 'Swap ETH to USDC' }, { icon: 'asking-parked', text: 'Send USDC' }], now: 'Now: waiting for your signature', ifItStops: 'If it stops: nothing has left your wallet for this step', actions: ['ask-again'] }
const WITH_ITEM: PaymentsView = { items: [ITEM], active: 1 }

describe('the payments in progress', () => {
  it('adds the line that leads to them only while there is a payment to show', async () => {
    const ctx = setup()
    expect(await ctx.ask({ type: 'summary' })).toEqual(READY)
    ctx.setPayments(WITH_ITEM)
    expect(await ctx.ask({ type: 'summary' })).toEqual({ ...READY, payments: { count: 1 } })
  })

  it('opens their page, goes back to the wallet, and keeps the page open when the wallet\'s balances land', async () => {
    const ctx = setup()
    ctx.setPayments(WITH_ITEM)
    expect(await ctx.ask({ type: 'payments' })).toEqual({ state: 'payments', payments: WITH_ITEM })
    ctx.balancesLanded()
    await later()
    expect(ctx.sent.at(-1)?.payload).toEqual({ state: 'payments', payments: WITH_ITEM })
    expect(await ctx.ask({ type: 'back' })).toEqual({ ...READY, payments: { count: 1 } })
    ctx.balancesLanded()
    await later()
    expect(ctx.sent.at(-1)?.payload).toEqual({ ...READY, payments: { count: 1 } })
  })

  it('pushes the page again when a payment moves while it is open', async () => {
    const ctx = setup()
    await ctx.ask({ type: 'payments' })
    ctx.setPayments(WITH_ITEM)
    expect(ctx.sent.at(-1)).toEqual({ channel: WALLET_POPOVER_CHANGED_CHANNEL, payload: { state: 'payments', payments: WITH_ITEM } })
  })

  it('honours Ask again only for a payment the page offered it for, and Dismiss likewise', async () => {
    const ctx = setup()
    ctx.setPayments(WITH_ITEM)
    await ctx.ask({ type: 'askAgain', payment: 'p1' })
    expect(ctx.askAgain).toHaveBeenCalledWith('p1')
    await ctx.ask({ type: 'dismiss', payment: 'p1' })
    await ctx.ask({ type: 'askAgain', payment: 'p2' })
    await ctx.ask({ type: 'askAgain', payment: 7 })
    expect(ctx.dismiss).not.toHaveBeenCalled()
    expect(ctx.askAgain).toHaveBeenCalledTimes(1)
  })

  it('honours Let go only for a payment the page offered it for', async () => {
    const ctx = setup()
    ctx.setPayments({ items: [ITEM, { ...ITEM, id: 'p3', actions: ['dismiss', 'let-go'] }], active: 1 })
    await ctx.ask({ type: 'letGo', payment: 'p1' })
    await ctx.ask({ type: 'letGo', payment: 'p2' })
    await ctx.ask({ type: 'letGo', payment: 7 })
    expect(ctx.letGo).not.toHaveBeenCalled()
    await ctx.ask({ type: 'letGo', payment: 'p3' })
    expect(ctx.letGo).toHaveBeenCalledWith('p3')
    expect(ctx.letGo).toHaveBeenCalledTimes(1)
  })

  describe('the button that sets a file aside', () => {
    const FILE: PaymentsView = { items: [{ id: 'payments-file', title: 'Saved payments', status: 'stopped', legs: [], now: 'x', ifItStops: 'y', actions: ['set-aside'] }], active: 0 }

    it('does nothing on one press, and marks the row armed for the second', async () => {
      const ctx = setup()
      ctx.setPayments(FILE)
      const view = await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      expect(ctx.setAside).not.toHaveBeenCalled()
      expect(view).toMatchObject({ state: 'payments', payments: { items: [{ id: 'payments-file', armed: true }] } })
    })

    it('does it on a second press after the guard, and only once', async () => {
      const ctx = setup()
      ctx.setPayments(FILE)
      await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      ctx.wait(600)
      await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      expect(ctx.setAside).toHaveBeenCalledTimes(1)
      expect(ctx.setAside).toHaveBeenCalledWith('payments-file')
      await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      expect(ctx.setAside).toHaveBeenCalledTimes(1)
    })

    it('does not count a second press that comes at once, as a double click does, nor one that comes too late', async () => {
      const ctx = setup()
      ctx.setPayments(FILE)
      await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      ctx.wait(100)
      await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      expect(ctx.setAside).not.toHaveBeenCalled()
      ctx.wait(20_000)
      expect(await ctx.ask({ type: 'setAside', payment: 'payments-file' })).toMatchObject({ payments: { items: [{ armed: true }] } })
      expect(ctx.setAside).not.toHaveBeenCalled()
    })

    it('is armed no longer once the person leaves the payments page or closes the popover, so a press on coming back starts again', async () => {
      for (const leave of [{ type: 'back' }, { type: 'close' }] as const) {
        const ctx = setup()
        ctx.setPayments(FILE)
        await ctx.ask({ type: 'setAside', payment: 'payments-file' })
        ctx.wait(600)
        await ctx.ask(leave)
        await ctx.ask({ type: 'payments' })
        expect(await ctx.ask({ type: 'setAside', payment: 'payments-file' })).toMatchObject({ payments: { items: [{ armed: true }] } })
        expect(ctx.setAside).not.toHaveBeenCalled()
      }
    })

    it.each([
      [{ type: 'askAgain', payment: 'payments-file' }],
      [{ type: 'dismiss', payment: 'payments-file' }],
      [{ type: 'armDismiss', payment: 'payments-file' }],
      [{ type: 'switchAccount', account: refOf(MAIN) }],
      [{ type: 'setNetwork', network: 'mainnet' }],
      [{ type: 'copyAddress', account: refOf(MAIN), chain: 'ethereum' }]
    ])('is armed no longer once the person does anything else (%j), so the next press starts again', async (other) => {
      const ctx = setup()
      ctx.setPayments(FILE)
      await ctx.ask({ type: 'summary' })
      await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      ctx.wait(600)
      await ctx.ask(other)
      expect(await ctx.ask({ type: 'setAside', payment: 'payments-file' })).toMatchObject({ payments: { items: [{ armed: true }] } })
      expect(ctx.setAside).not.toHaveBeenCalled()
    })

    it('stays armed through the popover reporting its height, which the page does after every draw', async () => {
      const ctx = setup()
      ctx.setPayments(FILE)
      await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      await ctx.ask({ type: 'contentHeight', height: 300 })
      ctx.wait(600)
      await ctx.ask({ type: 'setAside', payment: 'payments-file' })
      expect(ctx.setAside).toHaveBeenCalledTimes(1)
    })

    it('is drawn again as not armed when its window lapses, so the label does not keep asking for a press that no longer counts', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        let at = 5_000_000
        const ctx = setup({ now: () => at })
        ctx.setPayments(FILE)
        await ctx.ask({ type: 'payments' })
        await ctx.ask({ type: 'setAside', payment: 'payments-file' })
        const before = ctx.sent.length
        at += 9_000
        vi.advanceTimersByTime(9_000)
        expect(ctx.sent.length).toBe(before)
        at += 1_100
        vi.advanceTimersByTime(1_100)
        const drawn = ctx.sent.slice(before).map((each) => each.payload as { state: string, payments?: PaymentsView })
        expect(drawn.length).toBeGreaterThan(0)
        expect(drawn.at(-1)).toMatchObject({ state: 'payments', payments: { items: [{ id: 'payments-file' }] } })
        expect(drawn.at(-1)?.payments?.items[0]?.armed).toBeUndefined()
        const settled = ctx.sent.length
        vi.advanceTimersByTime(60_000)
        expect(ctx.sent.length).toBe(settled)
      } finally {
        vi.useRealTimers()
      }
    })

    it('is honoured only for a row the page offered it for, and a press on another row starts again', async () => {
      const ctx = setup()
      ctx.setPayments(WITH_ITEM)
      await ctx.ask({ type: 'setAside', payment: 'p1' })
      ctx.wait(600)
      await ctx.ask({ type: 'setAside', payment: 'p1' })
      await ctx.ask({ type: 'setAside', payment: 7 })
      expect(ctx.setAside).not.toHaveBeenCalled()
    })
  })
})

const RISK = 'If it still arrives, you will have paid twice.'
const SENT: PaymentItemView = { id: 'p1', title: '25.00 USD to shop.eth', status: 'active', legs: [{ icon: 'sending', text: 'Send BTC' }], now: 'Now: sent', ifItStops: 'If it stops: nothing', actions: ['dismiss'], dismissRisk: RISK }

/** The popover over a clock of the test's own: the two presses of a Dismiss that carries a risk are decided from it. */
function riskySetup (items: readonly PaymentItemView[] = [SENT]) {
  let at = 5_000_000
  const ctx = setup({ now: () => at })
  ctx.setPayments({ items, active: items.length })
  return { ...ctx, advance: (ms: number): void => { at += ms; vi.advanceTimersByTime(ms) } }
}

const armedIn = (view: unknown): Array<boolean | undefined> => ((view as { payments: PaymentsView }).payments.items).map((item) => item.dismissArmed)

const GOING: SeriesItemView = { id: 's1', site: 'shop.example', status: 'sending', now: 'Sending step 2 of 3.', then: 'It is sent and waiting to be in a block.', actions: ['stop'] }
const OVER: SeriesItemView = { id: 's2', site: 'shop.example', status: 'done', now: 'All 2 transactions were sent and are in blocks.', then: '', actions: [] }
const SERIES: SeriesView = { items: [GOING, OVER], active: 1, hidden: 0 }

describe('the series of transactions sites are sending', () => {
  it('adds the line that leads to them only while one is kept, counting those not over', async () => {
    const ctx = setup()
    expect(await ctx.ask({ type: 'summary' })).toEqual(READY)
    ctx.setSeries(SERIES)
    expect(await ctx.ask({ type: 'summary' })).toEqual({ ...READY, series: { count: 2, active: 1 } })
    ctx.setSeries({ ...SERIES, hidden: 3 })
    expect(await ctx.ask({ type: 'summary' })).toEqual({ ...READY, series: { count: 5, active: 1 } })
  })

  it('opens their page, goes back to the wallet, and keeps the page open when the wallet\'s balances land', async () => {
    const ctx = setup()
    ctx.setSeries(SERIES)
    expect(await ctx.ask({ type: 'series' })).toEqual({ state: 'series', series: SERIES })
    ctx.balancesLanded()
    await later()
    expect(ctx.sent.at(-1)?.payload).toEqual({ state: 'series', series: SERIES })
    expect(await ctx.ask({ type: 'back' })).toEqual({ ...READY, series: { count: 2, active: 1 } })
  })

  it('pushes the page again when a series moves while it is open, and nothing while another page is', async () => {
    const ctx = setup()
    await ctx.ask({ type: 'series' })
    ctx.setSeries(SERIES)
    expect(ctx.sent.at(-1)).toEqual({ channel: WALLET_POPOVER_CHANGED_CHANNEL, payload: { state: 'series', series: SERIES } })
    const other = setup()
    await other.ask({ type: 'payments' })
    other.setSeries(SERIES)
    await later()
    expect(other.sent).toEqual([])
  })

  it('draws the wallet again for a series that starts or ends, and not for each step it takes', async () => {
    const ctx = setup()
    await ctx.ask({ type: 'summary' })
    ctx.setSeries(SERIES)
    await later()
    expect(ctx.sent.at(-1)?.payload).toEqual({ ...READY, series: { count: 2, active: 1 } })
    const drawn = ctx.sent.length
    ctx.setSeries({ ...SERIES, items: [{ ...GOING, now: 'Sending step 3 of 3.' }, OVER] })
    await later()
    expect(ctx.sent).toHaveLength(drawn)
    ctx.setSeries({ items: [{ ...GOING, status: 'done', actions: [] }, OVER], active: 0, hidden: 0 })
    await later()
    expect(ctx.sent.at(-1)?.payload).toEqual({ ...READY, series: { count: 2, active: 0 } })
  })

  it('stops a series by the id the view gave it, once, and answers the page as it stands then', async () => {
    const ctx = setup()
    ctx.setSeries(SERIES)
    expect(await ctx.ask({ type: 'stopSeries', series: 's1' })).toEqual({ state: 'series', series: SERIES })
    expect(ctx.stopSeries).toHaveBeenCalledTimes(1)
    expect(ctx.stopSeries).toHaveBeenCalledWith('s1')
  })

  it('stops nothing for an id the view did not give, one that is not a string, or a series that is over', async () => {
    const ctx = setup()
    ctx.setSeries(SERIES)
    for (const series of ['s3', '', 12, null, undefined, { id: 's1' }, ['s1'], 's2', 'S1', ' s1']) await ctx.ask({ type: 'stopSeries', series })
    expect(ctx.stopSeries).not.toHaveBeenCalled()
    await ctx.ask({ type: 'stopSeries' })
    expect(ctx.stopSeries).not.toHaveBeenCalled()
  })

  it('stops nothing before the view lists a series, and nothing for a series that left the list', async () => {
    const ctx = setup()
    await ctx.ask({ type: 'stopSeries', series: 's1' })
    ctx.setSeries(SERIES)
    ctx.setSeries({ items: [OVER], active: 0, hidden: 0 })
    await ctx.ask({ type: 'stopSeries', series: 's1' })
    expect(ctx.stopSeries).not.toHaveBeenCalled()
  })

  it('names only the id: a value, an address or a count in the command is never read', async () => {
    const ctx = setup()
    ctx.setSeries(SERIES)
    await ctx.ask({ type: 'stopSeries', series: 's1', id: 's2', site: 'evil.example', all: true, owner: 'x' })
    expect(ctx.stopSeries.mock.calls).toEqual([['s1']])
  })

  it('answers a Stop of a series the record could no longer stop with the page as it stands', async () => {
    const ctx = setup()
    ctx.setSeries(SERIES)
    ctx.stopSeries.mockReturnValueOnce(false)
    expect(await ctx.ask({ type: 'stopSeries', series: 's1' })).toEqual({ state: 'series', series: SERIES })
  })

  it('stops listening for series when the popover is gone, and draws nothing after', async () => {
    const ctx = setup()
    await ctx.ask({ type: 'series' })
    ctx.unregister()
    expect(ctx.stoppedSeries).toHaveBeenCalledTimes(1)
    ctx.setSeries(SERIES)
    await later()
    expect(ctx.sent).toEqual([])
  })
})

describe('the two presses of a Dismiss that carries a risk, decided in main', () => {
  afterEach(() => { vi.useRealTimers() })

  it('does not dismiss on a press that no arm came before', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const ctx = riskySetup()
    expect(armedIn(await ctx.ask({ type: 'dismiss', payment: 'p1' }))).toEqual([undefined])
    expect(ctx.dismiss).not.toHaveBeenCalled()
  })

  it('refuses a double-click, and honours the second press once the gap has passed since the first', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const ctx = riskySetup()
    expect(armedIn(await ctx.ask({ type: 'armDismiss', payment: 'p1' }))).toEqual([true])
    ctx.advance(30)
    expect(armedIn(await ctx.ask({ type: 'dismiss', payment: 'p1' }))).toEqual([true])
    expect(ctx.dismiss).not.toHaveBeenCalled()
    ctx.advance(DISMISS_GAP_MS)
    await ctx.ask({ type: 'dismiss', payment: 'p1' })
    expect(ctx.dismiss).toHaveBeenCalledExactlyOnceWith('p1')
  })

  it('refuses a press after the arm timed out, and draws the page again without the arm when it does', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const ctx = riskySetup()
    await ctx.ask({ type: 'payments' })
    expect(armedIn(await ctx.ask({ type: 'armDismiss', payment: 'p1' }))).toEqual([true])
    const before = ctx.sent.length
    ctx.advance(DISMISS_ARM_MS - 10)
    expect(ctx.sent).toHaveLength(before)
    ctx.advance(20)
    expect(armedIn(ctx.sent.at(-1)?.payload)).toEqual([undefined])
    await ctx.ask({ type: 'dismiss', payment: 'p1' })
    expect(ctx.dismiss).not.toHaveBeenCalled()
  })

  it('disarms an item that changed, and one that left the panel and came back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const ctx = riskySetup()
    await ctx.ask({ type: 'armDismiss', payment: 'p1' })
    ctx.setPayments({ items: [{ ...SENT, now: 'Now: a node shows it' }], active: 1 })
    ctx.advance(DISMISS_GAP_MS)
    await ctx.ask({ type: 'dismiss', payment: 'p1' })
    expect(ctx.dismiss).not.toHaveBeenCalled()
    await ctx.ask({ type: 'armDismiss', payment: 'p1' })
    ctx.setPayments({ items: [], active: 0 })
    ctx.setPayments({ items: [{ ...SENT, now: 'Now: a node shows it' }], active: 1 })
    ctx.advance(DISMISS_GAP_MS)
    await ctx.ask({ type: 'dismiss', payment: 'p1' })
    expect(ctx.dismiss).not.toHaveBeenCalled()
  })

  it('arms only an item that offers Dismiss with a risk, and dismisses one that carries none at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { dismissRisk: _risk, ...rest } = SENT
    const plain: PaymentItemView = { ...rest, id: 'p2' }
    const waiting: PaymentItemView = { ...SENT, id: 'p3', actions: ['ask-again'] }
    const ctx = riskySetup([SENT, plain, waiting])
    expect(armedIn(await ctx.ask({ type: 'armDismiss', payment: 'p2' }))).toEqual([undefined, undefined, undefined])
    expect(armedIn(await ctx.ask({ type: 'armDismiss', payment: 'p3' }))).toEqual([undefined, undefined, undefined])
    expect(armedIn(await ctx.ask({ type: 'armDismiss', payment: 'nothing' }))).toEqual([undefined, undefined, undefined])
    expect(armedIn(await ctx.ask({ type: 'armDismiss', payment: 7 }))).toEqual([undefined, undefined, undefined])
    await ctx.ask({ type: 'dismiss', payment: 'p2' })
    expect(ctx.dismiss).toHaveBeenCalledExactlyOnceWith('p2')
  })
})
