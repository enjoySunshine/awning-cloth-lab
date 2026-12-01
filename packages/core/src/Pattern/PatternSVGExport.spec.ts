import { describe, it, expect, beforeAll } from 'vitest';
import { Rect } from '../shapes/Rect';
import { Pattern } from './Pattern';
import { StaticCanvas } from '../canvas/StaticCanvas';
import { loadSVGFromString } from '../parser/loadSVGFromString';
import { createCanvasElementFor } from '../util/misc/dom';
import type { TMat2D } from '../typedefs';

const RED = 'ff0000ff';
const BLUE = '0000ffff';

// node-canvas 3.2.3 renders nothing for fills whose path coordinates are
// negative. fabric draws objects centered on the origin, so a rect must be
// placed far enough from the top-left corner that its path lands entirely in
// positive space.
const CANVAS_W = 120;
const CANVAS_H = 60;
const BANNER_LEFT = 40;
const BANNER_TOP = 20;
const BANNER_W = 32;
const BANNER_H = 8;
// task-relative columns (banner left edge = 8) map to absolute canvas columns
const taskToCanvasX = (taskColumn: number) => BANNER_LEFT + (taskColumn - 8);
const SAMPLE_Y = BANNER_TOP;

function hexAt(canvas: StaticCanvas, x: number, y: number) {
  // read the whole buffer: single-cell getImageData is unreliable on
  // node-canvas 3.2.3
  const data = canvas.contextContainer.getImageData(
    0,
    0,
    CANVAS_W,
    CANVAS_H,
  ).data;
  const i = (y * CANVAS_W + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');
}

function makeCloth(): HTMLCanvasElement {
  const cloth = createCanvasElementFor({ width: 8, height: 8 });
  const ctx = cloth.getContext('2d')!;
  ctx.fillStyle = '#ff0000';
  ctx.fillRect(0, 0, 4, 8);
  ctx.fillStyle = '#0000ff';
  ctx.fillRect(4, 0, 4, 8);
  return cloth;
}

function makeBanner(
  cloth: CanvasImageSource,
  patternTransform?: number[],
): Rect {
  return new Rect({
    left: BANNER_LEFT,
    top: BANNER_TOP,
    width: BANNER_W,
    height: BANNER_H,
    fill: new Pattern({
      source: cloth,
      ...(patternTransform
        ? { patternTransform: patternTransform as TMat2D }
        : {}),
    }),
  });
}

function makeCanvasWith(rect: Rect): StaticCanvas {
  const canvas = new StaticCanvas(undefined, {
    width: CANVAS_W,
    height: CANVAS_H,
    enableRetinaScaling: false,
  });
  canvas.add(rect);
  canvas.renderAll();
  return canvas;
}

const BANNERS = [
  {
    name: 'banner1',
    transform: undefined as number[] | undefined,
    expected: { 10: RED, 14: BLUE, 18: RED } as Record<number, string>,
  },
  {
    name: 'banner2',
    transform: [1, 0, 0, 1, 4, 0],
    expected: { 10: BLUE, 14: RED, 18: BLUE },
  },
  {
    name: 'banner3',
    transform: [2, 0, 0, 1, 0, 0],
    expected: { 10: RED, 14: RED, 18: BLUE, 22: BLUE },
  },
];

describe('Pattern SVG export and import', () => {
  let cloth: HTMLCanvasElement;

  beforeAll(() => {
    cloth = makeCloth();
  });

  it('renders the three banners on canvas', () => {
    for (const { transform, expected } of BANNERS) {
      const canvas = makeCanvasWith(makeBanner(cloth, transform));
      for (const [taskColumn, color] of Object.entries(expected)) {
        expect(hexAt(canvas, taskToCanvasX(Number(taskColumn)), SAMPLE_Y)).toBe(
          color,
        );
      }
    }
  });

  it('round trips each banner through SVG export and import', async () => {
    for (const { name, transform, expected } of BANNERS) {
      const canvas = makeCanvasWith(makeBanner(cloth, transform));
      const svg = canvas.toSVG();
      const { objects } = await loadSVGFromString(svg);
      expect(objects.length, `${name}: one object parsed`).toBe(1);
      const parsed = objects[0] as Rect;
      expect(parsed.fill, `${name}: fill is a Pattern instance`).toBeInstanceOf(
        Pattern,
      );
      const reCanvas = makeCanvasWith(parsed);
      for (const [taskColumn, color] of Object.entries(expected)) {
        expect(
          hexAt(reCanvas, taskToCanvasX(Number(taskColumn)), SAMPLE_Y),
          `${name} column ${taskColumn}`,
        ).toBe(color);
      }
    }
  });

  it('is idempotent across two SVG round trips', async () => {
    for (const { name, transform, expected } of BANNERS) {
      let rect: Rect = makeBanner(cloth, transform);
      let pattern: Pattern;
      for (let trip = 0; trip < 2; trip++) {
        const { objects } = await loadSVGFromString(
          makeCanvasWith(rect).toSVG(),
        );
        rect = objects[0] as Rect;
        pattern = rect.fill as Pattern;
        expect(
          pattern,
          `${name} trip ${trip}: Pattern instance`,
        ).toBeInstanceOf(Pattern);
      }
      const reCanvas = makeCanvasWith(rect);
      for (const [taskColumn, color] of Object.entries(expected)) {
        expect(
          hexAt(reCanvas, taskToCanvasX(Number(taskColumn)), SAMPLE_Y),
          `${name} trip 2 column ${taskColumn}`,
        ).toBe(color);
      }
    }
  });

  it('preserves patternTransform numbers on SVG round trip', async () => {
    const canvas = makeCanvasWith(makeBanner(cloth, [1, 0, 0, 1, 4, 0]));
    const { objects } = await loadSVGFromString(canvas.toSVG());
    const pattern = (objects[0] as Rect).fill as Pattern;
    expect(pattern.patternTransform?.map((v) => Math.round(v))).toEqual([
      1, 0, 0, 1, 4, 0,
    ]);

    const canvas3 = makeCanvasWith(makeBanner(cloth, [2, 0, 0, 1, 0, 0]));
    const { objects: objects3 } = await loadSVGFromString(canvas3.toSVG());
    const pattern3 = (objects3[0] as Rect).fill as Pattern;
    expect(pattern3.patternTransform?.map((v) => Math.round(v))).toEqual([
      2, 0, 0, 1, 0, 0,
    ]);
  });

  it('keeps offsets at zero', () => {
    for (const { transform } of BANNERS) {
      const pattern = makeBanner(cloth, transform).fill as Pattern;
      expect(pattern.offsetX).toBe(0);
      expect(pattern.offsetY).toBe(0);
    }
  });

  it('leaves the plain solid-red rect untouched through SVG round trip', async () => {
    const solid = new Rect({
      left: BANNER_LEFT,
      top: BANNER_TOP + 12,
      width: 16,
      height: 8,
      fill: '#ff0000',
    });
    const canvas = makeCanvasWith(solid);
    const { objects } = await loadSVGFromString(canvas.toSVG());
    const parsed = objects[0] as Rect;
    expect(parsed.fill).toBe('rgb(255,0,0)');
    const reCanvas = makeCanvasWith(parsed);
    expect(
      // sample inside the rect but off its center lines, where node-canvas
      // 3.2.3 does not apply the center-pixel anti-aliasing quirk
      hexAt(reCanvas, BANNER_LEFT + 3, BANNER_TOP + 13),
      'solid rect center stays red',
    ).toBe(RED);
  });

  it('round trips through toObject without losing the transform', async () => {
    const rect = makeBanner(cloth, [1, 0, 0, 1, 4, 0]);
    const restored = (await Rect.fromObject(rect.toObject())) as Rect;
    const canvas = makeCanvasWith(restored);
    expect(
      hexAt(canvas, taskToCanvasX(10), SAMPLE_Y),
      'banner2 column 10 is blue after object round trip',
    ).toBe(BLUE);
    expect((restored.fill as Pattern).patternTransform).toEqual([
      1, 0, 0, 1, 4, 0,
    ]);
  });
});
