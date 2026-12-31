// What a front does for a plain request to the server of a name written with a sign (`alice@place`, whose host is `alice--place.<namespace>`): the server answers only
// when `Host` is the written name, and it may redirect to another such name, written that way, which no browser can follow. The marks travel with the socket an opener
// hands over, as `front.ts`'s own marks do. Electron-free.

import type { Socket } from 'node:net'
import { NAME_FORMS } from '../../protocols/name-forms.js'

export interface WrittenAsked {
  /** What `Host` says; undefined keeps the address the request line names. */
  readonly host: string | undefined
}

const asked = new WeakMap<Socket, WrittenAsked>()

/** Marks `socket`, a connection to the server of a name written with a sign, as one whose request and answer are spelled for it. */
export function writtenStream (socket: Socket, host: string | undefined): Socket {
  asked.set(socket, { host })
  return socket
}

export const writtenAskedOf = (socket: Socket): WrittenAsked | undefined => asked.get(socket)

/**
 * A `Location` value of the server of `from` whose authority is a written name of a form in force, as the same value at the name's host; any other value as it is.
 * Two resolvers may use one sign: the name is then one of the name system `from` is of.
 */
export function hostLocation (value: string, from: string): string {
  const match = /^((?:https?:)?\/\/)([^/?#]*)([^]*)$/i.exec(value)
  if (match === null) return value
  const [, scheme = '', authority = '', rest = ''] = match
  const readings = NAME_FORMS.read(authority).filter((each) => each.rest === '')
  const reading = readings.find((each) => from.toLowerCase().endsWith(each.form.namespace)) ?? readings[0]
  return reading === undefined ? value : `${scheme}${reading.host}${rest}`
}
