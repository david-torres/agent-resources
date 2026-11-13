const { test, expect } = require('bun:test');
const fs = require('fs');
const { JSDOM } = require('jsdom');
const source = fs.readFileSync(require.resolve('../public/js/app.js'), 'utf8');
// Expose the private initializer in this test's evaluated copy.
const load = new Function('document', 'supabase', 'htmx', 'Cropper', source.replace('    getSupabaseClient:', '    initImageCroppers: _initImageCroppers,\n    getSupabaseClient:') + '\nreturn App;');

for (const cached of [true, false]) {
test(`${cached ? 'cached' : 'loading'} portrait initializes cropping and preserves saved coordinates`, () => {
  const saved = { x: .1, y: .2, width: .5, height: .4, naturalWidth: 1000, naturalHeight: 800 };
  const dom = new JSDOM(`<form><input name="image_url" value="https://example.com/portrait.jpg"><input name="image_crop"><div data-image-cropper data-image-input="input[name=image_url]" data-crop-input="input[name=image_crop]"><img data-cropper-image src="https://example.com/portrait.jpg"><div data-crop-preview></div></div></form>`);
  const doc = dom.window.document;
  const input = doc.querySelector('[name=image_crop]');
  input.value = JSON.stringify(saved);
  const img = doc.querySelector('img');
  Object.defineProperties(img, { complete: { value: cached }, naturalWidth: { value: 1000 } });
  let options, restored, count = 0;
  class Cropper {
    constructor(image, opts) { options = opts; count++; }
    setData(data) { restored = data; }
    getData() { return { x: 100, y: 160, width: 500, height: 320 }; }
    getImageData() { return { naturalWidth: 1000, naturalHeight: 800 }; }
    destroy() {}
  }
  const app = load(doc, {}, {}, Cropper);
  app.initImageCroppers(doc);
  if (!cached) {
    expect(count).toBe(0);
    img.dispatchEvent(new dom.window.Event('load'));
  }
  expect(count).toBe(1);
  expect(input.value).toBe(JSON.stringify(saved));
  options.ready();
  expect(restored).toEqual({ x: 100, y: 160, width: 500, height: 320 });
  expect(options.checkCrossOrigin).toBe(false);
  app.initImageCroppers(doc);
  expect(count).toBe(1);
});
}
