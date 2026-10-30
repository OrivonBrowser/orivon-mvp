// The first of two sites that declare the same shared library; see ../libraries/site.mjs.
import { librarySite } from '../libraries/site.mjs'

export const LIBRARY_SITE_A = 'library-a'

export const librarySiteAFiles = () => librarySite(LIBRARY_SITE_A)
