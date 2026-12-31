// The offers of the name resolvers: one for each form in force that the typed text fits. Read from the table this computer holds, so no key press asks a resolver anything.

import { NAME_FORMS } from '../../protocols/name-forms.js'
import type { NameOffers } from './name-offers.js'

export const formOffers: NameOffers = (text) => NAME_FORMS.read(text).map(({ before, name, rest, host, form }) => ({
  title: `${before}${name}${rest}`,
  url: new URL(`http://${host}${rest === '' ? '/' : rest}`).href,
  by: form.by,
  // The integration's own icon is read from its files and vetted, which is not done while a key waits.
  icon: null
}))
