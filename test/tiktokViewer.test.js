import test from 'node:test';
import assert from 'node:assert/strict';
import { TiktokViewerService } from '../src/services/tiktokViewerService.js';

test('TikTok Viewer - parseQuery mengenali handle, profil, dan post', () => {
  assert.deepEqual(TiktokViewerService.parseQuery('@TikTok'), { kind: 'profile', value: 'tiktok' });
  assert.deepEqual(TiktokViewerService.parseQuery('tiktok'), { kind: 'profile', value: 'tiktok' });

  const profileUrl = TiktokViewerService.parseQuery('https://www.tiktok.com/@some.user');
  assert.equal(profileUrl.kind, 'profile');
  assert.equal(profileUrl.value, 'some.user');

  const postUrl = TiktokViewerService.parseQuery('https://www.tiktok.com/@user/video/7714103616696667423');
  assert.equal(postUrl.kind, 'post');
  assert.equal(postUrl.value, '7714103616696667423');

  assert.equal(TiktokViewerService.parseQuery('7714103616696667423').kind, 'post');
  assert.equal(TiktokViewerService.parseQuery('   ').kind, 'empty');
});

test('TikTok Viewer - normalizeProfile memetakan statistik', () => {
  const out = TiktokViewerService.normalizeProfile(
    { id: '1', uniqueId: 'user', nickname: 'User', verified: true, createTime: 123 },
    { followerCount: '10', followingCount: 2, heartCount: 300, videoCount: 4 }
  );

  assert.equal(out.unique_id, 'user');
  assert.equal(out.verified, true);
  assert.deepEqual(out.stats, { followers: 10, following: 2, hearts: 300, videos: 4, likes_given: 0 });
});

test('TikTok Viewer - normalizeVideo menyaring field besar', () => {
  const out = TiktokViewerService.normalizeVideo({
    video_id: '123',
    title: 'Halo',
    play: 'https://cdn/video.mp4',
    wmplay: 'https://cdn/wm.mp4',
    duration: '39',
    play_count: '485329',
    digg_count: 7141,
    _play_token: 'abc',
    content_desc: ['a', 'b'],
    author: { unique_id: 'user', nickname: 'User' }
  });

  assert.equal(out.id, '123');
  assert.equal(out.title, 'Halo');
  assert.equal(out.duration, 39);
  assert.equal(out.video_url, 'https://cdn/video.mp4');
  assert.equal(out.stats.plays, 485329);
  assert.equal(out.stats.likes, 7141);
  assert.equal(out.download_token, 'abc');
  assert.equal(out.author.unique_id, 'user');
});

test('TikTok Viewer - clampCount membatasi jumlah', () => {
  assert.equal(TiktokViewerService.clampCount(undefined), 12);
  assert.equal(TiktokViewerService.clampCount('5'), 5);
  assert.equal(TiktokViewerService.clampCount('999'), 30);
  assert.equal(TiktokViewerService.clampCount('0'), 1);
});
