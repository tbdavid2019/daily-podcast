import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  formatVideoDuration,
  getEpisodeVideosManifestKey,
  getEpisodeVideosByDate,
  isAllowedVideoObjectKey,
  parseEpisodeVideoManifest,
  resolveVideoAssetUrl,
} from '../lib/videos'

describe('episode video manifest helpers', () => {
  it('builds valid R2 manifest keys and rejects malformed dates or variants', () => {
    assert.equal(
      getEpisodeVideosManifestKey('2026-12-28', 'hacker-news'),
      'videos/2026/12/28/hacker-news/manifest.json',
    )
    assert.equal(
      getEpisodeVideosManifestKey('2026-12-28', 'main'),
      'videos/2026/12/28/hacker-news/manifest.json',
    )
    assert.equal(
      getEpisodeVideosManifestKey('2026-12-28', 'en'),
      'videos/2026/12/28/en/manifest.json',
    )
    assert.equal(getEpisodeVideosManifestKey('../2026-12-28', 'hacker-news'), null)
    assert.equal(getEpisodeVideosManifestKey('2026-12-28', 'bad/variant'), null)
  })

  it('validates video object keys and prevents traversal', () => {
    assert.equal(isAllowedVideoObjectKey('videos/2026/12/28/hacker-news/story01.mp4'), true)
    assert.equal(isAllowedVideoObjectKey('videos/2026/12/28/hacker-news/story01-cover.jpg'), true)
    assert.equal(isAllowedVideoObjectKey('videos/2026/12/28/hacker-news/manifest.json'), true)
    assert.equal(isAllowedVideoObjectKey('videos/2026/12/28/hacker-news/../secret.mp4'), false)
    assert.equal(isAllowedVideoObjectKey('2026/12/28/production/hacker-news-2026-12-28.mp3'), false)
    assert.equal(resolveVideoAssetUrl('https://r2.david888.com/', 'videos/2026/12/28/hacker-news/story01.mp4'), 'https://r2.david888.com/videos/2026/12/28/hacker-news/story01.mp4')
    assert.equal(resolveVideoAssetUrl('', 'videos/2026/12/28/hacker-news/story01.mp4'), '/static/videos/2026/12/28/hacker-news/story01.mp4')
  })

  it('parses and sorts valid top-3 manifests while filtering unsafe entries', () => {
    const manifest = parseEpisodeVideoManifest({
      version: 1,
      date: '2026-12-28',
      variant: 'main',
      shorts: [
        {
          num: 7,
          rank: 2,
          title: 'Second Highlight',
          subtitle: 'Sub 2',
          kw: 'KW2',
          kw2: 'SubKW2',
          videoKey: 'videos/2026/12/28/hacker-news/story07.mp4',
          coverKey: 'videos/2026/12/28/hacker-news/story07-cover.jpg',
          durationSec: 65.4,
        },
        {
          num: 4,
          rank: 1,
          title: 'First Highlight',
          subtitle: 'Sub 1',
          kw: 'KW1',
          kw2: 'SubKW1',
          socialHook: 'Hook copy',
          videoKey: 'videos/2026/12/28/hacker-news/story04.mp4',
          coverKey: 'videos/2026/12/28/hacker-news/story04-cover.jpg',
          durationSec: 52.1,
        },
        {
          num: 9,
          rank: 3,
          title: 'Unsafe Entry',
          videoKey: 'videos/2026/12/28/hacker-news/../../evil.mp4',
        },
      ],
    })

    assert.ok(manifest)
    assert.equal(manifest.variant, 'hacker-news')
    assert.equal(manifest.shorts.length, 2)
    assert.equal(manifest.shorts[0].rank, 1)
    assert.equal(manifest.shorts[0].title, 'First Highlight')
    assert.equal(manifest.shorts[1].rank, 2)
    assert.equal(formatVideoDuration(65.4), '1:05')
  })

  it('loads manifest gracefully from R2 and returns null on missing or failing bucket', async () => {
    const found = await getEpisodeVideosByDate({
      HACKER_NEWS_R2: {
        get: async (key: string) => {
          assert.equal(key, 'videos/2026/12/28/hacker-news/manifest.json')
          return {
            json: async () => ({
              version: 1,
              date: '2026-12-28',
              variant: 'hacker-news',
              shorts: [
                {
                  num: 1,
                  rank: 1,
                  title: 'Clip 1',
                  subtitle: 'Desc',
                  kw: 'A',
                  kw2: 'B',
                  videoKey: 'videos/2026/12/28/hacker-news/story01.mp4',
                },
              ],
            }),
          } as unknown as R2ObjectBody
        },
      } as unknown as R2Bucket,
    }, '2026-12-28', 'hacker-news')

    assert.equal(found?.shorts.length, 1)

    const failed = await getEpisodeVideosByDate({
      HACKER_NEWS_R2: {
        get: async () => {
          throw new Error('R2 temporary failure')
        },
      } as unknown as R2Bucket,
    }, '2026-12-28', 'hacker-news')

    assert.equal(failed, null)
  })
})
