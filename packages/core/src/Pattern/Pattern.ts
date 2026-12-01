import { config } from '../config';
import { iMatrix } from '../constants';
import type { Abortable, TCrossOrigin, TMat2D, TSize } from '../typedefs';
import { ifNaN } from '../util/internals/ifNaN';
import { uid } from '../util/internals/uid';
import { loadImage } from '../util/misc/objectEnlive';
import { pick } from '../util/misc/pick';
import { toFixed } from '../util/misc/toFixed';
import {
  createScaleMatrix,
  createTranslateMatrix,
  invertTransform,
  multiplyTransformMatrices,
} from '../util/misc/matrix';
import { matrixToSVG } from '../util/misc/svgExport';
import { parseTransformAttribute } from '../parser/parseTransformAttribute';
import { classRegistry } from '../ClassRegistry';
import type {
  PatternRepeat,
  PatternOptions,
  SerializedPatternOptions,
} from './types';
import { log } from '../util/internals/console';
import { escapeXml } from '../util/lang_string';

/**
 * @see {@link http://fabric5.fabricjs.com/patterns demo}
 * @see {@link http://fabric5.fabricjs.com/dynamic-patterns demo}
 */
export class Pattern {
  static type = 'Pattern';

  /**
   * Legacy identifier of the class. Prefer using this.constructor.type 'Pattern'
   * or utils like isPattern, or instance of to indentify a pattern in your code.
   * Will be removed in future versiones
   * @TODO add sustainable warning message
   * @type string
   * @deprecated
   */
  get type() {
    return 'pattern';
  }

  set type(value) {
    log('warn', 'Setting type has no effect', value);
  }

  /**
   * @type PatternRepeat
   * @defaults
   */
  repeat: PatternRepeat = 'repeat';

  /**
   * Pattern horizontal offset from object's left/top corner
   * @type Number
   */
  offsetX = 0;

  /**
   * Pattern vertical offset from object's left/top corner
   * @type Number
   */
  offsetY = 0;

  /**
   * @type TCrossOrigin
   */
  crossOrigin: TCrossOrigin = '';

  /**
   * transform matrix to change the pattern, imported from svgs.
   * @todo verify if using the identity matrix as default makes the rest of the code more easy
   * @type Array
   */
  declare patternTransform?: TMat2D;

  /**
   * The actual pixel source of the pattern
   */
  declare source: CanvasImageSource;

  /**
   * If true, this object will not be exported during the serialization of a canvas
   * @type boolean
   */
  declare excludeFromExport?: boolean;

  /**
   * ID used for SVG export functionalities
   * @type number
   */
  declare readonly id: number;

  /**
   * Constructor
   * @param {Object} [options] Options object
   * @param {option.source} [source] the pattern source, eventually empty or a drawable
   */
  constructor(options: PatternOptions) {
    this.id = uid();
    Object.assign(this, options);
  }

  /**
   * @returns true if {@link source} is an <img> element
   */
  isImageSource(): this is { source: HTMLImageElement } {
    return (
      !!this.source && typeof (this.source as HTMLImageElement).src === 'string'
    );
  }

  /**
   * @returns true if {@link source} is a <canvas> element
   */
  isCanvasSource(): this is { source: HTMLCanvasElement } {
    return !!this.source && !!(this.source as HTMLCanvasElement).toDataURL;
  }

  sourceToString(): string {
    return this.isImageSource()
      ? this.source.src
      : this.isCanvasSource()
        ? this.source.toDataURL()
        : '';
  }

  /**
   * Returns an instance of CanvasPattern
   * @param {CanvasRenderingContext2D} ctx Context to create pattern
   * @return {CanvasPattern}
   */
  toLive(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (
      // if the image failed to load, return, and allow rest to continue loading
      !this.source ||
      // if an image
      (this.isImageSource() &&
        (!this.source.complete ||
          this.source.naturalWidth === 0 ||
          this.source.naturalHeight === 0))
    ) {
      return null;
    }

    return ctx.createPattern(this.source, this.repeat)!;
  }

  /**
   * Returns object representation of a pattern
   * @param {Array} [propertiesToInclude] Any properties that you might want to additionally include in the output
   * @return {object} Object representation of a pattern instance
   */
  toObject(propertiesToInclude: string[] = []): Record<string, any> {
    const { repeat, crossOrigin } = this;
    return {
      ...pick(this, propertiesToInclude as (keyof this)[]),
      type: 'pattern',
      source: this.sourceToString(),
      repeat,
      crossOrigin,
      offsetX: toFixed(this.offsetX, config.NUM_FRACTION_DIGITS),
      offsetY: toFixed(this.offsetY, config.NUM_FRACTION_DIGITS),
      patternTransform: this.patternTransform
        ? [...this.patternTransform]
        : null,
    };
  }

  /* _TO_SVG_START_ */
  /**
   * Returns SVG representation of a pattern
   */
  toSVG({ width, height }: TSize): string {
    const { source: patternSource, repeat, id } = this,
      patternOffsetX = ifNaN(this.offsetX / width, 0),
      patternOffsetY = ifNaN(this.offsetY / height, 0),
      patternWidth =
        repeat === 'repeat-y' || repeat === 'no-repeat'
          ? 1 + Math.abs(patternOffsetX || 0)
          : ifNaN((patternSource as HTMLImageElement).width / width, 0),
      patternHeight =
        repeat === 'repeat-x' || repeat === 'no-repeat'
          ? 1 + Math.abs(patternOffsetY || 0)
          : ifNaN((patternSource as HTMLImageElement).height / height, 0);

    return [
      `<pattern id="SVGID_${escapeXml(id)}" x="${patternOffsetX}" y="${patternOffsetY}" width="${patternWidth}" height="${patternHeight}"${this._toSVGPatternTransform(
        width,
        height,
      )}>`,
      `<image x="0" y="0" width="${
        (patternSource as HTMLImageElement).width
      }" height="${
        (patternSource as HTMLImageElement).height
      }" xlink:href="${escapeXml(this.sourceToString())}"></image>`,
      `</pattern>`,
      '',
    ].join('\n');
  }

  /**
   * Converts {@link Pattern#patternTransform} (expressed in object pixel space,
   * relative to the object's center) to an SVG `patternTransform` attribute.
   *
   * SVG patterns default to `objectBoundingBox` units with origin at the
   * object's top-left corner, while fabric applies the matrix in the object's
   * local space with origin at the object's center.
   *
   * The returned matrix maps the fabric space to the SVG space so that a round
   * trip through {@link Pattern.fromElement} restores the exact same pattern.
   */
  _toSVGPatternTransform(width: number, height: number): string {
    const t = this.patternTransform;
    if (!t) {
      return '';
    }
    // fabric: point p' = C(S(p)) where S is the pattern matrix and C is the
    // translation to the object center; SVG: point q' = T(q) in bounding box
    // units where a fabric point p equals (p + center) scaled by 1 / size.
    const toBoundingBox = multiplyTransformMatrices(
      createScaleMatrix(1 / width, 1 / height),
      multiplyTransformMatrices(
        createTranslateMatrix(width / 2, height / 2),
        t,
      ),
    );
    return ` patternTransform="${matrixToSVG(toBoundingBox)}"`;
  }
  /* _TO_SVG_END_ */

  static async fromObject(
    {
      type,
      source,
      patternTransform,
      ...otherOptions
    }: SerializedPatternOptions,
    options?: Abortable,
  ): Promise<Pattern> {
    const img = await loadImage(source, {
      ...options,
      crossOrigin: otherOptions.crossOrigin,
    });
    return new this({
      ...otherOptions,
      patternTransform:
        patternTransform && (patternTransform.slice(0) as TMat2D),
      source: img,
    });
  }

  /* _FROM_SVG_START_ */
  /**
   * Creates a Pattern instance from an SVG `<pattern>` element.
   *
   * Only the subset emitted by {@link Pattern#toSVG} is supported: a single
   * `<image>` child, `objectBoundingBox` units (the default when
   * `patternUnits` / `patternContentUnits` are absent) and an optional
   * `patternTransform` matrix. The matrix is converted back from bounding box
   * units (origin at the object's top-left corner) to fabric object space
   * (origin at the object's center).
   *
   * @param element the SVG pattern element
   * @param instance the fabric object the pattern fills
   * @param options image loading options
   */
  static async fromElement(
    element: SVGPatternElement,
    instance: { width: number; height: number },
    options?: Abortable,
  ): Promise<Pattern> {
    const imageElement = element.querySelector('image');
    const source =
      imageElement?.getAttribute('xlink:href') ||
      imageElement?.getAttribute('href') ||
      '';
    const img = await loadImage(source, options ?? {});
    const { width, height } = instance;

    const repeat = this._parseRepeat(element);
    const pattern = new this({
      source: img,
      repeat,
      offsetX: this._parseOffset(element.getAttribute('x'), width),
      offsetY: this._parseOffset(element.getAttribute('y'), height),
    });

    const svgTransform = parseTransformAttribute(
      element.getAttribute('patternTransform') || '',
    );
    if (svgTransform.some((value, index) => value !== iMatrix[index])) {
      // inverse of the conversion done in _toSVGPatternTransform:
      // svg = scale(1/size) * translate(center) * fabric
      pattern.patternTransform = multiplyTransformMatrices(
        invertTransform(
          multiplyTransformMatrices(
            createScaleMatrix(1 / width, 1 / height),
            createTranslateMatrix(width / 2, height / 2),
          ),
        ),
        svgTransform,
      );
    }
    return pattern;
  }

  private static _parseRepeat(element: SVGPatternElement): PatternRepeat {
    const widthAttr = element.getAttribute('width');
    const heightAttr = element.getAttribute('height');
    const tilesX = !widthAttr || parseFloat(widthAttr) < 1;
    const tilesY = !heightAttr || parseFloat(heightAttr) < 1;
    if (tilesX && tilesY) {
      return 'repeat';
    }
    if (!tilesX && tilesY) {
      return 'repeat-y';
    }
    if (tilesX && !tilesY) {
      return 'repeat-x';
    }
    return 'no-repeat';
  }

  private static _parseOffset(
    value: string | null,
    objectSize: number,
  ): number {
    const parsed = value === null ? 0 : parseFloat(value);
    return Number.isFinite(parsed) ? parsed * objectSize : 0;
  }
  /* _FROM_SVG_END_ */
}

classRegistry.setClass(Pattern);
// kept for compatibility reason
classRegistry.setClass(Pattern, 'pattern');
