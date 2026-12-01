// Element building without innerHTML: every string reaches the panel as text or as an attribute value, so a device's name, a refusal's
// words or a key read from a code can never become markup.

const SVG = 'http://www.w3.org/2000/svg'

/**
 * @typedef {Node | string | null | undefined | false | Child[]} Child
 * @typedef {{ class?: string, text?: string, on?: Record<string, (event: any) => void>, [attribute: string]: any }} Props
 */

function apply (node, props, children) {
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.setAttribute('class', value)
    else if (key === 'text') node.textContent = value
    else if (key === 'on') for (const [name, handler] of Object.entries(value)) node.addEventListener(name, handler)
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue
    node.append(child)
  }
  return node
}

/**
 * @param {string} tag
 * @param {Props} [props]
 * @param {...Child} children
 * @returns {HTMLElement}
 */
export function el (tag, props = {}, ...children) {
  return apply(document.createElement(tag), props, children)
}

/** An SVG element, made in the SVG namespace. */
export function svg (tag, props = {}, ...children) {
  return apply(document.createElementNS(SVG, tag), props, children)
}

/** Replaces everything inside `parent`. @param {Element} parent @param {...Child} children */
export function fill (parent, ...children) {
  parent.replaceChildren(...children.flat(Infinity).filter((child) => child !== undefined && child !== null && child !== false))
}

/** Sets the text of a node only when it differs, so a live region is not announced again for the same words. */
export function setText (node, text) {
  if (node.textContent !== text) node.textContent = text
}
