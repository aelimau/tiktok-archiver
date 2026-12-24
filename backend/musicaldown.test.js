import assert from 'node:assert/strict';
import test from 'node:test';
import { planMusicaldownDownload } from './musicaldown.js';

const photoCard = (href) =>
  `<a class="btn waves-effect waves-light orange" href="${href}">Download</a>`;
const videoButton = (href, event) =>
  `<a href="${href}" class="btn" data-event="${event}">Download</a>`;

test('a slideshow with video links still produces photos', () => {
  const html = [
    videoButton('https://cdn.example/video.mp4', 'hd_download_click'),
    photoCard('https://cdn.example/photo1.jpeg'),
    photoCard('https://cdn.example/photo2.jpeg'),
  ].join('');

  const plan = planMusicaldownDownload(html, { preferPhotos: true });
  assert.equal(plan.type, 'photo');
  assert.deepEqual(plan.links, [
    'https://cdn.example/photo1.jpeg',
    'https://cdn.example/photo2.jpeg',
  ]);
});

test('preferPhotos never falls back to the video branch', () => {
  const html = videoButton('https://cdn.example/video.mp4', 'hd_download_click');
  assert.throws(
    () => planMusicaldownDownload(html, { preferPhotos: true }),
    /no photo download links/,
  );
  assert.equal(planMusicaldownDownload(html).type, 'video');
});

test('a page with no download links fails the plan', () => {
  assert.throws(() => planMusicaldownDownload('<html></html>'), /neither video nor photo/);
});
