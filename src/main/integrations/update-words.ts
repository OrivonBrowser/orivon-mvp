// The sentences the updates of installed integrations tell the person and the report.

/** What the person is told when they review an integration whose list and record disagree because an update could not be taken back completely: nothing says which files its declaration belongs to. */
export const UPDATE_UNDONE = 'An update of this integration could not be taken back completely, so what is listed no longer matches what you accepted for it. It stays off. Remove it and add it again.'

/** What a reload answers when the files are the ones already running. */
export const UNCHANGED = 'Nothing changed since the last load'

/** What a reload answers when the integrations of the place it was asked for are gone. */
export const NOTHING_LOADED = 'Nothing is loaded from there now, so there is nothing to reload.'

/** What a reload answers when the integrations changed under it while the person was asked. */
export const CHANGED_WHILE_ASKED = 'The integrations changed while you were asked, so nothing was reloaded. Try again.'

/** The words a report carries when the integrations of a site are held back: fixed, since a report names no site. */
export const HELD_BACK = 'An integration this version of Orivon cannot read runs from the files of a site, so the integrations of that site are not updated.'

/** What a report says of a version whose files did not pass their checks at a look, so the earlier files keep running: fixed, since a report names no site. */
export const NOT_APPLIED = 'An update of an integration was not applied because its new files did not pass their checks, so the earlier files keep running.'

/** What the person is told when an update they pressed could not go on because the name behind the site was not proven. */
export const NOT_PROVEN = 'Who publishes this site could not be proven just now, so nothing was updated. Try again when the Ethereum node has synced.'
