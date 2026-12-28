// Unit coverage for undriven-shell.ts's refusal: on a Linux desktop a shell that does not come through scripts/run/run-headless.mjs opens a
// window on the person's screen, so `startUndriven` throws what `visibleDesktopRefusal` says before it spawns anything, as
// `launchElectron` does. No Electron: the working directory below does not exist, so a start that got past the refusal would fail to
// spawn instead of opening a window.
import { describe, expect, it } from 'vitest'
import { visibleDesktopRefusal } from './launch-env.mjs'
import { startUndriven } from './undriven-shell.js'

const NO_SUCH_DIRECTORY = '/orivon-no-such-directory'

// The refusal exists on Linux only (`visibleDesktopRefusal`), so on another system there is nothing to refuse.
describe.skipIf(process.platform !== 'linux')('startUndriven', () => {
  it.each([
    ['an X display', { DISPLAY: ':0' }],
    ['a Wayland socket', { WAYLAND_DISPLAY: 'wayland-0' }]
  ])('refuses a desktop it would open a window on (%s), before it spawns, as launchElectron does', async (_label, env) => {
    const refusal = visibleDesktopRefusal(env)
    expect(refusal).toMatch(/run-headless/)
    await expect(startUndriven({ profile: '/orivon-no-such-profile', env, cwd: NO_SUCH_DIRECTORY })).rejects.toThrow(refusal as string)
  })
})
