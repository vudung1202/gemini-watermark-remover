// Chỉ lưu hình nét chữ nhị phân, không chứa hình nền hay khung video nguồn.
const LETTERS = [
  '.##########........................####...........................########.......#####',
  '.############......................####...........................#########......#####',
  '.#############.....................####...........................#########......#####',
  '.##############....................####...........................####.####......#####',
  '#####....######........#####.......####......#####...............####..####......#####',
  '#####.....#####......#########.....####....#########.............####..####......#####',
  '#####......#####...############....####...###########............####..#####.....#####',
  '#####......#####...############....####...####...####...........#####..#####.....####.',
  '#####......#####..#####....#####...####..........####...........####....####.....####.',
  '#####......#####..####.....#####..#####........######...........############.....####.',
  '#####......####...####.....#####..#####....##########..........##############....####.',
  '#####.....#####...####.....#####..#####...###########..........##############....####.',
  '####.....######...####.....#####..#####..#####...####..........##############....####.',
  '#####...######....#####...#####...####...####....####.........#####......####....####.',
  '##############....#############...####...#####..#####.........####.......####....####.',
  '############.......###########....####...############.........####.......#####...####.',
  '###########.........#########.....####....############.......#####.......#####..#####.',
  '.......................###..................###.......................................',
];

export const DOLA_WIDTH = LETTERS[0].length;
export const dolaPad = (h: number) => Math.ceil(h / 2) + 2;

export function dolaTemplate(w: number) {
  const h = Math.max(1, Math.round(w * LETTERS.length / DOLA_WIDTH));
  const data = Float32Array.from({ length: w * h }, (_, p) => {
    const y = Math.floor((Math.floor(p / w) + 0.5) * LETTERS.length / h);
    const x = Math.floor((p % w + 0.5) * DOLA_WIDTH / w);
    return LETTERS[y][x] === '#' ? 1 : 0;
  });
  return { w, h, data };
}

/** Nội suy giữa hai hàng nền ngoài bóng chữ, giữ các cạnh dọc và làm mềm biên vùng ghép. */
export function cleanDolaPatch(frames: Uint8Array, pw: number, ph: number, ox: number, oy: number, w: number, h: number) {
  const cleaned = frames.slice();
  const pad = dolaPad(h);
  const top = Math.max(0, oy - pad + 1);
  const bottom = Math.min(ph - 1, oy + h + pad - 1);
  const feather = Math.max(2, pad / 2);
  const stride = pw * ph * 3;
  for (let base = 0; base < frames.length; base += stride) {
    for (let y = top + 1; y < bottom; y++) {
      const t = (y - top) / (bottom - top);
      for (let x = 0; x < pw; x++) {
        const weight = Math.max(0, Math.min(1, Math.min(y - top, bottom - y, x - ox + pad, ox + w + pad - 1 - x) / feather));
        for (let c = 0; c < 3; c++) {
          const k = base + x * 3 + c;
          const bg = frames[k + top * pw * 3] * (1 - t) + frames[k + bottom * pw * 3] * t;
          const i = k + y * pw * 3;
          cleaned[i] = Math.round(frames[i] + weight * (bg - frames[i]));
        }
      }
    }
  }
  return cleaned;
}
