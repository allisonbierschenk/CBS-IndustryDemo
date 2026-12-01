// Detects when Tableau renders its "Sign in to Tableau Cloud" page instead of a view.
//
// Why: GET /views/{id}/image (used by MCP get-view-image) renders the view on Tableau's servers. For some
// dashboards (verified 2026-12-01: "Your Value Intelligence Dashboard", every resolution) Tableau returns a PNG of
// its sign-in page with HTTP 200, while other views on the same session (e.g. Superstore Overview) render fine.
// That image must not be shown to users as "your dashboard".
//
// How: the sign-in page is ~94% white with a solid Tableau-blue (#1A699E) "Sign In" button centred horizontally,
// about 37–41% of the way down. A real dashboard has neither. Tested against the captured sign-in PNGs
// (1366x1100, 1366x1200, 2732x2400) and a real dashboard render (test/signInImage.test.cjs).
const zlib = require('zlib');

/** Minimal PNG decode (8-bit gray/RGB/RGBA, non-interlaced): returns a pixel getter, or null if unsupported. */
function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let off = 8;
  let w, h, depth, ctype, interlace;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') [w, h, depth, ctype, interlace] = [data.readUInt32BE(0), data.readUInt32BE(4), data[8], data[9], data[12]];
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ctype];
  if (depth !== 8 || interlace || !ch || !w || !h || w * h > 40_000_000) return null;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  const stride = w * ch;
  if (raw.length < h * (stride + 1)) return null;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[row + x - ch] : 0;
      const b = y ? px[row - stride + x] : 0;
      const c = x >= ch && y ? px[row - stride + x - ch] : 0;
      let v = raw[src + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[row + x] = v & 255;
    }
  }
  const at = (x, y) => {
    const i = y * stride + x * ch;
    return ch >= 3 ? [px[i], px[i + 1], px[i + 2]] : [px[i], px[i], px[i]];
  };
  return { w, h, at };
}

const isButtonBlue = ([r, g, b]) => r < 60 && g > 80 && g < 130 && b > 130;
const isWhite = ([r, g, b]) => r > 245 && g > 245 && b > 245;

/** true if the PNG is Tableau's sign-in page; false for anything else (including images it can't decode). */
function isTableauSignInImage(buf) {
  const img = decodePng(buf);
  if (!img) return false;
  const { w, h, at } = img;

  // 1) Mostly white (sampled on a ~200px grid).
  const step = Math.max(1, Math.floor(Math.min(w, h) / 200));
  let white = 0;
  let n = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step, n++) if (isWhite(at(x, y))) white++;
  if (white / n < 0.88) return false;

  // 2) The "Sign In" button: a solid Tableau-blue bar, centred, 30–48% of the way down. Its label is white text
  //    across the middle, so measure along a column just inside the button's left edge (25% in from the centre
  //    line would hit the text), and take the bar's span from its first to last blue row.
  const cx = Math.floor(w / 2);
  const probeX = Math.floor(w * 0.42);
  let top = -1;
  let bottom = -1;
  for (let y = Math.floor(h * 0.3); y < Math.floor(h * 0.48); y++) {
    if (isButtonBlue(at(probeX, y))) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  const barH = bottom - top + 1;
  if (top < 0 || barH < h * 0.025 || barH > h * 0.07) return false;

  // Width of the bar on that row, walking out from the probe column.
  let left = probeX;
  let right = probeX;
  while (left > 0 && isButtonBlue(at(left - 1, top + 2))) left--;
  while (right < w - 1 && isButtonBlue(at(right + 1, top + 2))) right++;
  const barW = right - left + 1;
  const offCentre = Math.abs((left + right) / 2 - cx);
  return barW > w * 0.15 && barW < w * 0.3 && offCentre < w * 0.03;
}

module.exports = { isTableauSignInImage, decodePng };
