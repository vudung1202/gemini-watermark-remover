import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { cleanPatch, detectWatermark, grayFromRGBA, patchRect, sampleTimes, searchArea, starTemplate } from './watermark.ts';

const W = 360;
const H = 640;
const N = 24;
const FPS = 12;
const SX = 280;
const SY = 560;

/** Video giả lập giống python/tests: nền đổi màu theo thời gian, có thể chèn ngôi sao trắng bán trong suốt. */
function synthetic(withStar: boolean, alpha = 0.28, dark = false): Uint8ClampedArray[] {
  const star = starTemplate(28);
  return Array.from({ length: N }, (_, f) => {
    const t = f / (N - 1);
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let px = [60 + 80 * t + (x / W) * 40, 40 + 60 * (1 - t) + (y / H) * 30, 90 + 40 * t];
        if (dark) px = px.map((v) => v * 0.25);
        const inStar = withStar && x >= SX && x < SX + 28 && y >= SY && y < SY + 28;
        const a = inStar ? star[(y - SY) * 28 + x - SX] * alpha : 0;
        for (let c = 0; c < 3; c++) rgba[(y * W + x) * 4 + c] = Math.floor(a * 255 + (1 - a) * px[c]);
        rgba[(y * W + x) * 4 + 3] = 255;
      }
    }
    return rgba;
  });
}

function detect(frames: Uint8ClampedArray[]) {
  const q = searchArea(W, H);
  const grays = sampleTimes(N / FPS).map((s) => {
    const frame = frames[Math.round(s * FPS)];
    const crop = new Uint8ClampedArray(q.w * q.h * 4);
    for (let y = 0; y < q.h; y++) crop.set(frame.subarray(((q.y + y) * W + q.x) * 4, ((q.y + y) * W + q.x + q.w) * 4), y * q.w * 4);
    return grayFromRGBA(crop);
  });
  return detectWatermark(grays, W, H);
}

/** Xoá logo rồi trả về các khung RGB đầy đủ đã ghép vùng sạch vào. */
function remove(frames: Uint8ClampedArray[]) {
  const det = detect(frames);
  assert.ok(det, 'phải tìm thấy watermark');
  assert.equal(det.kind, 'star');
  const r = patchRect(det, W, H);
  const patches = new Uint8Array(N * r.w * r.h * 3);
  frames.forEach((frame, f) => {
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) for (let c = 0; c < 3; c++) {
      patches[((f * r.h + y) * r.w + x) * 3 + c] = frame[((r.y + y) * W + r.x + x) * 4 + c];
    }
  });
  const { cleaned, alpha } = cleanPatch(patches, N, r.w, r.h, det.x - r.x, det.y - r.y, det.w);
  const out = frames.map((frame, f) => {
    const copy = frame.slice();
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) for (let c = 0; c < 3; c++) {
      copy[((r.y + y) * W + r.x + x) * 4 + c] = cleaned[((f * r.h + y) * r.w + x) * 3 + c];
    }
    return copy;
  });
  return { det, alpha, out };
}

function meanRegion(frame: Uint8ClampedArray, y0: number, y1: number, x0: number, x1: number): number {
  let s = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) s += frame[(y * W + x) * 4 + c];
  return s / ((y1 - y0) * (x1 - x0) * 3);
}

test('mẫu ngôi sao khớp Image.resize(BILINEAR) của Pillow', () => {
  // Tổng và sha1 lấy từ python/watermark.py (_star_template * 255, làm tròn về uint8).
  const expected: [number, number, string][] = [
    [20, 33900, '5c7baf96b017'], [24, 48732, 'ad245bb83922'], [28, 66316, '616abc5c55a6'], [36, 109692, '45ea58c0087b'],
    [48, 195056, '13f749652a36'], [50, 211352, '77a4ff1d65a0'], [64, 346564, '3df44f00694f'], [73, 451066, '9ca71e2f60df'],
    [96, 779524, '55af832e0e78'], [120, 1218444, '360ef97a5291'],
  ];
  for (const [size, sum, sha] of expected) {
    const bytes = Uint8Array.from(starTemplate(size), (v) => Math.round(v * 255));
    assert.equal(bytes.reduce((a, b) => a + b, 0), sum, `tổng cỡ ${size}`);
    assert.equal(createHash('sha1').update(bytes).digest('hex').slice(0, 12), sha, `sha1 cỡ ${size}`);
  }
});

test('không báo watermark trên video sạch', () => {
  assert.equal(detect(synthetic(false)), null);
});

test('tìm đúng chỗ và xoá sạch ngôi sao', () => {
  const { det, alpha, out } = remove(synthetic(true));
  assert.ok(Math.abs(det.x - SX) <= 2 && Math.abs(det.y - SY) <= 2, `vị trí ${det.x},${det.y}`);
  assert.ok(alpha >= 0.18 && alpha <= 0.38, `alpha ${alpha}`);
  // Độ sáng vùng ngôi sao trở về gần nền xung quanh.
  const core = meanRegion(out[0], SY + 8, SY + 20, SX + 8, SX + 20);
  const ring = meanRegion(out[0], SY - 8, SY - 2, SX + 8, SX + 20);
  assert.ok(Math.abs(core - ring) < 6, `core ${core} ring ${ring}`);
});

test('xoá được logo đậm trên nền tối', () => {
  // Logo đậm (alpha 0.55) trên nền tối: trước đây alpha bị kẹp 0.45 nên còn lại ngôi sao xám.
  const { out } = remove(synthetic(true, 0.55, true));
  for (const frame of out) {
    const core = meanRegion(frame, SY + 8, SY + 20, SX + 8, SX + 20);
    const ring = meanRegion(frame, SY - 8, SY - 2, SX + 8, SX + 20);
    assert.ok(Math.abs(core - ring) < 6, `core ${core} ring ${ring}`);
  }
});
