// @ts-check
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripVideoMetadataBytes } from '../js/admin/video-metadata.ts';

test('stripVideoMetadataBytes removes GPS/device tags without re-encoding MP4, MOV, WebM', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanpics-meta-'));
  try {
    const mp4In = path.join(tmp, 'in.mp4');
    const mp4Out = path.join(tmp, 'out.mp4');
    const movIn = path.join(tmp, 'in.mov');
    const movOut = path.join(tmp, 'out.mov');
    const webmIn = path.join(tmp, 'in.webm');
    const webmOut = path.join(tmp, 'out.webm');

    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-metadata', 'location=+14.5995+120.9842/',
      '-metadata', 'location-eng=+14.5995+120.9842/',
      '-metadata', 'comment=SecretGPS123',
      '-metadata', 'creation_time=2025-07-04T12:34:56Z',
      '-movflags', '+faststart',
      mp4In
    ]);

    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-i', mp4In, '-c', 'copy',
      '-metadata', 'com.apple.quicktime.location.ISO6709=+14.5995+120.9842+015.0/',
      '-metadata', 'com.apple.quicktime.make=Apple',
      '-metadata', 'com.apple.quicktime.model=iPhone 15 Pro',
      '-metadata', 'creation_time=2025-07-04T12:34:56Z',
      '-movflags', 'use_metadata_tags',
      movIn
    ]);

    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1',
      '-c:v', 'libvpx-vp9',
      '-metadata', 'title=SecretTitle',
      '-metadata', 'location=+14.5995+120.9842/',
      '-metadata', 'comment=SecretGPS123',
      '-metadata', 'creation_time=2025-07-04T12:34:56Z',
      webmIn
    ]);

    for (const [inp, out] of [[mp4In, mp4Out], [movIn, movOut], [webmIn, webmOut]]) {
      const rawIn = fs.readFileSync(inp);
      const cleaned = stripVideoMetadataBytes(rawIn.buffer.slice(rawIn.byteOffset, rawIn.byteOffset + rawIn.byteLength));
      const rawOut = Buffer.from(cleaned);
      fs.writeFileSync(out, rawOut);

      expect(rawOut.length).toBe(rawIn.length);
      for (const marker of ['14.5995', '120.9842', 'iPhone', 'SecretGPS123', 'SecretTitle', '2025-07-04']) {
        expect(rawOut.includes(Buffer.from(marker))).toBe(false);
      }

      const tags = JSON.parse(
        execFileSync('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', out]).toString()
      ).format.tags || {};
      expect(tags.location).toBeUndefined();
      expect(tags['location-eng']).toBeUndefined();
      expect(tags.comment).toBeUndefined();
      expect(tags.COMMENT).toBeUndefined();
      expect(tags.creation_time).toBeUndefined();
      expect(tags['com.apple.quicktime.location.ISO6709']).toBeUndefined();
      expect(tags['com.apple.quicktime.make']).toBeUndefined();
      expect(tags['com.apple.quicktime.model']).toBeUndefined();

      execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'null', '-']);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('stripVideoMetadataBytes rejects invalid input', () => {
  expect(() => stripVideoMetadataBytes(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).buffer)).toThrow();
});
