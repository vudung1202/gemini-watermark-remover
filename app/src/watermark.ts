/**
 * Tìm ngôi sao Gemini / Veo và chữ Dola AI ở góc dưới phải video.
 * Thuật toán ngôi sao giữ nguyên như python/watermark.py; xử lý chữ nằm ở dola.ts.
 *
 * 1. Tìm: trung vị (khung - làm mờ 35px) trên ~10 khung góc dưới phải, so khớp mẫu ngôi sao bằng NCC.
 * 2. Xoá: căn ngôi sao ở mức dưới 1 px, nội suy Laplace toàn vùng mask; khung có chữ hoặc cạnh sắc đi qua
 *    thì dùng Reverse Alpha Blending với độ mờ từng pixel học từ chính video để không méo nét.
 */

import { DOLA_WIDTH, dolaPad, dolaTemplate } from './dola.ts';

// Mẫu ngôi sao 4 cánh chuẩn 49x49 (0..255), cùng dữ liệu với _STAR49_B64 bên Python nhưng đã giải nén.
const STAR49_B64 = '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';
const STAR49 = Uint8Array.from(atob(STAR49_B64), (c) => c.charCodeAt(0));
const MIN_SCORE = 0.5;
const PAD = 6;

export interface Detection extends Rect {
  kind: 'star' | 'dola';
  score: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** round() của Python: làm tròn nửa về số chẵn. */
function roundHalfEven(v: number): number {
  const f = Math.floor(v);
  const d = v - f;
  if (d !== 0.5) return d < 0.5 ? f : f + 1;
  return f % 2 === 0 ? f : f + 1;
}

/** Chỉ số biên kiểu 'reflect' của scipy.ndimage (d c b a | a b c d | d c b a). */
function reflect(i: number, n: number): number {
  const p = 2 * n;
  const m = ((i % p) + p) % p;
  return m < n ? m : p - 1 - m;
}

/** Hệ số nội suy BILINEAR của Pillow (có khử răng cưa khi thu nhỏ), dạng số nguyên 22 bit như ImagingResample. */
function pilCoeffs(inSize: number, outSize: number): { min: number[]; k: number[][] } {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const min: number[] = [];
  const k: number[][] = [];
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    const xmin = Math.max(0, Math.trunc(center - filterscale + 0.5));
    const xmax = Math.min(inSize, Math.trunc(center + filterscale + 0.5)) - xmin;
    const w: number[] = [];
    let ww = 0;
    for (let x = 0; x < xmax; x++) {
      const t = Math.abs((x + xmin - center + 0.5) / filterscale);
      w.push(t < 1 ? 1 - t : 0);
      ww += w[x];
    }
    min.push(xmin);
    k.push(w.map((v) => Math.trunc((ww !== 0 ? v / ww : v) * 4194304 + 0.5)));
  }
  return { min, k };
}

const clip8 = (v: number) => Math.min(255, Math.max(0, Math.floor(v / 4194304)));

const templates = new Map<number, Float32Array>();

/** Mẫu ngôi sao cỡ size x size, giá trị 0..1; giống Image.resize(BILINEAR) của Pillow trên ảnh 8 bit. */
export function starTemplate(size: number): Float32Array {
  const cached = templates.get(size);
  if (cached) return cached;
  let img: Uint8Array = STAR49;
  if (size !== 49) {
    const { min, k } = pilCoeffs(49, size);
    const tmp = new Uint8Array(49 * size);
    for (let y = 0; y < 49; y++) {
      for (let x = 0; x < size; x++) {
        let s = 2097152;
        for (let i = 0; i < k[x].length; i++) s += STAR49[y * 49 + min[x] + i] * k[x][i];
        tmp[y * size + x] = clip8(s);
      }
    }
    img = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let s = 2097152;
        for (let i = 0; i < k[y].length; i++) s += tmp[(min[y] + i) * size + x] * k[y][i];
        img[y * size + x] = clip8(s);
      }
    }
  }
  const out = Float32Array.from(img, (v) => v / 255);
  templates.set(size, out);
  return out;
}

/** uniform_filter(size=35) của scipy trên ảnh h x w, biên 'reflect'. */
function boxFilter(src: Float32Array, h: number, w: number, size = 35): Float32Array {
  const r = size >> 1;
  const tmp = new Float64Array(h * w);
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += src[reflect(k, h) * w + x];
    for (let y = 0; y < h; y++) {
      tmp[y * w + x] = s / size;
      s += src[reflect(y + r + 1, h) * w + x] - src[reflect(y - r, h) * w + x];
    }
  }
  const out = new Float32Array(h * w);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[row + reflect(k, w)];
    for (let x = 0; x < w; x++) {
      out[row + x] = s / size;
      s += tmp[row + reflect(x + r + 1, w)] - tmp[row + reflect(x - r, w)];
    }
  }
  return out;
}

function median(values: ArrayLike<number>): number {
  const v = Float64Array.from(values).sort();
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** np.percentile(values, q), nội suy tuyến tính. */
function percentile(values: ArrayLike<number>, q: number): number {
  const v = Float64Array.from(values).sort();
  const pos = ((v.length - 1) * q) / 100;
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, v.length - 1);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

/** Trung vị theo từng pixel của (ảnh - làm mờ 35px) trên nhiều khung: phần tĩnh như logo nổi lên, cảnh động bị triệt. */
function staticDiff(grays: Float32Array[], h: number, w: number): Float32Array {
  const diffs = grays.map((g) => {
    const blur = boxFilter(g, h, w);
    return g.map((v, i) => v - blur[i]);
  });
  const out = new Float32Array(h * w);
  const col = new Float64Array(diffs.length);
  for (let i = 0; i < out.length; i++) {
    for (let f = 0; f < diffs.length; f++) col[f] = diffs[f][i];
    out[i] = median(col);
  }
  return out;
}

const twiddles = new Map<number, { cos: Float64Array; sin: Float64Array }>();

/** FFT phức cơ số 2 tại chỗ; n là luỹ thừa của 2. */
function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  let tw = twiddles.get(n);
  if (!tw) {
    tw = { cos: new Float64Array(n >> 1), sin: new Float64Array(n >> 1) };
    for (let k = 0; k < n >> 1; k++) {
      tw.cos[k] = Math.cos((-2 * Math.PI * k) / n);
      tw.sin[k] = Math.sin((-2 * Math.PI * k) / n);
    }
    twiddles.set(n, tw);
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const r = re[i];
      re[i] = re[j];
      re[j] = r;
      const m = im[i];
      im[i] = im[j];
      im[j] = m;
    }
  }
  const sign = inverse ? -1 : 1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const stride = n / len;
    for (let j = 0; j < half; j++) {
      const cr = tw.cos[j * stride];
      const ci = sign * tw.sin[j * stride];
      for (let i = j; i < n; i += len) {
        const a = i + half;
        const vr = re[a] * cr - im[a] * ci;
        const vi = re[a] * ci + im[a] * cr;
        re[a] = re[i] - vr;
        im[a] = im[i] - vi;
        re[i] += vr;
        im[i] += vi;
      }
    }
  }
}

function fft2(re: Float64Array, im: Float64Array, rows: number, cols: number, inverse: boolean): void {
  for (let r = 0; r < rows; r++) fft(re.subarray(r * cols, (r + 1) * cols), im.subarray(r * cols, (r + 1) * cols), inverse);
  const cr = new Float64Array(rows);
  const ci = new Float64Array(rows);
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      cr[r] = re[r * cols + c];
      ci[r] = im[r * cols + c];
    }
    fft(cr, ci, inverse);
    for (let r = 0; r < rows; r++) {
      re[r * cols + c] = cr[r];
      im[r * cols + c] = ci[r];
    }
  }
}

const pow2 = (n: number) => 2 ** Math.ceil(Math.log2(n));

/** Normalized cross-correlation (như _ncc_peak bên Python) cho nhiều cỡ mẫu; trả về đỉnh cao nhất. */
function nccBest(image: Float32Array, ih: number, iw: number, candidates: { kind: Detection['kind']; w: number; h: number; data: Float32Array }[]) {
  const P = pow2(ih);
  const Q = pow2(iw);
  const imgRe = new Float64Array(P * Q);
  const imgIm = new Float64Array(P * Q);
  for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) imgRe[y * Q + x] = image[y * iw + x];
  fft2(imgRe, imgIm, P, Q, false);
  // Ảnh tích phân cho tổng và tổng bình phương của từng cửa sổ.
  const S = new Float64Array((ih + 1) * (iw + 1));
  const S2 = new Float64Array((ih + 1) * (iw + 1));
  for (let y = 0; y < ih; y++) {
    for (let x = 0; x < iw; x++) {
      const v = image[y * iw + x];
      const i = (y + 1) * (iw + 1) + x + 1;
      S[i] = v + S[i - 1] + S[i - iw - 1] - S[i - iw - 2];
      S2[i] = v * v + S2[i - 1] + S2[i - iw - 1] - S2[i - iw - 2];
    }
  }

  let best: Detection | null = null;
  for (const { kind, w, h, data: t } of candidates) {
    const threshold = kind === 'dola' ? 0.72 : MIN_SCORE;
    let mean = 0;
    for (const v of t) mean += v;
    mean /= t.length;
    let tNorm = 0;
    for (const v of t) tNorm += (v - mean) ** 2;
    tNorm = Math.sqrt(tNorm);
    if (tNorm < 1e-6) continue;
    const re = new Float64Array(P * Q);
    const im = new Float64Array(P * Q);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) re[y * Q + x] = t[y * w + x] - mean;
    fft2(re, im, P, Q, false);
    // corr = IFFT(F(ảnh) * conj(F(mẫu))): tương quan vòng, không bị cuộn ở vùng 'valid' vì đã đệm tới P x Q.
    for (let i = 0; i < re.length; i++) {
      const r = imgRe[i] * re[i] + imgIm[i] * im[i];
      im[i] = imgIm[i] * re[i] - imgRe[i] * im[i];
      re[i] = r;
    }
    fft2(re, im, P, Q, true);
    const n = w * h;
    const floor = (tNorm * 10) ** 2;
    // Nội suy chữ cần hai hàng nền sạch, không nhận logo sát mép dưới.
    const margin = kind === 'dola' ? dolaPad(h) : 0;
    for (let y = 0; y <= ih - h - margin; y++) {
      for (let x = 0; x <= iw - w; x++) {
        const a = y * (iw + 1) + x;
        const b = a + h * (iw + 1);
        const sum = S[b + w] - S[b] - S[a + w] + S[a];
        const sq = S2[b + w] - S2[b] - S2[a + w] + S2[a];
        const corr = re[y * Q + x] / (P * Q);
        const score = corr / (tNorm * Math.sqrt(Math.max(sq - (sum * sum) / n, floor)));
        if (score >= threshold && (!best || score > best.score)) best = { kind, x, y, w, h, score };
      }
    }
  }
  return best;
}

/** Góc dưới phải nơi tìm watermark: từ 65% chiều ngang và 75% chiều dọc trở đi. */
export function searchArea(width: number, height: number): Rect {
  const x = Math.trunc(width * 0.65);
  const y = Math.trunc(height * 0.75);
  return { x, y, w: width - x, h: height - y };
}

/** Ảnh xám (luma BT.601, 0..255) từ dữ liệu RGBA của canvas, gần với `-pix_fmt gray` của ffmpeg. */
export function grayFromRGBA(rgba: Uint8ClampedArray): Float32Array {
  const g = new Float32Array(rgba.length / 4);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  return g;
}

/** Các mốc giây lấy mẫu để tìm logo: tối đa 1 khung/giây, khoảng 10 khung cho cả video. */
export function sampleTimes(duration: number): number[] {
  const fps = Math.min(1, 10 / Math.max(duration, 0.5));
  const times: number[] = [];
  for (let k = 0; k / fps < duration; k++) times.push(k / fps);
  return times;
}

/**
 * So khớp mẫu ngôi sao và chữ Dola AI trên cùng ảnh trung vị góc dưới phải.
 * `grays`: các khung xám (0..255) của vùng searchArea(width, height), lấy ở các mốc sampleTimes(duration).
 */
export function detectWatermark(grays: Float32Array[], width: number, height: number): Detection | null {
  if (width < 120 || height < 120 || grays.length === 0) return null;
  const q = searchArea(width, height);
  const diff = staticDiff(grays, q.h, q.w);
  const scaled = Math.max(24, roundHalfEven((width * 49) / 720));
  const sizes = [...new Set([scaled, 36, 49, 64, 72, 96])]
    .filter((s) => s >= 24 && s <= Math.min(q.w, q.h) - 8)
    .sort((a, b) => a - b);
  const dolaWidths = [...new Set([DOLA_WIDTH, Math.round(Math.min(width, height) * DOLA_WIDTH / 720)])];
  const best = nccBest(diff, q.h, q.w, [
    ...sizes.map((s) => ({ kind: 'star' as const, w: s, h: s, data: starTemplate(s) })),
    ...dolaWidths.filter((w) => w >= 22 && w <= q.w).map((w) => ({ kind: 'dola' as const, ...dolaTemplate(w) })),
  ]);
  return best && { ...best, x: q.x + best.x, y: q.y + best.y };
}

/** Vùng nhỏ quanh logo cần đọc và ghi đè (toạ độ chẵn cho yuv420). */
export function patchRect(det: Detection, width: number, height: number): Rect {
  const pad = det.kind === 'dola' ? dolaPad(det.h) : PAD;
  const x = Math.max(0, (det.x - pad) & ~1);
  const y = Math.max(0, (det.y - pad) & ~1);
  return { x, y, w: Math.min(width - x, det.w + 2 * pad + 1) & ~1, h: Math.min(height - y, det.h + 2 * pad + 1) & ~1 };
}

/** scipy.ndimage.shift(order=1, mode='constant', cval=0): nội suy song tuyến, ngoài biên bằng 0. */
function shift(src: Float32Array, h: number, w: number, dy: number, dx: number): Float32Array {
  const out = new Float32Array(h * w);
  for (let i = 0; i < h; i++) {
    const sy = i - dy;
    if (sy < 0 || sy > h - 1) continue;
    const y0 = Math.floor(sy);
    const y1 = Math.min(y0 + 1, h - 1);
    const fy = sy - y0;
    for (let j = 0; j < w; j++) {
      const sx = j - dx;
      if (sx < 0 || sx > w - 1) continue;
      const x0 = Math.floor(sx);
      const x1 = Math.min(x0 + 1, w - 1);
      const fx = sx - x0;
      const top = src[y0 * w + x0] * (1 - fx) + src[y0 * w + x1] * fx;
      const bottom = src[y1 * w + x0] * (1 - fx) + src[y1 * w + x1] * fx;
      out[i * w + j] = top * (1 - fy) + bottom * fy;
    }
  }
  return out;
}

/** binary_dilation với cấu trúc chữ thập (4 hướng), lặp `iterations` lần. */
function dilate(mask: Uint8Array, h: number, w: number, iterations: number): Uint8Array {
  let cur = mask;
  for (let it = 0; it < iterations; it++) {
    const next = new Uint8Array(h * w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        next[i] = cur[i] | (y > 0 ? cur[i - w] : 0) | (y < h - 1 ? cur[i + w] : 0) | (x > 0 ? cur[i - 1] : 0) | (x < w - 1 ? cur[i + 1] : 0);
      }
    }
    cur = next;
  }
  return cur;
}

/** Khung xám (trung bình 3 kênh) của khung thứ f trong mảng RGB. */
function grayOf(frames: Uint8Array, f: number, n: number): Float32Array {
  const g = new Float32Array(n);
  const base = f * n * 3;
  for (let i = 0; i < n; i++) g[i] = (frames[base + i * 3] + frames[base + i * 3 + 1] + frames[base + i * 3 + 2]) / 3;
  return g;
}

function placeTemplate(pw: number, ph: number, ox: number, oy: number, sz: number, cand: number): Float32Array {
  const base = new Float32Array(ph * pw);
  const cx = Math.max(0, Math.min(pw - cand, ox + Math.floor((sz - cand) / 2)));
  const cy = Math.max(0, Math.min(ph - cand, oy + Math.floor((sz - cand) / 2)));
  const t = starTemplate(cand);
  for (let y = 0; y < cand; y++) for (let x = 0; x < cand; x++) base[(cy + y) * pw + cx + x] = t[y * cand + x];
  return base;
}

/** Căn lại kích thước và độ lệch dưới 1 px để tách đúng biên ngôi sao của từng video. */
function refineShape(frames: Uint8Array, count: number, pw: number, ph: number, ox: number, oy: number, sz: number): Float32Array {
  const n = pw * ph;
  const step = Math.max(1, Math.floor(count / 12));
  const grays: Float32Array[] = [];
  for (let f = 0; f < count; f += step) grays.push(grayOf(frames, f, n));
  const diff = staticDiff(grays, ph, pw);

  let best = { score: -1, dx: 0, dy: 0, size: sz };
  const sizes = [sz - 1, sz, sz + 1].filter((s) => s >= 20 && s <= Math.min(pw, ph) - 4);
  for (const cand of sizes) {
    const base = placeTemplate(pw, ph, ox, oy, sz, cand);
    for (let a = 0; a <= 16; a++) {
      const dy = -2 + a * 0.25;
      for (let b = 0; b <= 16; b++) {
        const dx = -2 + b * 0.25;
        const t = shift(base, ph, pw, dy, dx);
        let mean = 0;
        for (const v of t) mean += v;
        mean /= n;
        let dot = 0;
        let norm = 0;
        for (let i = 0; i < n; i++) {
          const tz = t[i] - mean;
          dot += diff[i] * tz;
          norm += tz * tz;
        }
        const score = dot / (Math.sqrt(norm) + 1e-6);
        if (score > best.score) best = { score, dx, dy, size: cand };
      }
    }
  }
  const shape = shift(placeTemplate(pw, ph, ox, oy, sz, best.size), ph, pw, best.dy, best.dx);
  return shape.map((v) => Math.min(1, Math.max(0, v)));
}

/**
 * Giải phương trình Laplace trên vùng mask (biên là các pixel đã biết xung quanh).
 * Ma trận đối xứng xác định dương dạng băng nên phân rã Cholesky một lần rồi giải cho từng khung, từng kênh.
 */
function laplaceSolver(mask: Uint8Array, h: number, w: number) {
  const idx = new Int32Array(h * w).fill(-1);
  const pixels: number[] = [];
  for (let i = 0; i < h * w; i++) if (mask[i]) idx[i] = pixels.push(i) - 1;
  const n = pixels.length;
  const deg = new Float64Array(n);
  const unknownNb: number[][] = [];
  const knownNb: number[][] = [];
  let bw = 0;
  pixels.forEach((p, i) => {
    const y = Math.floor(p / w);
    const x = p % w;
    const un: number[] = [];
    const kn: number[] = [];
    for (const [ny, nx] of [[y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]]) {
      if (ny < 0 || ny >= h || nx < 0 || nx >= w) continue;
      deg[i]++;
      const j = idx[ny * w + nx];
      if (j >= 0) {
        un.push(j);
        bw = Math.max(bw, i - j);
      } else kn.push(ny * w + nx);
    }
    unknownNb.push(un);
    knownNb.push(kn);
  });

  // L[i][j] với j trong [i - bw, i] lưu ở L[i * (bw + 1) + j - i + bw].
  const W = bw + 1;
  const L = new Float64Array(n * W);
  for (let i = 0; i < n; i++) {
    L[i * W + bw] = deg[i];
    for (const j of unknownNb[i]) if (j < i) L[i * W + j - i + bw] = -1;
  }
  for (let i = 0; i < n; i++) {
    for (let j = Math.max(0, i - bw); j <= i; j++) {
      let s = L[i * W + j - i + bw];
      for (let k = Math.max(0, i - bw); k < j; k++) s -= L[i * W + k - i + bw] * L[j * W + k - j + bw];
      L[i * W + j - i + bw] = i === j ? Math.sqrt(s) : s / L[j * W + bw];
    }
  }

  const rhs = new Float64Array(n);
  return {
    pixels,
    /** Giá trị nội suy (đã kẹp 0..255) tại các pixel mask cho một kênh của một khung. */
    solve(value: (pixel: number) => number, out: Float32Array, offset: number, stride: number): void {
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (const p of knownNb[i]) s += value(p);
        for (let k = Math.max(0, i - bw); k < i; k++) s -= L[i * W + k - i + bw] * rhs[k];
        rhs[i] = s / L[i * W + bw];
      }
      for (let i = n - 1; i >= 0; i--) {
        let s = rhs[i];
        for (let k = i + 1; k <= Math.min(n - 1, i + bw); k++) s -= L[k * W + i - k + bw] * rhs[k];
        rhs[i] = s / L[i * W + bw];
      }
      for (let i = 0; i < n; i++) out[offset + i * stride] = Math.min(255, Math.max(0, rhs[i]));
    },
  };
}

/** Độ chi tiết (phân vị 92 của độ lớn gradient Sobel) trên vòng pixel quanh mask, đo trên khung gốc. */
function ringDetail(gray: Float32Array, h: number, w: number, ring: number[]): number {
  const g = (y: number, x: number) => gray[reflect(y, h) * w + reflect(x, w)];
  const vals = ring.map((p) => {
    const y = Math.floor(p / w);
    const x = p % w;
    const dx = (yy: number) => g(yy, x + 1) - g(yy, x - 1);
    const gx = dx(y - 1) + 2 * dx(y) + dx(y + 1);
    const dy = (xx: number) => g(y + 1, xx) - g(y - 1, xx);
    const gy = dy(x - 1) + 2 * dy(x) + dy(x + 1);
    return Math.hypot(gx, gy);
  });
  return percentile(vals, 92);
}

/** Độ mờ chung của logo đo trên các khung nền phẳng; dùng khi không đủ khung để học độ mờ từng pixel. */
function estimateAlpha(frames: Uint8Array, count: number, w: number, h: number, shape: Float32Array): number {
  const n = w * h;
  const core: number[] = [];
  const near = dilate(Uint8Array.from(shape, (v) => (v > 0.05 ? 1 : 0)), h, w, 4);
  const ring: number[] = [];
  for (let i = 0; i < n; i++) {
    if (shape[i] > 0.75) core.push(i);
    if (near[i] && shape[i] === 0) ring.push(i);
  }
  const std = (f: number, px: number[]) => {
    let s = 0;
    let s2 = 0;
    for (const p of px) for (let c = 0; c < 3; c++) {
      const v = frames[(f * n + p) * 3 + c];
      s += v;
      s2 += v * v;
    }
    const m = s / (px.length * 3);
    return Math.sqrt(Math.max(0, s2 / (px.length * 3) - m * m));
  };
  const vals: number[] = [];
  const stride = Math.max(1, Math.floor(count / 60));
  if (ring.length >= 3 && core.length) {
    for (let f = 0; f < count; f += stride) {
      if (!(std(f, ring) < 12 && std(f, core) < 10)) continue;
      for (let c = 0; c < 3; c++) {
        // Mặt phẳng nền a + b*x + c*y khớp bình phương tối thiểu trên vòng ngoài, giải hệ chuẩn 3x3.
        const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        const r = [0, 0, 0];
        for (const p of ring) {
          const row = [1, p % w, Math.floor(p / w)];
          const v = frames[(f * n + p) * 3 + c];
          for (let a = 0; a < 3; a++) {
            r[a] += row[a] * v;
            for (let b = 0; b < 3; b++) M[a][b] += row[a] * row[b];
          }
        }
        const coef = solve3(M, r);
        let b = 0;
        let o = 0;
        for (const p of core) {
          b += coef[0] + coef[1] * (p % w) + coef[2] * Math.floor(p / w);
          o += frames[(f * n + p) * 3 + c];
        }
        b /= core.length;
        o /= core.length;
        if (b < 175 && o > b) vals.push((o - b) / (255 - b));
      }
    }
  }
  // Dùng phân vị thấp (20%) để tránh nhiễu sáng như hạt tuyết làm đội alpha lên.
  const alpha = vals.length ? percentile(vals, 20) : 0.25;
  return Math.min(0.45, Math.max(0.12, alpha));
}

function solve3(M: number[][], r: number[]): number[] {
  const det = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d = det(M);
  if (Math.abs(d) < 1e-9) return [r[0] / Math.max(M[0][0], 1), 0, 0];
  return [0, 1, 2].map((c) => det(M.map((row, i) => row.map((v, j) => (j === c ? r[i] : v)))) / d);
}

/**
 * Xoá ngôi sao khỏi các khung vùng nhỏ quanh logo.
 * `frames`: count khung RGB liên tiếp, mỗi khung pw x ph; (ox, oy, sz): vị trí và cỡ logo trong vùng đó.
 * Trả về các khung đã sạch (cùng định dạng) và độ mờ trung vị của logo.
 */
export function cleanPatch(
  frames: Uint8Array, count: number, pw: number, ph: number, ox: number, oy: number, sz: number,
): { cleaned: Uint8Array; alpha: number } {
  const n = pw * ph;
  const shape = refineShape(frames, count, pw, ph, ox, oy, sz);
  const mask = dilate(Uint8Array.from(shape, (v) => (v > 0.02 ? 1 : 0)), ph, pw, 2);
  const solver = laplaceSolver(mask, ph, pw);
  const m = solver.pixels.length;

  // Nội suy Laplace từng khung, từng kênh: inp[(f * m + i) * 3 + c].
  const inp = new Float32Array(count * m * 3);
  for (let f = 0; f < count; f++) {
    for (let c = 0; c < 3; c++) solver.solve((p) => frames[(f * n + p) * 3 + c], inp, f * m * 3 + c, 3);
  }

  // Đo chi tiết trên khung GỐC ở vòng nền ngoài mask: đo trong lớp đã tách thì viền sao còn sót
  // sẽ tự tạo gradient và luôn chọn nhầm nhánh tách lớp.
  const outer = dilate(mask, ph, pw, 5);
  const ring: number[] = [];
  for (let i = 0; i < n; i++) if (outer[i] && !mask[i]) ring.push(i);
  const detail = Array.from({ length: count }, (_, f) => ringDetail(grayOf(frames, f, n), ph, pw, ring));

  // Độ mờ từng pixel của logo trắng, bình phương tối thiểu trên các khung nền phẳng (nơi nội suy gần nền thật).
  const aMap = new Float32Array(n);
  const smooth = detail.map((d) => d < 40);
  if (smooth.filter(Boolean).length >= 8) {
    solver.pixels.forEach((p, i) => {
      let num = 0;
      let den = 0;
      for (let f = 0; f < count; f++) {
        if (!smooth[f]) continue;
        for (let c = 0; c < 3; c++) {
          const b = inp[(f * m + i) * 3 + c];
          const d = 255 - b;
          num += (frames[(f * n + p) * 3 + c] - b) * d;
          den += d * d;
        }
      }
      aMap[p] = Math.min(0.8, Math.max(0, num / Math.max(den, 1e-6)));
    });
  } else {
    const alpha = estimateAlpha(frames, count, pw, ph, shape);
    for (let i = 0; i < n; i++) aMap[i] = shape[i] * alpha;
  }

  const cleaned = frames.slice();
  const where = new Int32Array(n).fill(-1);
  solver.pixels.forEach((p, i) => (where[p] = i));
  for (let f = 0; f < count; f++) {
    const wUnb = Math.min(1, Math.max(0, (detail[f] - 60) / 60));
    for (let p = 0; p < n; p++) {
      const a = aMap[p];
      const i = where[p];
      if (a === 0 && i < 0) continue;
      for (let c = 0; c < 3; c++) {
        const k = (f * n + p) * 3 + c;
        const unb = Math.min(255, Math.max(0, (frames[k] - a * 255) / Math.max(1 - a, 0.05)));
        const base = i >= 0 ? inp[(f * m + i) * 3 + c] : frames[k];
        cleaned[k] = Math.min(255, Math.max(0, wUnb * unb + (1 - wUnb) * base));
      }
    }
  }

  const core: number[] = [];
  for (let i = 0; i < n; i++) if (shape[i] > 0.75) core.push(aMap[i]);
  return { cleaned, alpha: core.length ? median(core) : 0 };
}
