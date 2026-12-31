// What the words of a page call a host: the name it stands for where it is one written with a sign (`alice@place`), else the host itself.
import { NAME_FORMS } from '../../name-forms.js'

export function shownHost (host: string): string {
  const written = NAME_FORMS.writtenOf(host)
  return written === undefined ? host : written.before + written.name
}
