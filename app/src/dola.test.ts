import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanDolaPatch, dolaTemplate } from './dola.ts';
import { detectWatermark, patchRect, searchArea } from './watermark.ts';

for (const [width, height, size] of [[360, 640, 43], [720, 1280, 86]]) {
  test(`tìm chữ Dola AI cỡ ${size} và xoá cả bóng trên nền có cạnh dọc`, () => {
    const q = searchArea(width, height);
    const { w, h, data } = dolaTemplate(size);
    const x = q.w - w - 12, y = q.h - h - 15;
    const grays = [40, 120, 160].map((bg) => {
      const gray = new Float32Array(q.w * q.h).fill(bg);
      data.forEach((v, i) => { if (v) gray[(y + Math.floor(i / w)) * q.w + x + i % w] = 235; });
      return gray;
    });
    const det = detectWatermark(grays, width, height);
    assert.ok(det);
    assert.deepEqual([det.kind, det.w, det.h, det.x, det.y], ['dola', w, h, q.x + x, q.y + y]);
    const r = patchRect(det, width, height);
    const ox = det.x - r.x, oy = det.y - r.y;
    const orig = Uint8Array.from({ length: 2 * r.w * r.h * 3 }, (_, i) => {
      const pixel = Math.floor(i / 3);
      return 20 + Math.floor(pixel / r.w) % r.h + (pixel % r.w > r.w / 2 ? 80 : 0) + (i % 3) * 10 + Math.floor(pixel / (r.w * r.h)) * 30;
    });
    const marked = orig.slice();
    for (const [dx, dy, level] of [[1, 2, 30], [0, 0, 235]]) {
      for (let f = 0; f < 2; f++) data.forEach((v, i) => {
        const k = ((f * r.h + oy + dy + Math.floor(i / w)) * r.w + ox + dx + i % w) * 3;
        if (v) marked.fill(level, k, k + 3);
      });
    }
    assert.notDeepEqual(marked, orig);
    assert.deepEqual(cleanDolaPatch(marked, r.w, r.h, ox, oy, w, h), orig);
  });
}

test('không xoá chữ Dola AI chỉ thoáng xuất hiện trong một khung', () => {
  const q = searchArea(360, 640);
  const clean = new Float32Array(q.w * q.h).fill(70), flash = clean.slice();
  const { w, data } = dolaTemplate(43);
  data.forEach((v, i) => { if (v) flash[(100 + Math.floor(i / w)) * q.w + 60 + i % w] = 240; });
  assert.equal(detectWatermark([clean, flash, clean], 360, 640), null);
});
