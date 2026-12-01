import { getMultipleNodes } from './getMultipleNodes';

const tagArray = ['pattern', 'svg:pattern'];

/**
 * Parses an SVG document, returning all of the pattern declarations found in it
 * @param {Document} doc SVG document to parse
 * @return {Record<string, SVGPatternElement>} Pattern definitions; key corresponds to the element id, value is the pattern element
 */
export function getPatternDefs(
  doc: Document,
): Record<string, SVGPatternElement> {
  const elList = getMultipleNodes(doc, tagArray);
  const patternDefs: Record<string, SVGPatternElement> = {};
  elList.forEach((el) => {
    const id = el.getAttribute('id');
    if (id) {
      patternDefs[id] = el as SVGPatternElement;
    }
  });
  return patternDefs;
}
