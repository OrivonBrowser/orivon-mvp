// What the Private page says, as data: the same page for an ordinary private window and for one that goes through one tunnel only.
// Pure, so the words are tested without a DOM.

/** The name of the tunnel the window is held to; undefined for an ordinary private window. */
export type PrivateTunnel = string | undefined

export interface PrivateWords {
  readonly title: string
  readonly lead: string
  readonly keeps: readonly string[]
  readonly keepsNot: readonly string[]
  readonly hidesNot: readonly string[]
  readonly another: string
}

/** A file still open as the window closes (Windows) is removed by the next start. */
const LEFTOVERS = 'Anything that cannot be deleted then goes the next time Orivon starts.'

const KEEPS = [
  'Cookies, site data and the cache of the sites you visit.',
  'The permissions you give sites. Each is asked for again, and none carries over from your profile.',
  'The files you pick for a site to use, and what a site stores here.',
  'Your bookmarks and zoom levels, if you make any: they are deleted with the window.',
  'Web3sites work here as anywhere, but start with no permissions and no files of their own.'
] as const

const KEEPS_NOT = [
  'A history of the pages you visit.',
  'Usage statistics: none are collected or sent.',
  'Your identity key. Web3sites that ask for it get a new one for this window, and cannot save secrets with it.'
] as const

const HIDES_NOT = [
  'Your network address: sites, and whoever runs your network, still see where you connect from.',
  'Files you download: they stay on your computer.',
  'Who you are to a site you sign in to.'
] as const

export function privateWords (tunnel: PrivateTunnel): PrivateWords {
  if (tunnel !== undefined) {
    return {
      title: `You are in a private window with ${tunnel}`,
      lead: `Every page and everything Orivon sends for itself goes through ${tunnel}, and everything this window kept is deleted when you close its last window. ${LEFTOVERS} The tunnel cannot be turned off here.`,
      keeps: KEEPS,
      keepsNot: KEEPS_NOT,
      hidesNot: [
        'Your network address from the tunnel\'s own servers: they see this computer\'s address, and the sites you reach see only the address the tunnel gives.',
        'Files you download: they stay on your computer.',
        'Who you are to a site you sign in to.'
      ],
      another: `Open another private window with ${tunnel}`
    }
  }
  return {
    title: 'You are in a private window',
    lead: `It starts empty, and everything it holds is deleted when you close its last window. ${LEFTOVERS}`,
    keeps: KEEPS,
    keepsNot: KEEPS_NOT,
    hidesNot: HIDES_NOT,
    another: 'Open another private window'
  }
}
