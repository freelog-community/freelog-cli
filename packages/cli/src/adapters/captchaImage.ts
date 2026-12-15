/** Local, bounded rasterization of a static captcha SVG. No browser, image resolver or host fonts are used. */
import { createRequire as createCaptchaRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { CliError } from '../core/errors';

type RendererModule = typeof import('@resvg/resvg-wasm');
type SvgImage = InstanceType<RendererModule['Resvg']>;
type PngImage = ReturnType<SvgImage['render']>;
const captchaRequire = createCaptchaRequire(import.meta.url);
let rendererReady: Promise<RendererModule> | undefined;
const maxInputBytes = 1_048_576;
const maxOutputBytes = 8 * 1_048_576;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const staticElements = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'line',
  'circle',
  'ellipse',
  'polyline',
  'polygon',
  'text',
  'tspan',
]);
const staticAttributes = new Set([
  'xmlns',
  'width',
  'height',
  'viewBox',
  'version',
  'preserveAspectRatio',
  'id',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'fill-rule',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'd',
  'points',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'transform',
  'font-size',
  'font-family',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'dx',
  'dy',
  'xml:space',
]);

/** A deliberately small SVG subset; the renderer still owns XML well-formedness and shape parsing. */
function assertStaticCaptcha(svg: string): void {
  if (typeof svg !== 'string' || Buffer.byteLength(svg, 'utf8') > maxInputBytes || !svg.trim())
    throw new Error('Invalid SVG');
  const markup = svg.trim().replace(/^<\?xml\s+[^?]*\?>\s*/u, '');
  if (!/^<svg(?:\s|\/?>)/u.test(markup) || /<!|<\?|url\s*\(|@import/iu.test(markup)) throw new Error('Unsupported SVG');
  for (const tag of markup.matchAll(/<([^<>]*)>/gu)) {
    const match = /^\/?([A-Za-z][A-Za-z0-9:-]*)([\s\S]*?)\/?$/u.exec(tag[1]);
    if (!match || !staticElements.has(match[1])) throw new Error('Unsupported SVG element');
    let attributes = match[2];
    if (tag[1].startsWith('/')) {
      if (attributes.trim()) throw new Error('Invalid SVG closing tag');
      continue;
    }
    while (attributes.trim()) {
      const attribute = /^\s+([A-Za-z_][A-Za-z0-9:_.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/u.exec(attributes);
      if (!attribute || !staticAttributes.has(attribute[1])) throw new Error('Unsupported SVG attribute');
      const value = attribute[2] ?? attribute[3];
      if (attribute[1] === 'xmlns') {
        if (value !== 'http://www.w3.org/2000/svg') throw new Error('Unsupported SVG namespace');
      } else if (/[&\\]|\/\*|[a-z][a-z0-9+.-]*:|\/\/|url\s*\(|@import/iu.test(value)) {
        throw new Error('Unsupported SVG reference');
      }
      attributes = attributes.slice(attribute[0].length);
    }
  }
}

/** Only explicit local bytes initialize the shared WASM module; importing this file does no I/O. */
function loadRenderer(): Promise<RendererModule> {
  return (rendererReady ??= (async () => {
    const [renderer, bytes] = await Promise.all([
      import('@resvg/resvg-wasm'),
      readFile(captchaRequire.resolve('@resvg/resvg-wasm/index_bg.wasm')),
    ]);
    await renderer.initWasm(bytes);
    return renderer;
  })());
}

/** Check parsed dimensions before allocating render pixels, and check encoded dimensions again afterwards. */
function assertDimensions(width: number, height: number): void {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 1024 ||
    height > 1024 ||
    width * height > 1_048_576
  )
    throw new Error('Captcha dimensions outside bounds');
}

/** Return an owned PNG buffer, never an active SVG or raw renderer error. */
export async function renderCaptchaImage(svg: string): Promise<Buffer> {
  let image: SvgImage | undefined;
  let rendered: PngImage | undefined;
  try {
    assertStaticCaptcha(svg);
    const { Resvg } = await loadRenderer();
    try {
      // A fixed white background preserves browser-style contrast in dark chat/image viewers.
      image = new Resvg(svg, { background: '#ffffff', font: { loadSystemFonts: false, fontFiles: [], fontDirs: [] } });
      if (image.imagesToResolve().length !== 0) throw new Error('Unresolved captcha images');
      assertDimensions(image.width, image.height);
      rendered = image.render();
      assertDimensions(rendered.width, rendered.height);
      const png = Buffer.from(rendered.asPng());
      if (png.length < 24 || png.length > maxOutputBytes || !png.subarray(0, 8).equals(pngSignature))
        throw new Error('Invalid PNG');
      if (png.readUInt32BE(16) !== rendered.width || png.readUInt32BE(20) !== rendered.height)
        throw new Error('PNG dimensions differ');
      return png;
    } finally {
      try {
        rendered?.free();
      } finally {
        image?.free();
      }
    }
  } catch {
    // CLI-owned presentation message; OSS has no corresponding key. Do not include SVG or low-level errors.
    throw new CliError('无法生成图形验证码图片，请重新执行登录', 'LOGIN_CAPTCHA_DISPLAY_FAILED');
  }
}
