import type { Section } from '../model.js'
import type { SettingsState } from '../state.js'
import { STORE_UPDATES } from '../updates-state.js'
import { aboutSystemRows } from './about-system.js'

const fromStore = (state: SettingsState): boolean => state.about?.updatesFromStore === true
const unavailable = (state: SettingsState): string | undefined => state.updates.auto()?.unavailable
/** Whether the automatic update has a switch to offer: not where the Store delivers, nor on a copy that cannot replace itself. */
const selfUpdates = (state: SettingsState): boolean => !fromStore(state) && unavailable(state) === undefined

export const about: Section = {
  id: 'about',
  title: 'About',
  rows: [
    { id: 'about-version', label: 'Orivon', keywords: ['version', 'build', 'release'], control: { type: 'info', text: (state) => state.about?.version ?? '' } },
    { id: 'about-chromium', label: 'Chromium', keywords: ['engine', 'version'], control: { type: 'info', text: (state) => state.about?.chromium ?? '' } },
    { id: 'about-electron', label: 'Electron', keywords: ['runtime', 'version'], control: { type: 'info', text: (state) => state.about?.electron ?? '' } },
    { id: 'about-platform', label: 'System', keywords: ['os', 'platform', 'linux', 'windows', 'mac'], control: { type: 'info', text: (state) => state.about?.platform ?? '' } },
    {
      id: 'about-user-agent',
      label: 'How sites see this browser',
      help: 'The User-Agent your browser sends. It reads as an ordinary Chrome.',
      keywords: ['user agent', 'user-agent', 'ua', 'identify'],
      control: { type: 'info', text: (state) => state.about?.userAgent ?? '' }
    },
    {
      id: 'updates-install',
      label: 'Update Orivon automatically',
      help: 'Orivon downloads a new version in the background and installs it when you close the browser. Turn it off and it only tells you.',
      keywords: ['update', 'upgrade', 'automatic', 'install', 'download', 'background'],
      control: { type: 'toggle', key: 'updates.install' },
      visible: selfUpdates
    },
    {
      id: 'updates-unavailable',
      label: 'Automatic updates',
      keywords: ['update', 'upgrade', 'automatic', 'install'],
      control: { type: 'info', text: (state) => unavailable(state) ?? '' },
      visible: (state) => !fromStore(state) && unavailable(state) !== undefined
    },
    {
      id: 'updates-check',
      label: 'Look for updates',
      help: 'Orivon asks latest.orivonstack.eth and GitHub whether a newer release exists. This is what finds updates: turn it off and Orivon neither tells you about one nor downloads it.',
      keywords: ['update', 'upgrade', 'release', 'version', 'new', 'automatic'],
      control: { type: 'toggle', key: 'updates.check' },
      visible: (state) => !fromStore(state)
    },
    {
      id: 'updates-github',
      label: 'Get updates from GitHub when latest.orivonstack.eth does not answer',
      help: 'An update is installed only when Orivon\'s own key signed it, wherever it comes from. GitHub sees your network address.',
      keywords: ['update', 'github', 'download', 'fallback'],
      control: { type: 'toggle', key: 'updates.github' },
      visible: selfUpdates
    },
    {
      id: 'updates-state',
      label: 'Update',
      keywords: ['update', 'download', 'ready', 'progress'],
      control: { type: 'info', text: (state) => state.updates.auto()?.words ?? '' },
      visible: (state) => !fromStore(state) && (state.updates.auto()?.words ?? '') !== ''
    },
    {
      id: 'updates-restart',
      label: 'Restart to update',
      keywords: ['update', 'restart', 'install'],
      control: { type: 'action', label: 'Restart now', run: async (state) => { await state.updates.restart() } },
      visible: (state) => !fromStore(state) && state.updates.auto()?.state === 'ready' && state.updates.auto()?.waiting !== true
    },
    {
      id: 'updates-store',
      label: 'Updates',
      keywords: ['update', 'upgrade', 'store', 'microsoft'],
      control: { type: 'info', text: () => STORE_UPDATES },
      visible: fromStore
    },
    {
      id: 'updates-now',
      label: 'Check now',
      keywords: ['update', 'upgrade', 'latest'],
      control: { type: 'action', label: 'Check for an update', run: async (state) => { await state.updates.check() } },
      visible: (state) => state.profiles?.isPrivate !== true && !fromStore(state)
    },
    {
      id: 'updates-result',
      label: 'Latest release',
      keywords: ['update', 'latest', 'version'],
      control: { type: 'info', text: (state) => state.updates.words() },
      visible: (state) => state.updates.words() !== '' && state.updates.available() === null
    },
    {
      id: 'updates-report',
      label: 'The look did not work',
      help: 'Opens the report form with this problem chosen. Nothing is sent until you press Send.',
      keywords: ['update', 'report', 'problem', 'bug', 'failed', 'offline'],
      control: { type: 'action', label: 'Report this problem', run: async (state) => { await state.updates.report() } },
      visible: (state) => state.updates.failed()
    },
    {
      id: 'about-whats-new',
      label: 'What\'s new in this version',
      help: 'The changes this version of Orivon brought.',
      keywords: ['changes', 'changelog', 'release notes', 'new', 'version'],
      control: { type: 'action', label: 'Show what\'s new', run: async (state) => { await state.openPage('about', '/whats-new') } }
    },
    ...aboutSystemRows,
    {
      id: 'reset-all',
      label: 'Reset every setting',
      help: 'Puts every setting back to its default. Your bookmarks, permissions and site data are not touched.',
      keywords: ['restore', 'defaults', 'factory', 'clear'],
      control: { type: 'action', label: 'Reset all settings', confirm: 'Click again to reset', danger: true, run: async (state) => { await state.resetAll() } }
    }
  ]
}
