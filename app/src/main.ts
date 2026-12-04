import './style.css';
import { probe, removeWatermark, supported, type CleanResult, type VideoInfo } from './video.ts';
import { zipStore } from './zip.ts';

const icon = (d: string, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = {
  sparkle: icon('M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z'),
  spinner: icon('M12 3a9 9 0 1 0 9 9', 'spin'),
  restart: icon('M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4'),
  download: icon('M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14'),
  folder: icon('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'),
  share: icon('M12 15V4m-4 4l4-4 4 4M7 11H5v9h14v-9h-2'),
  video: icon('M3 7h12v10H3zm12 3l6-3v10l-6-3'),
  close: icon('M7 7l10 10M17 7L7 17'),
  check: icon('M5 12.5l4.5 4.5L19 7.5'),
  error: icon('M12 7v6m0 3.5v.5M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z'),
};

interface Item {
  file: File;
  url: string;
  info: Promise<VideoInfo | null>;
  /** undefined: đang đọc; null: không đọc được. */
  meta?: VideoInfo | null;
}

interface Done {
  name: string;
  fileName: string;
  blob: Blob;
  url: string;
  info: VideoInfo | null;
  result: CleanResult;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const picker = $<HTMLInputElement>('picker');
const runBtn = $<HTMLButtonElement>('run');
const resetBtn = $<HTMLButtonElement>('reset');
const card = $<HTMLElement>('card-preview');

let items: Item[] = [];
let done: { list: Done[]; took: number; created: string; zipUrl: string } | null = null;
let busy = false;
/** Lần chạy gần nhất lỗi: giữ bảng lỗi cho tới khi người dùng đổi file. */
let failed = false;

const secondsVi = (v: number) => v.toFixed(1).replace('.', ',');
const clock = (v: number) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)}MB` : `${(bytes / 1024).toFixed(1)}KB`);
const dims = (m?: VideoInfo | null) => (m?.width ? `${m.width}×${m.height}` : '');
const totalSeconds = () => items.reduce((s, it) => s + (it.meta?.duration ?? 0), 0);

function addFiles(files: FileList) {
  failed = false;
  for (const file of files) {
    const item: Item = { file, url: URL.createObjectURL(file), info: probe(file).catch(() => null) };
    item.info.then((meta) => {
      item.meta = meta;
      render();
    });
    items.push(item);
  }
  render();
}

function clearResult() {
  done?.list.forEach((d) => URL.revokeObjectURL(d.url));
  if (done?.zipUrl) URL.revokeObjectURL(done.zipUrl);
  done = null;
}

/** Xoá file đã chọn và kết quả cũ. */
function reset() {
  items.forEach((it) => URL.revokeObjectURL(it.url));
  items = [];
  failed = false;
  clearResult();
  render();
}

function render() {
  const n = items.length;
  $('sub').textContent = `${n ? `${n} video (${secondsVi(totalSeconds())} giây)` : 'Chưa có video'} · giữ nguyên nội dung và âm thanh gốc`;
  resetBtn.hidden = !n && !done;
  resetBtn.disabled = busy;
  resetBtn.innerHTML = `${ICON.restart}Làm mới`;
  runBtn.disabled = !n || busy || !supported();
  runBtn.innerHTML = busy ? `${ICON.spinner}Đang xoá…` : `${ICON.sparkle}Xoá watermark`;
  runBtn.title = n ? 'Khoảng vài giây cho mỗi video 10 giây' : 'Cần ít nhất 1 video';
  picker.disabled = busy;
  $('pick-label').textContent = n ? 'Thêm file' : 'Chọn file';
  $('files').innerHTML = items
    .map((it, i) => `<li>${ICON.video}<span><b>${esc(it.file.name)}</b><small class="num">${size(it.file.size)}</small></span>`
      + `<button type="button" data-remove="${i}" aria-label="Bỏ ${esc(it.file.name)}" ${busy ? 'disabled' : ''}>${ICON.close}</button></li>`)
    .join('');
  document.querySelector('.grid')!.classList.toggle('has-result', !!done);
  if (!busy && !failed) renderPreview();
}

function storyboard(): string {
  let t = 0;
  const rows = items.map((it) => {
    const m = it.meta;
    const note = m === undefined ? 'đang đọc…' : m === null ? 'không đọc được video' : `từ ${clock(t)} · gốc ${secondsVi(m.duration)}s ${dims(m)}`;
    t += m?.duration ?? 0;
    const img = m?.thumb ? `<img src="${m.thumb}" alt="">` : '<i></i>';
    return `<li>${img}<div class="name"><span>${esc(stem(it.file.name))}</span><small class="num">${note}</small></div></li>`;
  });
  return `<div class="track" aria-hidden="true">${items.map(() => '<span></span>').join('')}</div>`
    + `<div class="ticks num"><span>0:00</span><span>${clock(totalSeconds())}</span></div><ol class="list">${rows.join('')}</ol>`;
}

function renderPreview() {
  if (done) {
    if (card.dataset.view !== 'done') renderResult(done);
    return;
  }
  if (!items.length) {
    card.dataset.view = 'empty';
    card.innerHTML = '<div class="head"><h3>Xem trước</h3><span>giữ nguyên gốc</span></div>'
      + '<div class="preview"><div class="frame empty">Video cần xoá watermark sẽ hiện ở đây.</div>'
      + '<p class="empty-note">Chưa có video nào. Hệ thống tự tìm và xoá ngôi sao Gemini/Veo hoặc chữ Dola AI ở góc dưới phải, '
      + 'giữ nguyên hình ảnh, thời lượng và âm thanh gốc.</p></div>';
    return;
  }
  // Giữ nguyên thẻ <video> khi chỉ cập nhật danh sách để không ngắt video đang xem.
  if (card.dataset.view !== items[0].url) {
    card.dataset.view = items[0].url;
    card.innerHTML = '<div class="head"><h3>Xem trước</h3><span>giữ nguyên gốc</span></div>'
      + `<div class="preview"><video src="${items[0].url}" controls playsinline muted preload="metadata"></video><div class="story"></div></div>`;
  }
  card.querySelector('.story')!.innerHTML = storyboard();
}

const logoLabel = (r: CleanResult) => r.alpha === null ? 'Dola AI' : `ngôi sao · độ mờ ${Math.round(r.alpha * 100)}%`;

function renderResult(d: NonNullable<typeof done>) {
  card.dataset.view = 'done';
  const files = d.list.map((x) => new File([x.blob], x.fileName, { type: x.blob.type || 'video/mp4' }));
  const canShare = files.length > 0 && !!navigator.canShare?.({ files: [files[0]] });
  const rows = d.list.map((x, i) => {
    const r = x.result;
    const state = r.det ? `Đã xoá ${logoLabel(r)}${r.audioLost ? ' · mất âm thanh' : ''}` : 'Không thấy watermark';
    const ext = x.fileName.slice(x.fileName.lastIndexOf('.'));
    return `<div class="result"><video src="${x.url}" controls playsinline preload="metadata"></video><div>`
      + `<p class="meta num"><b>${esc(x.name)}</b><br>${secondsVi(x.info?.duration ?? 0)} giây · ${dims(x.info)} · ${state}</p>`
      + `<div class="row"><a class="pill" href="${x.url}" download="${esc(x.fileName)}">${ICON.download}Tải video ${ext}</a>`
      + (canShare ? `<button type="button" class="pill" data-share="${i}">${ICON.share}Lưu / chia sẻ</button>` : '')
      + '</div></div></div>';
  });
  const first = d.list[0];
  card.innerHTML = `<div class="head"><h3>Video đã xoá watermark</h3><span class="num">lúc ${d.created} · ${secondsVi(d.took)} giây</span></div>`
    + (d.list.length > 1
      ? `<a class="pill" href="${d.zipUrl}" download="video-sach-${d.created.replace(':', '')}.zip">${ICON.folder}Tải tất cả (${d.list.length} video .zip)</a>`
      : '')
    + rows.join('')
    + '<div class="facts num">'
    + `<div><small>Thời lượng gốc</small><b>${secondsVi(d.list.reduce((s, x) => s + (x.info?.duration ?? 0), 0))}</b> <i>giây</i></div>`
    + `<div><small>Kích thước</small><b>${dims(first.info) || '—'}</b></div>`
    + `<div><small>Xử lý</small><b>${secondsVi(d.took)}</b> <i>giây</i></div></div>`;
  card.querySelectorAll<HTMLButtonElement>('[data-share]').forEach((btn) => {
    // Trên iPhone bảng chia sẻ có "Lưu video" để đưa thẳng vào Ảnh.
    btn.onclick = () => navigator.share({ files: [files[Number(btn.dataset.share)]] }).catch(() => {});
  });
}

async function run() {
  if (busy || !items.length) return;
  busy = true;
  failed = false;
  clearResult();
  render();
  card.dataset.view = 'busy';
  card.innerHTML = `<div class="status"><div class="status-head" id="st-head">${ICON.spinner}<b>Đang xoá watermark</b></div>`
    + '<ul id="st-lines"></ul><progress id="st-bar" max="1" value="0"></progress><p class="hint num" id="st-step"></p></div>';
  const lines = $('st-lines');
  const bar = $<HTMLProgressElement>('st-bar');
  const step = $('st-step');
  const t0 = performance.now();
  const list: Done[] = [];
  const seen = new Map<string, number>();
  for (const [i, item] of items.entries()) {
    const name = item.file.name;
    const li = lines.appendChild(document.createElement('li'));
    li.textContent = `Đang xử lý ${name}…`;
    let result: CleanResult;
    try {
      result = await removeWatermark(item.file, (label, v) => {
        bar.value = (i + v) / items.length;
        step.textContent = `${label} · ${Math.round(v * 100)}%`;
      });
    } catch (e) {
      $('st-head').innerHTML = `${ICON.error}<b>Xoá watermark thất bại ở ${esc(name)}</b>`;
      card.querySelector('.status')!.classList.add('failed');
      step.textContent = `Kiểm tra lại video MP4/MOV hoặc bỏ file này rồi thử lại. Chi tiết: ${e instanceof Error ? e.message : String(e)}`;
      busy = false;
      failed = true;
      render();
      return;
    }
    li.textContent = result.det
      ? `Đã xoá ${logoLabel(result)} ở ${name}${result.audioLost ? ', không giữ được âm thanh' : ''}`
      : `${name}: không thấy watermark được hỗ trợ ở góc dưới phải, giữ nguyên video gốc.`;
    // Tên file tải về giống bản Python: <tên>-sach.mp4, trùng tên thì thêm số thứ tự.
    const count = (seen.get(stem(name)) ?? 0) + 1;
    seen.set(stem(name), count);
    const ext = result.det ? '.mp4' : (/\.[^.]+$/.exec(name)?.[0] ?? '.mp4');
    const fileName = `${stem(name)}${count > 1 ? `-${count}` : ''}-sach${ext}`;
    list.push({ name, fileName, blob: result.blob, url: URL.createObjectURL(result.blob), info: await item.info, result });
  }
  const zip = list.length > 1
    ? zipStore(await Promise.all(list.map(async (x) => ({ name: x.fileName, data: new Uint8Array(await x.blob.arrayBuffer()) }))))
    : null;
  const now = new Date();
  done = {
    list,
    took: (performance.now() - t0) / 1000,
    created: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    zipUrl: zip ? URL.createObjectURL(zip) : '',
  };
  busy = false;
  render();
}

picker.onchange = () => {
  if (picker.files?.length) addFiles(picker.files);
  picker.value = '';
};
$('files').onclick = (e) => {
  const btn = (e.target as Element).closest<HTMLButtonElement>('[data-remove]');
  if (!btn || busy) return;
  const [removed] = items.splice(Number(btn.dataset.remove), 1);
  URL.revokeObjectURL(removed.url);
  failed = false;
  render();
};
resetBtn.onclick = reset;
runBtn.onclick = run;
$('unsupported').hidden = supported();
render();

if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
