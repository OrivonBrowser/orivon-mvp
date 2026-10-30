// The second of two sites that declare the same shared library; see ../libraries/site.mjs.
import { librarySite } from '../libraries/site.mjs'

export const LIBRARY_SITE_B = 'library-b'

export const librarySiteBFiles = () => librarySite(LIBRARY_SITE_B)
