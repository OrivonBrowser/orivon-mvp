// The words the Unpacked view says: what loading a folder is for, what each line of a folder's card is called and how its state reads.
import type { UnpackedState } from './unpacked-model.js'

export const UNPACKED_LABEL = 'Unpacked'

export const UNPACKED_TITLE = 'Unpacked integrations'

export const UNPACKED_BLURB = 'Load a folder on this computer as an integration, through the normal install. For developers: what runs is the copy taken when the folder is loaded, never the live folder.'

export const ADD_FOLDER = 'Add folder...'

/** Said in place of the view in a private window, where no folder is loaded. */
export const NOT_IN_THIS_WINDOW = 'Unpacked integrations are not available in this window'

/** Said in place of the view by a build that has no switch for the feature. */
export const NOT_IN_THIS_BUILD = 'This build of Orivon has no switch for unpacked integrations.'

/** What the view says with the switch on and no folder: the code in the middle is the file a folder must hold. */
export const EMPTY_BEFORE = 'No folders yet. Add folder... reads a site folder with a '
export const EMPTY_FILE = '.well-known/orivon.json'
export const EMPTY_AFTER = ' and installs it as a site would be.'

/** What follows the host on a card: where a code the folder defines must end. */
export const HOST_HINT = 'a code you define yourself ends in @ this host while the folder is loaded'

/** What the first press of a card's Remove says; the Integrations pages say it the same way everywhere ("Press again to remove"). */
export const REMOVE_WORDS = 'Remove'
export const REMOVE_ARMED_WORDS = 'Press again to remove'

/** What a card's Reload and Remove say while they work, which takes seconds: the folder is read, the install's checks and tests run, and the host starts. */
export const RELOADING_WORDS = 'Reloading...'
export const REMOVING_WORDS = 'Removing...'

export const COPIED = 'Copied'
export const COPY_FAILED = 'Orivon could not copy the log to the clipboard.'

/** The line a card's state reads: the folder as it was loaded, as it is now, or why its last try was refused. */
export function stateWords (state: UnpackedState): string {
  switch (state.kind) {
    case 'loaded': return `Loaded ${String(state.count)} ${state.count === 1 ? 'integration' : 'integrations'}`
    case 'changed': return 'Changed since the last load'
    case 'not-found': return 'Folder not found'
    case 'refused': return state.words
  }
}
