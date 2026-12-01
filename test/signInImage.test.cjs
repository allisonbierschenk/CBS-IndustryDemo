const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { isTableauSignInImage } = require('../server/lib/signInImage.cjs');

const fixture = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f));

// Real captures from Tableau Cloud, 2026-12-01 (GET /views/{id}/image).
test('flags the sign-in page Tableau rendered for the Value Intelligence dashboard', () => {
  assert.strictEqual(isTableauSignInImage(fixture('tableau-signin-1366x1200.png')), true);
});

test('does not flag a real rendered dashboard', () => {
  assert.strictEqual(isTableauSignInImage(fixture('tableau-view-superstore.png')), false);
});

// Synthetic edge cases.
function png(w, h, paint) {
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(paint(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]); // CRC not checked by the decoder
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const WHITE = [255, 255, 255];
const BLUE = [26, 105, 158];

test('a blank white image is not a sign-in page', () => {
  assert.strictEqual(isTableauSignInImage(png(400, 350, () => WHITE)), false);
});

test('a sparse dashboard with a blue bar that is not a centred button is not flagged', () => {
  // Blue bar chart bar on the left at button height: off-centre, so not the sign-in button.
  const img = png(400, 350, (x, y) => (x > 20 && x < 120 && y > 130 && y < 145 ? BLUE : WHITE));
  assert.strictEqual(isTableauSignInImage(img), false);
});

test('garbage and non-PNG input are not flagged', () => {
  assert.strictEqual(isTableauSignInImage(Buffer.from('not an image')), false);
  assert.strictEqual(isTableauSignInImage(null), false);
});
