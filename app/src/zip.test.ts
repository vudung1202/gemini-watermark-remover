import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, zipStore } from './zip.ts';

test('crc32 đúng giá trị chuẩn', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('zip đọc lại được bằng zipfile của Python, giữ tên tiếng Việt', () => {
  const files = [
    { name: 'cảnh-1-sach.mp4', data: new Uint8Array([1, 2, 3, 4]) },
    { name: 'b.mp4', data: new TextEncoder().encode('xin chào') },
  ];
  return zipStore(files).arrayBuffer().then((buf) => {
    const path = join(mkdtempSync(join(tmpdir(), 'zip-')), 'out.zip');
    writeFileSync(path, new Uint8Array(buf));
    const script = 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print("|".join(f"{i.filename}:{z.read(i).hex()}" for i in z.infolist()))';
    const out = execFileSync('python3', ['-c', script, path], { encoding: 'utf8' }).trim();
    assert.equal(out, 'cảnh-1-sach.mp4:01020304|b.mp4:' + Buffer.from('xin chào').toString('hex'));
  });
});
