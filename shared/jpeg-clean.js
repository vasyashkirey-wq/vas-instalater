// A JPEG for the public website without what the camera wrote into it: GPS position (= the client's address),
// date, phone model, XMP, comments. Only the image itself is kept, plus the colour profile (APP2 ICC), the
// Adobe marker (APP14, needed to decode some files) and the orientation, written back as a minimal EXIF block
// so the photo is not shown sideways.
// Returns a new Uint8Array, or null when the bytes are not a JPEG this can read.

const u16 = (b, i, le) => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
const u32 = (b, i, le) => (le ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0);

// Orientation (1–8) from an APP1 "Exif\0\0" payload, or 1
export function exifOrientation(seg) {
  if (seg.length < 14 || String.fromCharCode(...seg.subarray(0, 6)) !== "Exif\0\0") return 1;
  const t = seg.subarray(6);
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return 1;
  if (u16(t, 2, le) !== 42) return 1;
  const ifd = u32(t, 4, le);
  if (ifd + 2 > t.length) return 1;
  const n = u16(t, ifd, le);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) break;
    if (u16(t, e, le) === 0x0112) {
      const v = u16(t, e + 8, le);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

// APP1 with one tag: Orientation (big-endian TIFF)
function orientationApp1(o) {
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = payload.length + 2;
  return [0xff, 0xe1, len >> 8, len & 0xff, ...payload];
}

export function cleanJpeg(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out = [new Uint8Array([0xff, 0xd8])];
  let i = 2, orientation = 1, wroteOrientation = false, scan = false;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    let m = b[i + 1];
    if (m === 0xff) { i++; continue; }                       // fill byte
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; } // markers without a length
    const len = u16(b, i + 2, false);
    if (len < 2 || i + 2 + len > b.length) return null;
    const seg = b.subarray(i + 4, i + 2 + len);
    if (m === 0xda) {
      // Start of scan: the rest of the file is image data
      if (orientation !== 1 && !wroteOrientation) { out.push(new Uint8Array(orientationApp1(orientation))); wroteOrientation = true; }
      out.push(b.subarray(i));
      scan = true;
      break;
    }
    if (m === 0xe1) {
      const o = exifOrientation(seg);
      if (o !== 1) orientation = o;
    }
    const keep = m === 0xe0 || m === 0xe2 || m === 0xee || (m >= 0xc0 && m <= 0xcf) || m === 0xdb || m === 0xdd || m === 0xc4;
    if (keep) {
      // The orientation block goes right after JFIF/ICC/Adobe, before the frame header
      if (m < 0xe0 && orientation !== 1 && !wroteOrientation) { out.push(new Uint8Array(orientationApp1(orientation))); wroteOrientation = true; }
      out.push(b.subarray(i, i + 2 + len));
    }
    i += 2 + len;
  }
  if (!scan) return null; // cut before the image data
  let size = 0;
  for (const p of out) size += p.length;
  const res = new Uint8Array(size);
  let o = 0;
  for (const p of out) { res.set(p, o); o += p.length; }
  return res;
}
