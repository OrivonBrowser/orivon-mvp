// The sheet that keeps a page's `<orivon-mark>` elements as the browser draws them. Inserted as a user-origin sheet, whose
// `!important` declarations outrank every author declaration, inline style and running animation, and which the page can
// neither list nor remove. It is hardening and not a boundary: it reaches the element and the span the watcher draws into,
// never an ancestor of them, so a page can still hide, cover or distort a mark through the ancestors (ADR-0210-a-web3site-places-a-web3-mark-the-browser-draws).

/**
 * Every property that hides, moves, recolours or starves of events an element and is not about the page's layout. A property
 * that hides an element and is missing here is a way to hide the mark, so the list is kept with the engine.
 */
export const GUARDED = [
  'filter:none', 'opacity:1', 'transform:none', 'scale:none', 'rotate:none', 'translate:none', 'clip-path:none', 'clip:auto',
  'mask-image:none', 'mix-blend-mode:normal', 'content-visibility:visible', 'pointer-events:auto', 'zoom:1'
] as const

/**
 * Every inherited text property that changes what a drawn label reads as, set to the browser's own value on the span, so the
 * closed root below it inherits these and not the page's. `font-family` is generic keywords: an `@font-face` cannot redefine
 * one, as it can the name of a family. `all: initial` before them resets every other property of the span, so a property
 * missing here is still the browser's; this list is what the end-to-end spec reads back.
 */
export const TEXT = [
  'font-family:system-ui,sans-serif', '-webkit-text-fill-color:currentcolor', '-webkit-text-stroke:0', '-webkit-text-security:none',
  'text-shadow:none', 'text-transform:none', 'text-indent:0', 'letter-spacing:normal', 'word-spacing:normal',
  'font-feature-settings:normal', 'font-variant:normal', 'font-variation-settings:normal', 'direction:ltr', 'unicode-bidi:normal'
] as const

const important = (declarations: readonly string[]): string => declarations.map((declaration) => `${declaration}!important`).join(';')

/**
 * `attr` is the attribute the watcher marks the span it makes with, a name made fresh for each document. The element is
 * the page's to size, so a size it gives wins over the default here (a user-origin declaration without `!important` loses
 * to an author one); the element's own children are for a browser that does not know it and are not drawn.
 */
export function markGuardCss (attr: string): string {
  return [
    `orivon-mark{${important(['display:inline-block', 'visibility:visible', 'overflow:hidden', 'font-size:0', 'line-height:0', ...GUARDED])};width:12rem;height:20px}`,
    'orivon-mark[size="s"]{height:18px}',
    `orivon-mark>:not([${attr}]){${important(['display:none'])}}`,
    `orivon-mark>[${attr}]{${important(['all:initial', 'display:block', 'visibility:visible', 'overflow:hidden', 'width:100%', 'height:100%', ...GUARDED, ...TEXT])}}`
  ].join('\n')
}
