/** R090 PNG: independent size/signature expectations, static subset rejection and observable renderer lifetime. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inflateSync } from 'node:zlib';
import { renderCaptchaImage } from '../../src/adapters/captchaImage';

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="76"><path d="M0 0H200V76H0Z" fill="white"/><path d="M5 5H30V30H5Z" fill="black"/></svg>';
const error = { code: 'LOGIN_CAPTCHA_DISPLAY_FAILED', message: '无法生成图形验证码图片，请重新执行登录' };

afterEach(() => {
  vi.doUnmock('@resvg/resvg-wasm');
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('真实WASM验证码PNG', () => {
  it('透明SVG输出不透明白底，深色对话与图片查看器都能清晰显示', async () => {
    const png = await renderCaptchaImage(
      '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"><path d="M1 0H2V1H1Z" fill="black"/></svg>',
    );
    expect(png[25]).toBe(6); // resvg编码RGBA；首行首像素的所有PNG滤波器邻域均为0。
    const chunks: Buffer[] = [];
    for (let offset = 8; offset < png.length;) {
      const length = png.readUInt32BE(offset);
      if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT')
        chunks.push(png.subarray(offset + 8, offset + 8 + length));
      offset += length + 12;
    }
    expect([...inflateSync(Buffer.concat(chunks)).subarray(1, 5)]).toEqual([255, 255, 255, 255]);
  });

  it('本地WASM直接生成独立PNG，不使用fetch或外部资源', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network'));
    const [one, two] = await Promise.all([renderCaptchaImage(svg), renderCaptchaImage(svg)]);
    expect(one.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect([one.readUInt32BE(16), one.readUInt32BE(20)]).toEqual([200, 76]);
    expect(one.equals(two)).toBe(true);
    one.fill(0);
    expect(two[0]).toBe(137);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    '',
    '<svg',
    '<svg width="0" height="10"/>',
    '<svg width="1025" height="1"/>',
    '<svg width="1" height="1025"/>',
    '<svg width="NaN" height="10"/>',
    '<!DOCTYPE svg [<!ENTITY ext SYSTEM "file:///synthetic">]><svg width="1" height="1"/>',
    '<svg width="1" height="1"><image href="https://example.invalid/test.png"/></svg>',
    '<svg width="1" height="1"><IMAGE href="data:image/png;base64,AAAA"/></svg>',
    '<svg width="1" height="1"><feImage href="file:///synthetic"/></svg>',
    '<svg width="1" height="1"><foreignObject/></svg>',
    '<svg width="1" height="1"><script>synthetic-private</script></svg>',
    '<svg width="1" height="1" style="fill:red"/>',
    '<svg width="1" height="1"><style>path{fill:red}</style></svg>',
    '<svg width="1" height="1"><use xlink:href="#test"/></svg>',
    '<svg width="1" height="1"><path fill="u&#114;l(#test)"/></svg>',
    '<svg width="1" height="1"><path fill="u\\72l(#test)"/></svg>',
    '<svg width="1" height="1"><path fill="url/**/(https://example.invalid/test)"/></svg>',
    '<svg width="1" height="1"><path onload="synthetic-private"/></svg>',
    '<?xml-stylesheet href="https://example.invalid/test"?><svg width="1" height="1"/>',
  ])('不支持或不安全SVG受控拒绝：%s', async (input) => {
    await expect(renderCaptchaImage(input)).rejects.toMatchObject(error);
  });

  it('解析前拒绝超过1MiB的输入', async () => {
    await expect(renderCaptchaImage(`<svg width="1" height="1">${' '.repeat(1_048_576)}</svg>`)).rejects.toMatchObject(
      error,
    );
  });
});

/** Fresh isolated helper module; no transport or native credentials are enabled by these fake renderer boundaries. */
async function fakeRenderer(
  options: {
    initFails?: boolean;
    width?: number;
    images?: string[];
    renderFails?: boolean;
    freeFails?: boolean;
    badPng?: boolean;
  } = {},
) {
  const png = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
  png.writeUInt32BE(200, 16);
  png.writeUInt32BE(76, 20);
  const pngFree = vi.fn(() => {
    if (options.freeFails) throw new Error('synthetic-private-free');
  });
  const imageFree = vi.fn();
  const render = vi.fn(() => {
    if (options.renderFails) throw new Error('synthetic-private-render');
    return { width: 200, height: 76, asPng: () => (options.badPng ? Buffer.alloc(24) : png), free: pngFree };
  });
  const initWasm = vi.fn(async (_bytes: unknown) => {
    if (options.initFails) throw new Error('synthetic-private-init');
  });
  const construct = vi.fn();
  vi.doMock('@resvg/resvg-wasm', () => ({
    initWasm,
    Resvg: class {
      constructor(...args: unknown[]) {
        construct(...args);
      }
      width = options.width ?? 200;
      height = 76;
      imagesToResolve = () => options.images ?? [];
      render = render;
      free = imageFree;
    },
  }));
  const api = await import('../../src/adapters/captchaImage');
  return { ...api, initWasm, construct, render, pngFree, imageFree };
}

describe('WASM边界和释放', () => {
  it('导入不初始化；并发调用只以本地wasm字节初始化一次，且禁宿主字体', async () => {
    const api = await fakeRenderer();
    expect(api.initWasm).not.toHaveBeenCalled();
    await Promise.all([api.renderCaptchaImage(svg), api.renderCaptchaImage(svg)]);
    expect(api.initWasm).toHaveBeenCalledTimes(1);
    const bytes = api.initWasm.mock.calls[0][0];
    expect(Buffer.isBuffer(bytes)).toBe(true);
    expect((bytes as Buffer).subarray(0, 4)).toEqual(Buffer.from([0, 97, 115, 109]));
    expect(api.construct).toHaveBeenCalledWith(svg, {
      background: '#ffffff',
      font: { loadSystemFonts: false, fontFiles: [], fontDirs: [] },
    });
    expect(api.pngFree).toHaveBeenCalledTimes(2);
    expect(api.imageFree).toHaveBeenCalledTimes(2);
  });

  it('构造前安全拒绝不初始化WASM', async () => {
    const api = await fakeRenderer();
    await expect(api.renderCaptchaImage('<svg width="1" height="1" href="synthetic"/>')).rejects.toMatchObject(error);
    expect(api.initWasm).not.toHaveBeenCalled();
    expect(api.construct).not.toHaveBeenCalled();
  });

  it.each([{ width: 1025 }, { width: Number.POSITIVE_INFINITY }, { images: ['https://example.invalid/test.png'] }])(
    '渲染前尺寸/图片拒绝会free且不render：%j',
    async (options) => {
      const api = await fakeRenderer(options);
      await expect(api.renderCaptchaImage(svg)).rejects.toMatchObject(error);
      expect(api.render).not.toHaveBeenCalled();
      expect(api.imageFree).toHaveBeenCalledTimes(1);
    },
  );

  it.each([{ renderFails: true }, { freeFails: true }, { badPng: true }])(
    '渲染/输出/清理异常不泄露底层说明且释放构造对象：%j',
    async (options) => {
      const api = await fakeRenderer(options);
      await expect(api.renderCaptchaImage(svg)).rejects.toMatchObject(error);
      expect(api.imageFree).toHaveBeenCalledTimes(1);
      expect(api.pngFree).toHaveBeenCalledTimes(options.renderFails ? 0 : 1);
    },
  );

  it('初始化失败不重试、未构造renderer且不显示原始异常', async () => {
    const api = await fakeRenderer({ initFails: true });
    await expect(api.renderCaptchaImage(svg)).rejects.toMatchObject(error);
    await expect(api.renderCaptchaImage(svg)).rejects.toMatchObject(error);
    expect(api.initWasm).toHaveBeenCalledTimes(1);
    expect(api.construct).not.toHaveBeenCalled();
  });
});
