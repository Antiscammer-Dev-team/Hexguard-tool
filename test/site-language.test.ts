import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const script = readFileSync(new URL('../docs/site.js', import.meta.url), 'utf8');
const html = [
  '<!doctype html><html><head><title>Hexguard</title></head>',
  '<body data-title-en="Features — Hexguard" data-title-es="Funciones — Hexguard">',
  '<button id="lang">ES</button>',
  '<p id="visible" data-en="Hello 123" data-es="Hola 123">Hello 123</p>',
  '<p id="offscreen" data-en="Visible later" data-es="Visible después" class="offscreen">Visible later</p>',
  '<input id="input" data-en="Input" data-es="Entrada" placeholder="Keep placeholder">',
  '<a id="support" href="mailto:support@example.com" data-en="Support" data-es="Soporte">Support</a>',
  '</body></html>',
].join('');

function boot(reduced = false) {
  let clock = 0;
  const frames: FrameRequestCallback[] = [];
  const dom = new JSDOM(html, {
    url: 'https://hexguard.example/features.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.matchMedia = (query: string) =>
        ({
          matches: query.includes('prefers-reduced-motion') ? reduced : false,
          addEventListener() {},
        }) as MediaQueryList;
      Object.defineProperty(window.performance, 'now', { value: () => clock });
      window.requestAnimationFrame = (callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      };
      window.cancelAnimationFrame = () => {};
      window.Element.prototype.getBoundingClientRect = function () {
        if (this.classList?.contains('offscreen'))
          return {
            x: 0,
            y: 1200,
            top: 1200,
            bottom: 1220,
            left: 0,
            right: 200,
            width: 200,
            height: 20,
            toJSON() {},
          };
        return {
          x: 0,
          y: 10,
          top: 10,
          bottom: 30,
          left: 0,
          right: 200,
          width: 200,
          height: 20,
          toJSON() {},
        };
      };
    },
  });
  dom.window.eval(script);
  return {
    dom,
    flushFrames() {
      let count = 0;
      while (frames.length && count++ < 30) {
        clock += 50;
        frames.shift()!(clock);
      }
      if (frames.length) throw new Error('Animation did not finish');
    },
  };
}

describe('language scramble transition', () => {
  it('resolves visible copy to the selected language and exposes the final accessible label', () => {
    const { dom, flushFrames } = boot();
    const window = dom.window;
    window.document.getElementById('lang')!.click();
    flushFrames();
    const visible = window.document.getElementById('visible')!;
    expect(visible.textContent).toBe('Hola 123');
    expect(visible.getAttribute('aria-label')).toBe('Hola 123');
    expect(window.document.documentElement.lang).toBe('es');
    expect(window.document.title).toBe('Funciones — Hexguard');
    dom.window.close();
  });

  it('switches off-screen text directly and leaves inputs and mailto links untouched', () => {
    const { dom, flushFrames } = boot();
    const window = dom.window;
    window.document.getElementById('lang')!.click();
    expect(window.document.getElementById('offscreen')!.textContent).toBe('Visible después');
    expect(window.document.getElementById('input')!.getAttribute('placeholder')).toBe(
      'Keep placeholder',
    );
    expect(window.document.getElementById('support')!.textContent).toBe('Support');
    flushFrames();
    dom.window.close();
  });

  it('skips animation when reduced motion is requested', () => {
    const { dom } = boot(true);
    const window = dom.window;
    window.document.getElementById('lang')!.click();
    expect(window.document.getElementById('visible')!.textContent).toBe('Hola 123');
    dom.window.close();
  });
});
