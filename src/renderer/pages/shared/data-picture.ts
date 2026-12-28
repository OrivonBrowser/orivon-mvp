// The one shape of picture a page sets from what main sent: the `data:` URL that the vetting of an icon yields, checked again where it is drawn.

const PICTURE = /^data:image\/(?:png|webp|x-icon|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/

/** `url` when it is such a picture, else undefined: the page then draws a letter tile. */
export const pictureOf = (url: string | undefined): string | undefined => url !== undefined && PICTURE.test(url) ? url : undefined
