import type { Row } from '../../model.js'
import type { GraphicsPart } from '../../graphics-part.js'
import { RESTART_HELP, restartHelp } from '../../restart-help.js'
import type { SettingsState } from '../../state.js'

const GROUP = 'Graphics'
const KEY = 'graphics.webgpuOnX11'

const HELP = 'Turns on WebGPU for games and apps that need it. Choosing Grant WebGPU when a site asks turns this on too; setting a site to Allow in Settings or from the address bar does not. It may use more battery, and on some laptops videos can go blank. Read when Orivon starts.'
const REVERTED = 'Orivon turned this off because graphics stopped working while it was on.'

const TWO_KEY = 'graphics.webgpuTwoCards'
const TWO_HELP = 'This computer has two graphics cards and a Wayland desktop. WebGPU, for games and apps, works when Orivon lets its graphics see only the card that draws the screen. If graphics look wrong, turn this off. Read when Orivon starts.'

const graphics = (state: SettingsState): GraphicsPart => state.part<GraphicsPart>('graphics')
const offered = (state: SettingsState): boolean => graphics(state).offered

const twoCards = (state: SettingsState): boolean => graphics(state).twoCards.offered

/** The row that starts Orivon again, shown once `key` differs from what this run started with. */
function restartRow (id: string, key: string, offeredBy: (state: SettingsState) => boolean): Row {
  return {
    id,
    group: GROUP,
    label: 'Start again to apply',
    help: RESTART_HELP,
    helpFor: restartHelp,
    keywords: ['restart', 'relaunch', 'apply', 'webgpu', 'graphics'],
    control: {
      type: 'action',
      label: 'Restart Orivon',
      run: async (state) => { await state.request('app', { type: 'relaunch' }) }
    },
    visible: (state) => offeredBy(state) && state.isChangedSinceStart(key) && state.profiles?.isPrivate !== true
  }
}

/** Rows spread into Performance, so a feature adds its rows here and edits no other file. Each pair exists only where main offers its choice. */
export const graphicsRows: readonly Row[] = [
  {
    id: 'webgpu-on-x11',
    group: GROUP,
    label: 'Use the graphics card for WebGPU on X11',
    help: HELP,
    helpFor: (state) => graphics(state).revert === null || state.value(KEY) === true ? HELP : `${HELP} ${REVERTED}`,
    keywords: ['webgpu', 'gpu', 'graphics', 'vulkan', 'x11', 'xorg', 'linux', 'games', 'local models', 'battery', 'video', 'hardware'],
    control: { type: 'toggle', key: KEY, locked: (state) => state.profiles?.isPrivate === true },
    visible: offered
  },
  restartRow('webgpu-on-x11-restart', KEY, offered),
  {
    id: 'webgpu-two-cards',
    group: GROUP,
    label: 'Use the screen\'s graphics card for WebGPU',
    help: TWO_HELP,
    helpFor: (state) => graphics(state).twoCards.revert === null || state.value(TWO_KEY) === true ? TWO_HELP : `${TWO_HELP} ${REVERTED}`,
    keywords: ['webgpu', 'gpu', 'graphics', 'vulkan', 'wayland', 'nvidia', 'intel', 'linux', 'games', 'laptop'],
    control: { type: 'toggle', key: TWO_KEY, locked: (state) => state.profiles?.isPrivate === true },
    visible: twoCards
  },
  restartRow('webgpu-two-cards-restart', TWO_KEY, twoCards)
]
