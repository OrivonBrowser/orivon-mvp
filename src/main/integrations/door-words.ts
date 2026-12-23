// What the install, Replace and update questions say of the names pages find a Crypto under, and of what a Crypto learns by answering a coin.
import type { Integration } from '../../contracts/index.js'

/** What a Crypto sees, and whom it can tell: a page of a site that holds nothing of the coin is answered by the browser itself (`../wallet/page-door-quiet.ts`). */
export const CRYPTO_SEES = 'It sees which sites use this coin, and can tell a site you connect what it knows.'

const lineOf = (name: string): string => `Sites find it as window.${name}.`

const namesOf = (declaration: Integration): readonly string[] => declaration.type === 'crypto' ? (declaration.page ?? []).map((door) => door.name) : []

/** One line for each name the declaration takes in a page; none for a type that takes none. */
export const doorLines = (declaration: Integration): readonly string[] => namesOf(declaration).map(lineOf)

/** One line for each name `next` takes that `installed` did not. */
export const addedDoorLines = (installed: Integration, next: Integration): readonly string[] => namesOf(next).filter((name) => !namesOf(installed).includes(name)).map(lineOf)
