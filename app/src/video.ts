/** Đọc/ghi video ngay trong trình duyệt bằng WebCodecs (qua mediabunny); thuật toán nằm ở watermark.ts. */
import { BlobSource, BufferTarget, Conversion, Input, MP4, Mp4OutputFormat, Output, QTFF, Quality, VideoSampleSink, type VideoSample } from 'mediabunny';
import { cleanDolaPatch } from './dola.ts';
import { cleanPatch, detectWatermark, grayFromRGBA, patchRect, sampleTimes, searchArea, type Detection } from './watermark.ts';

export interface VideoInfo {
  duration: number;
  width: number;
  height: number;
  /** Ảnh khung đầu (data URL), rỗng nếu không đọc được. */
  thumb: string;
}

export interface CleanResult {
  blob: Blob;
  det: Detection | null;
  alpha: number | null;
  /** Âm thanh gốc không chép được sang file mới. */
  audioLost: boolean;
}

export const supported = () => typeof VideoDecoder !== 'undefined' && typeof VideoEncoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined';

function open(file: Blob) {
  return new Input({ formats: [MP4, QTFF], source: new BlobSource(file) });
}

async function videoTrack(input: Input) {
  const track = await input.getPrimaryVideoTrack().catch(() => {
    throw new Error('không đọc được file, có thể không phải video MP4/MOV hoặc file bị hỏng');
  });
  if (!track) throw new Error('file không có hình video');
  if (!(await track.canDecode())) throw new Error('trình duyệt này không giải mã được video, thử xuất lại thành MP4 H.264');
  return track;
}

function context(w: number, h: number) {
  return new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
}

/**
 * Đọc vùng r của khung hình dạng RGBA. Vẽ cả khung lệch (-x, -y) lên canvas cỡ vùng thay vì vẽ có vùng cắt:
 * Safari (iOS) bỏ qua vùng cắt của drawImage(VideoFrame) nên sẽ vẽ cả khung thu nhỏ vào ô.
 */
function readRegion(sample: VideoSample, ctx: OffscreenCanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number }) {
  sample.draw(ctx, -r.x, -r.y);
  return ctx.getImageData(0, 0, r.w, r.h).data;
}

/** Thời lượng, kích thước và ảnh khung đầu cho danh sách xem trước. */
export async function probe(file: File): Promise<VideoInfo> {
  const input = open(file);
  try {
    const track = await videoTrack(input);
    const info = { duration: await track.computeDuration(), width: track.displayWidth, height: track.displayHeight, thumb: '' };
    const sample = await new VideoSampleSink(track).getSample(Math.min(0.2, info.duration / 2));
    if (sample) {
      // Ảnh nhỏ 9:16 cắt giữa, giống thumbnail bên bản Python.
      const ctx = context(72, 128);
      const scale = Math.max(72 / info.width, 128 / info.height);
      sample.draw(ctx, (72 - info.width * scale) / 2, (128 - info.height * scale) / 2, info.width * scale, info.height * scale);
      sample.close();
      const blob = await ctx.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      info.thumb = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
      });
    }
    return info;
  } finally {
    input.dispose();
  }
}

/**
 * Tìm và xoá watermark được hỗ trợ ở góc dưới phải. Không thấy watermark thì trả lại đúng file gốc.
 * onProgress(nhãn, 0..1) báo tiến độ cho giao diện.
 */
export async function removeWatermark(file: File, onProgress: (label: string, value: number) => void): Promise<CleanResult> {
  const input = open(file);
  try {
    const track = await videoTrack(input);
    const width = track.displayWidth;
    const height = track.displayHeight;
    const duration = await track.computeDuration();
    const sink = new VideoSampleSink(track);

    // 1. Lấy ~10 khung góc dưới phải để tìm logo.
    onProgress('Đang tìm watermark', 0);
    const q = searchArea(width, height);
    const qctx = context(q.w, q.h);
    const grays: Float32Array[] = [];
    if (duration > 0) {
      for await (const sample of sink.samplesAtTimestamps(sampleTimes(duration))) {
        if (!sample) continue;
        grays.push(grayFromRGBA(readRegion(sample, qctx, q)));
        sample.close();
      }
    }
    const det = detectWatermark(grays, width, height);
    if (!det) return { blob: file, det: null, alpha: null, audioLost: false };

    // 2. Đọc vùng nhỏ quanh logo của mọi khung.
    const r = patchRect(det, width, height);
    const pctx = context(r.w, r.h);
    const frames: Uint8Array[] = [];
    const times: number[] = [];
    for await (const sample of sink.samples()) {
      const rgba = readRegion(sample, pctx, r);
      times.push(sample.timestamp);
      onProgress('Đang đọc vùng logo', 0.05 + 0.3 * Math.min(1, sample.timestamp / duration));
      sample.close();
      const rgb = new Uint8Array(r.w * r.h * 3);
      for (let i = 0; i < r.w * r.h; i++) rgb.set(rgba.subarray(i * 4, i * 4 + 3), i * 3);
      frames.push(rgb);
    }

    // 3. Tính lớp sạch (chạy đồng bộ, vài trăm ms cho video 10 giây 720p).
    onProgress('Đang tính lớp nền sau logo', 0.35);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const all = new Uint8Array(frames.length * r.w * r.h * 3);
    frames.forEach((f, i) => all.set(f, i * f.length));
    const ox = det.x - r.x, oy = det.y - r.y;
    const { cleaned, alpha } = det.kind === 'dola'
      ? { cleaned: cleanDolaPatch(all, r.w, r.h, ox, oy, det.w, det.h), alpha: null }
      : cleanPatch(all, frames.length, r.w, r.h, ox, oy, det.w);

    // 4. Encode lại: vẽ khung gốc rồi đè vùng sạch, giữ nguyên âm thanh và bỏ metadata (C2PA).
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const patch = new ImageData(r.w, r.h);
    let ctx: OffscreenCanvasRenderingContext2D | null = null;
    let idx = 0;
    const conversion = await Conversion.init({
      input,
      output,
      tags: {},
      video: {
        codec: 'avc',
        quality: new Quality({ bitrate: 8e6 }),
        forceTranscode: true,
        allowTransformationMetadata: false,
        process: (sample) => {
          ctx ??= context(sample.displayWidth, sample.displayHeight);
          sample.draw(ctx, 0, 0);
          // Ghép theo mốc thời gian gần nhất, không phụ thuộc thứ tự gọi.
          while (idx + 1 < times.length && Math.abs(times[idx + 1] - sample.timestamp) <= Math.abs(times[idx] - sample.timestamp)) idx++;
          const src = cleaned.subarray(idx * r.w * r.h * 3);
          for (let i = 0; i < r.w * r.h; i++) {
            patch.data[i * 4] = src[i * 3];
            patch.data[i * 4 + 1] = src[i * 3 + 1];
            patch.data[i * 4 + 2] = src[i * 3 + 2];
            patch.data[i * 4 + 3] = 255;
          }
          ctx.putImageData(patch, r.x, r.y);
          return ctx.canvas;
        },
      },
    });
    if (!conversion.isValid) throw new Error('trình duyệt này không encode được video H.264');
    conversion.onProgress = (p) => onProgress('Đang xuất video', 0.4 + 0.6 * p);
    await conversion.execute();
    return {
      blob: new Blob([output.target.buffer!], { type: 'video/mp4' }),
      det,
      alpha,
      audioLost: conversion.discardedTracks.some((d) => d.track.isAudioTrack()),
    };
  } finally {
    input.dispose();
  }
}
