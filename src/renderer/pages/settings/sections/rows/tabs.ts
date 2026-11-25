import type { Row } from '../../model.js'

/** The Tabs and windows group of Behavior. */
export const tabsRows: readonly Row[] = [
  {
    id: 'last-tab-closed',
    group: 'Tabs and windows',
    label: 'When I close the last tab',
    keywords: ['window', 'quit', 'exit', 'empty'],
    control: {
      type: 'choice',
      key: 'tabs.lastTabClosed',
      options: [
        { value: 'closeWindow', label: 'Close the window' },
        { value: 'newTab', label: 'Open a new tab' }
      ]
    }
  }
]
