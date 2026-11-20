// The glyphs of a link scheme's three choices where no integration's mark stands for one: a question for asking each time, a screen for the system's
// app, and a plug for the choice that has no integration to open it yet. Built as every icon of these pages is (`../../shared/icons.ts`); the paths are
// lucide's (ISC licence, https://lucide.dev), ported by hand.
import { icon } from '../../shared/icons.js'
import { path } from '../../shared/svg-primitives.js'

/** A circled question mark: the browser asks. */
export function askIcon (): SVGSVGElement {
  return icon((el) => { el.append(path('M21 12a9 9 0 1 0-18 0a9 9 0 1 0 18 0', '2'), path('M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3', '2'), path('M12 17h.01', '2')) })
}

/** A screen: the system's own app. */
export function systemIcon (): SVGSVGElement {
  return icon((el) => { el.append(path('M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', '2'), path('M8 21h8M12 17v4', '2')) })
}

/** A plug: an integration that is not there yet. */
export function plugIcon (): SVGSVGElement {
  return icon((el) => {
    el.append(path('M19.4 7.9c-.05.32.06.65.29.88l1.57 1.57a2.4 2.4 0 0 1 0 3.4l-1.6 1.6a1 1 0 0 1-.84.28c-.47-.07-.8-.48-.97-.93a2.5 2.5 0 1 0-3.2 3.2c.45.17.86.5.93.97a1 1 0 0 1-.28.84l-1.6 1.6a2.4 2.4 0 0 1-3.4 0l-1.57-1.57a1 1 0 0 0-.88-.29c-.49.07-.84.5-1.02.97a2.5 2.5 0 1 1-3.24-3.24c.47-.18.9-.53.97-1.02a1 1 0 0 0-.29-.88L2.7 13.7a2.4 2.4 0 0 1 0-3.4l1.53-1.53c.24-.24.58-.35.92-.3.51.08.88.53 1.07 1.01a2.5 2.5 0 1 0 3.26-3.26c-.48-.2-.93-.56-1.01-1.07-.05-.34.06-.68.3-.92L10.3 2.7a2.4 2.4 0 0 1 3.4 0l1.57 1.57c.23.23.56.34.88.29.49-.07.84-.5 1.02-.97a2.5 2.5 0 1 1 3.24 3.24c-.47.18-.9.53-.97 1.02z', '2'))
  })
}
