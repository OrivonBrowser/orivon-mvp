// The wallet popover's command door over a runner and a clock of the test's own, so that a test presses Dismiss as the panel does: the first press asks main to arm the item, and
// main honours the second only after the gap (`src/main/wallet/dismiss-arm.ts`).
import { vi } from 'vitest'
import { registerWalletPopoverIpc } from '../../wallet/wallet-popover-ipc.js'
import type { WalletPopoverActions, WalletPopoverCommand } from '../../wallet/wallet-popover-ipc.js'
import type { PaymentRunner } from '../runner.js'

const PANEL_URL = 'file:///app/wallet-popover/index.html?role=wallet'

export function popoverOver (runner: Pick<PaymentRunner, 'view' | 'askAgain' | 'dismiss' | 'letGo' | 'setAside'>) {
  let at = 5_000_000
  const frame = { url: PANEL_URL }
  let handler: ((event: unknown, command: WalletPopoverCommand) => Promise<unknown>) | undefined
  const panel = {
    mainFrame: frame,
    isDestroyed: () => false,
    send: () => {},
    ipc: { handle: (_channel: string, fn: typeof handler) => { handler = fn } }
  }
  const actions: WalletPopoverActions = {
    summary: { build: async () => { throw new Error('no wallet in this test') }, addressOf: (to) => `orivon://wallet/${to}` },
    payments: { view: runner.view, askAgain: runner.askAgain, dismiss: runner.dismiss, letGo: runner.letGo, setAside: runner.setAside, onChange: () => () => {} },
    series: { view: () => ({ items: [], active: 0, hidden: 0 }), stop: () => false, onChange: () => () => {} },
    onBalances: () => () => {},
    copy: vi.fn(),
    openPage: vi.fn(),
    openSettings: vi.fn(),
    close: vi.fn()
  }
  const stop = registerWalletPopoverIpc(panel as never, PANEL_URL, actions, () => {}, () => at)
  const ask = async (command: WalletPopoverCommand): Promise<unknown> => await (handler as NonNullable<typeof handler>)({ senderFrame: frame }, command)
  return {
    /** The first press of a Dismiss that carries a risk: the panel asks main to show the risk and wait. */
    arm: async (payment: string): Promise<unknown> => await ask({ type: 'armDismiss', payment }),
    /** A press of Dismiss on an item that is armed, or on one that carries no risk. */
    dismiss: async (payment: string): Promise<unknown> => await ask({ type: 'dismiss', payment }),
    /** Time passes for main's gap between the two presses. */
    advance: (ms: number): void => { at += ms },
    stop
  }
}
