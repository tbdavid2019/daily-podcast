import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { beforeEach, describe, it } from 'node:test'
import {
  applyPlaybackStart,
  buildPlaybackShareUrl,
  formatPlaybackTimestamp,
  getArticlePath,
  getPlaybackStartFromHash,
  getTabFromPath,
  isEnglishPath,
  isEpisodePath,
  parsePlaybackStart,
  parseTabFromUrl,
  sanitizeExternalUrl,
} from '../lib/playback-share'

describe('timestamped playback sharing', () => {
  it('builds a canonical episode link at the current whole-second position', () => {
    assert.equal(
      buildPlaybackShareUrl('https://podcast.example', '2026-07-31', 'hacker-news', 379.8),
      'https://podcast.example/post/2026-07-31#t=379',
    )
  })

  it('builds canonical tab route paths for default and named variants', () => {
    assert.equal(getArticlePath('2026-10-17', 'hacker-news', 'podcast'), '/post/2026-10-17/podcast')
    assert.equal(getArticlePath('2026-10-17', 'hacker-news', 'references'), '/post/2026-10-17/references')
    assert.equal(getArticlePath('2026-10-17', 'hacker-news', 'summary'), '/post/2026-10-17')
    assert.equal(getArticlePath('2026-10-17', 'en', 'podcast'), '/post/2026-10-17/en/podcast')
    assert.equal(getArticlePath('2026-10-17', 'en', 'references'), '/post/2026-10-17/en/references')
    assert.equal(getArticlePath('2026-10-17', 'en', 'summary'), '/post/2026-10-17/en')
    assert.equal(isEnglishPath('/en'), true)
    assert.equal(isEnglishPath('/post/2026-10-17/en'), true)
    assert.equal(isEnglishPath('/post/2026-10-17/en/references'), true)
    assert.equal(isEnglishPath('/post/2026-10-17/podcast'), false)
    assert.equal(sanitizeExternalUrl('https://news.ycombinator.com/item?id=1'), 'https://news.ycombinator.com/item?id=1')
    assert.equal(sanitizeExternalUrl('javascript:alert(1)'), undefined)
  })

  it('matches episode paths regardless of active tab segment', () => {
    assert.equal(isEpisodePath('/post/2026-10-17', '2026-10-17', 'hacker-news'), true)
    assert.equal(isEpisodePath('/post/2026-10-17/podcast', '2026-10-17', 'hacker-news'), true)
    assert.equal(isEpisodePath('/post/2026-10-17/references', '2026-10-17', 'hacker-news'), true)
    assert.equal(isEpisodePath('/post/2026-10-17/summary', '2026-10-17', 'hacker-news'), true)
    assert.equal(isEpisodePath('/post/2026-10-17/en', '2026-10-17', 'en'), true)
    assert.equal(isEpisodePath('/post/2026-10-17/en/podcast', '2026-10-17', 'en'), true)
    assert.equal(isEpisodePath('/post/2026-10-17/en', '2026-10-17', 'hacker-news'), false)
    assert.equal(isEpisodePath('/post/2026-10-18', '2026-10-17', 'hacker-news'), false)
  })

  it('extracts tabs from path, search params, and hash formats', () => {
    assert.equal(getTabFromPath('/post/2026-10-17/podcast'), 'podcast')
    assert.equal(getTabFromPath('/post/2026-10-17/references'), 'references')
    assert.equal(getTabFromPath('/post/2026-10-17/summary'), 'summary')
    assert.equal(getTabFromPath('/post/2026-10-17'), null)

    assert.equal(parseTabFromUrl({ pathname: '/post/2026-10-17/podcast' }), 'podcast')
    assert.equal(parseTabFromUrl({ search: '?tab=references' }), 'references')
    assert.equal(parseTabFromUrl({ hash: '#podcast' }), 'podcast')
    assert.equal(parseTabFromUrl({ hash: '#tab=summary' }), 'summary')
    assert.equal(parseTabFromUrl({ hash: '#podcast&t=120' }), 'podcast')
    assert.equal(parseTabFromUrl({ hash: '#t=120' }), null)
  })

  it('builds tab-aware share URLs preserving playback timestamp', () => {
    assert.equal(
      buildPlaybackShareUrl('https://podcast.example', '2026-10-17', 'hacker-news', 120, 'podcast'),
      'https://podcast.example/post/2026-10-17/podcast#t=120',
    )
    assert.equal(
      buildPlaybackShareUrl('https://podcast.example', '2026-10-17', 'en', 45, 'references'),
      'https://podcast.example/post/2026-10-17/en/references#t=45',
    )
  })

  it('keeps a non-default variant in the shared episode path', () => {
    assert.equal(getArticlePath('2026-07-31', 'product-hunt'), '/post/2026-07-31/product-hunt')
  })

  it('accepts only non-negative whole-second start values', () => {
    assert.equal(parsePlaybackStart('379'), 379)
    assert.equal(parsePlaybackStart('0'), 0)
    assert.equal(parsePlaybackStart('-1'), null)
    assert.equal(parsePlaybackStart('6:19'), null)
    assert.equal(parsePlaybackStart('1.5'), null)
  })

  it('reads a playback start from a URL hash without creating a server cache key', () => {
    assert.equal(getPlaybackStartFromHash('#t=379'), 379)
    assert.equal(getPlaybackStartFromHash('#section=summary'), null)
  })

  it('applies a shared start after audio metadata becomes available', () => {
    const audio = { currentTime: 0, duration: 300 }

    applyPlaybackStart(audio, 379)

    assert.equal(audio.currentTime, 300)
  })

  it('formats the shared position for people', () => {
    assert.equal(formatPlaybackTimestamp(379.8), '6:19')
    assert.equal(formatPlaybackTimestamp(3_845), '1:04:05')
  })

  it('copies timestamp URL directly to clipboard in article card', async () => {
    const source = await readFile(new URL('../components/article-card.tsx', import.meta.url), 'utf8')
    const helperSource = await readFile(new URL('../lib/playback-share.ts', import.meta.url), 'utf8')

    assert.match(source, /copyTextToClipboard\(url\)/)
    assert.match(helperSource, /navigator\.clipboard\?\.writeText/)
    assert.match(source, /hasCopied/)
  })

  it('positions tabs list in the center of the control row and keeps play button icon-only on mobile', async () => {
    const source = await readFile(new URL('../components/article-card.tsx', import.meta.url), 'utf8')

    // TabsList sits in center of the single row
    assert.match(source, /flex-1\s+flex\s+justify-center/)
    // Play button hides text on mobile to avoid pushing tabs to second line
    assert.match(source, /<span className="hidden sm:inline">[\s\S]*?\{isCurrentEpisode[\s\S]*?<\/span>/)
  })

  it('does not enforce crossOrigin on media element for mobile compatibility', async () => {
    const source = await readFile(new URL('../components/article-card.tsx', import.meta.url), 'utf8')

    assert.doesNotMatch(source, /crossOrigin=/)
  })
})

describe('mapScriptToArticle speaker mapping', () => {
  it('maps Chinese speaker labels to Cordelia and David for English variant', async () => {
    const { mapScriptToArticle } = await import('../lib/utils')
    const article = mapScriptToArticle({
      displayDate: '2026-09-30',
      title: 'English Episode',
      dialogue: [
        { speaker: '女', text: 'Welcome to the show.' },
        { speaker: '男', text: 'Thanks Cordelia.' },
      ],
    }, 'production', 'en')

    assert.equal(article.podcastContent, 'Cordelia: Welcome to the show.\n\nDavid: Thanks Cordelia.')
    assert.deepEqual(article.dialogue, [
      { speaker: 'Cordelia', text: 'Welcome to the show.' },
      { speaker: 'David', text: 'Thanks Cordelia.' },
    ])
  })

  it('preserves or normalizes Chinese speaker labels for default variant', async () => {
    const { mapScriptToArticle } = await import('../lib/utils')
    const article = mapScriptToArticle({
      displayDate: '2026-09-30',
      title: '中文節目',
      dialogue: [
        { speaker: 'Cordelia', text: '歡迎收聽。' },
        { speaker: 'David', text: '大家早安。' },
      ],
    }, 'production', 'hacker-news')

    assert.equal(article.podcastContent, '女: 歡迎收聽。\n\n男: 大家早安。')
    assert.deepEqual(article.dialogue, [
      { speaker: '女', text: '歡迎收聽。' },
      { speaker: '男', text: '大家早安。' },
    ])
  })
})

describe('playback rate presets and global player', () => {
  it('includes 0.5x, 0.75x, and 0.9x listening practice speeds alongside standard rates', async () => {
    const { PLAYBACK_RATES } = await import('../components/audio-player-context')
    assert.deepEqual(Array.from(PLAYBACK_RATES), [0.5, 0.75, 0.9, 1.0, 1.25, 1.5, 2.0])
  })

  it('provides dedicated slower speeds for English listening practice', async () => {
    const { PLAYBACK_RATES } = await import('../components/audio-player-context')
    const slowerPracticeRates = PLAYBACK_RATES.filter(r => r < 1.0)
    assert.deepEqual(slowerPracticeRates, [0.5, 0.75, 0.9])
  })

  it('keeps global player free of crossOrigin restrictions for audio elements', async () => {
    const source = await readFile(new URL('../components/audio-player-context.tsx', import.meta.url), 'utf8')
    assert.doesNotMatch(source, /crossOrigin=/)
  })

  it('reopens player from article card when toggling play for an existing episode', async () => {
    const source = await readFile(new URL('../components/article-card.tsx', import.meta.url), 'utf8')
    assert.match(source, /openPlayer\(\)/)
  })

  it('seeks to shared timestamp when active episode toggles play or hash changes', async () => {
    const source = await readFile(new URL('../components/article-card.tsx', import.meta.url), 'utf8')
    assert.match(source, /hashchange/)
    assert.match(source, /seek\(start\)/)
  })

  it('renders official podcast cover artwork in global player without generic HN placeholder', async () => {
    const source = await readFile(new URL('../components/global-bottom-player.tsx', import.meta.url), 'utf8')
    assert.match(source, /podcastCoverImageEn/)
    assert.match(source, /src=\{isEn \? podcastCoverImageEn : podcastCoverImage\}/)
    const config = await readFile(new URL('../config.ts', import.meta.url), 'utf8')
    assert.match(config, /podcastCoverImage = '\/podcast-cover-20261223\.png'/)
    assert.match(config, /podcastCoverImageEn = '\/podcast-cover-en-20261223\.png'/)
    assert.doesNotMatch(source, /\{\s*isEn \? 'EN' : 'HN'\s*\}/)
  })

  it('provides dedicated 10s rewind and forward icons without stroke obstruction', async () => {
    const source = await readFile(new URL('../components/global-bottom-player.tsx', import.meta.url), 'utf8')
    assert.match(source, /Rewind10Icon/)
    assert.match(source, /Forward10Icon/)
  })

  it('copies timestamped share URL directly to clipboard with visual feedback', async () => {
    const source = await readFile(new URL('../components/global-bottom-player.tsx', import.meta.url), 'utf8')
    const helperSource = await readFile(new URL('../lib/playback-share.ts', import.meta.url), 'utf8')
    assert.match(source, /copyTextToClipboard\(url\)/)
    assert.match(helperSource, /navigator\.clipboard\?\.writeText/)
    assert.match(source, /hasCopied/)
  })

  it('configures distinct English podcast cover art for Apple Podcasts and RSS subscribers', async () => {
    const rssEnSource = await readFile(new URL('../app/rss-en.xml/route.ts', import.meta.url), 'utf8')
    assert.match(rssEnSource, /podcastCoverImageEn/)

    const { stat } = await import('node:fs/promises')
    const zhStat = await stat(new URL('../public/podcast-cover-20261223.png', import.meta.url))
    assert.ok(zhStat.size > 10000, 'podcast-cover-20261223.png should exist with substantial size')
    const fileStat = await stat(new URL('../public/podcast-cover-en-20261223.png', import.meta.url))
    assert.ok(fileStat.size > 10000, 'podcast-cover-en-20261223.png should exist with substantial size')
  })

  it('hides episode title on mobile while keeping clickable artwork, core controls, and close button accessible', async () => {
    const source = await readFile(new URL('../components/global-bottom-player.tsx', import.meta.url), 'utf8')
    // Title/date container is hidden on mobile, visible from sm up
    assert.match(source, /className="hidden sm:block min-w-0 flex-1"/)
    // Close button stays accessible on mobile and desktop so listeners can always dismiss the bar
    assert.match(source, /onClick=\{closePlayer\}[\s\S]*?aria-label=\{dict\.closePlayer\}[\s\S]*?className="inline-flex items-center/)
    // Artwork thumbnail is wrapped in link pointing to episode
    assert.match(source, /<Link\s+href=\{getArticlePath\(currentEpisode\.date,\s*currentEpisode\.variant\)\}\s+className="relative flex-shrink-0/)
  })

  it('keeps mount effect dependency array empty to prevent playbackRate from aborting playback', async () => {
    const source = await readFile(new URL('../components/audio-player-context.tsx', import.meta.url), 'utf8')
    // The mount effect should run once on mount [] and not depend on [playbackRate]
    assert.match(source, /\/\/ Restore last played episode[\s\S]*?\}\s*catch[\s\S]*?\}\s*,\s*\[\]\)/)
  })

  it('ensures article card checks audioSrc freshness when matching current episode', async () => {
    const source = await readFile(new URL('../components/article-card.tsx', import.meta.url), 'utf8')
    assert.match(source, /isCurrentEpisode = isSameEpisode && currentEpisode\?\.audioSrc === audio/)
  })
})

describe('localStorage episode playback progress persistence', () => {
  const mockStorage = new Map<string, string>()

  const originalWindow = globalThis.window
  const originalLocalStorage = globalThis.localStorage

  beforeEach?.(() => {
    mockStorage.clear()
  })

  // Setup mock localStorage in globalThis for node testing
  globalThis.localStorage = {
    getItem: (key: string) => mockStorage.get(key) ?? null,
    setItem: (key: string, val: string) => { mockStorage.set(key, val) },
    removeItem: (key: string) => { mockStorage.delete(key) },
    clear: () => { mockStorage.clear() },
    key: (i: number) => Array.from(mockStorage.keys())[i] ?? null,
    get length() { return mockStorage.size },
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  globalThis.window = globalThis as any

  it('generates consistent, variant-aware storage keys', async () => {
    const { buildProgressStorageKey } = await import('../lib/playback-storage')
    assert.equal(buildProgressStorageKey('2026-10-05'), 'daily_podcast_progress_hacker-news_2026-10-05')
    assert.equal(buildProgressStorageKey('2026-10-05', 'hacker-news'), 'daily_podcast_progress_hacker-news_2026-10-05')
    assert.equal(buildProgressStorageKey('2026-10-05', 'en'), 'daily_podcast_progress_en_2026-10-05')
  })

  it('saves and restores episode progress accurately', async () => {
    const { saveEpisodeProgress, getEpisodeProgress } = await import('../lib/playback-storage')
    saveEpisodeProgress('2026-10-05', 'hacker-news', 315.4, 900)
    assert.equal(getEpisodeProgress('2026-10-05', 'hacker-news'), 315)
  })

  it('ignores negligible progress under 2 seconds to prevent accidental seeks', async () => {
    const { saveEpisodeProgress, getEpisodeProgress } = await import('../lib/playback-storage')
    saveEpisodeProgress('2026-10-05', 'hacker-news', 1.5, 900)
    assert.equal(getEpisodeProgress('2026-10-05', 'hacker-news'), 0)
  })

  it('resets progress to 0 when episode is within 5 seconds of completion or >= 98%', async () => {
    const { saveEpisodeProgress, getEpisodeProgress } = await import('../lib/playback-storage')
    saveEpisodeProgress('2026-10-05', 'hacker-news', 896, 900)
    assert.equal(getEpisodeProgress('2026-10-05', 'hacker-news'), 0)

    saveEpisodeProgress('2026-10-05', 'hacker-news', 985, 1000)
    assert.equal(getEpisodeProgress('2026-10-05', 'hacker-news'), 0)
  })

  it('clears saved progress when requested', async () => {
    const { saveEpisodeProgress, getEpisodeProgress, clearEpisodeProgress } = await import('../lib/playback-storage')
    saveEpisodeProgress('2026-10-05', 'hacker-news', 420, 900)
    assert.equal(getEpisodeProgress('2026-10-05', 'hacker-news'), 420)
    clearEpisodeProgress('2026-10-05', 'hacker-news')
    assert.equal(getEpisodeProgress('2026-10-05', 'hacker-news'), 0)
  })

  it('saves and restores last active episode across page reloads', async () => {
    const { saveLastEpisode, getLastEpisode } = await import('../lib/playback-storage')
    const episode = {
      date: '2026-10-05',
      variant: 'hacker-news',
      title: 'Daily Episode Title',
      audioSrc: 'https://r2.example.com/audio.mp3',
      duration: 888,
    }
    saveLastEpisode(episode, true)

    const restored = getLastEpisode()
    assert.equal(restored.isVisible, true)
    assert.equal(restored.episode?.date, '2026-10-05')
    assert.equal(restored.episode?.title, 'Daily Episode Title')
    assert.equal(restored.episode?.audioSrc, 'https://r2.example.com/audio.mp3')
  })

  it('tracks listen status as unheard, in_progress, and completed', async () => {
    const {
      getEpisodeListenStatus,
      markEpisodeCompleted,
      markEpisodeProgress,
    } = await import('../lib/playback-storage')

    // Unheard initially
    assert.equal(getEpisodeListenStatus('2026-10-05', 'hacker-news').status, 'unheard')

    // In progress after listening
    markEpisodeProgress('2026-10-05', 'hacker-news', 250, 900)
    const inProgress = getEpisodeListenStatus('2026-10-05', 'hacker-news')
    assert.equal(inProgress.status, 'in_progress')
    assert.equal(inProgress.progress, 250)

    // Completed when marked completed or reached end
    markEpisodeCompleted('2026-10-05', 'hacker-news', 900)
    const completed = getEpisodeListenStatus('2026-10-05', 'hacker-news')
    assert.equal(completed.status, 'completed')
  })

  it('renders listen status badge and dynamic button label in article card', async () => {
    const source = await readFile(new URL('../components/article-card.tsx', import.meta.url), 'utf8')
    assert.match(source, /listenStatus\.status === 'completed'/)
    assert.match(source, /listenStatus\.status === 'in_progress'/)
    assert.match(source, /dict\.completed/)
    assert.match(source, /dict\.relisten/)
  })

  it('persists and restores audio volume preferences with clamping and mute handling', async () => {
    const { getVolumePreference, saveVolumePreference } = await import('../lib/playback-storage')

    // Default when empty
    assert.deepEqual(getVolumePreference(), { volume: 1.0, isMuted: false })

    // Saves normal volume
    saveVolumePreference(0.65, false)
    assert.deepEqual(getVolumePreference(), { volume: 0.65, isMuted: false })

    // Saves muted state
    saveVolumePreference(0.65, true)
    assert.deepEqual(getVolumePreference(), { volume: 0.65, isMuted: true })

    // Clamps values above 1.0 and below 0.0
    saveVolumePreference(1.5, false)
    assert.equal(getVolumePreference().volume, 1.0)

    saveVolumePreference(-0.2, false)
    assert.equal(getVolumePreference().volume, 0.0)
  })

  it('renders expandable volume slider on desktop hover in global bottom player', async () => {
    const source = await readFile(new URL('../components/global-bottom-player.tsx', import.meta.url), 'utf8')

    // Uses VolumeControl component with hover and drag handling
    assert.match(source, /function VolumeControl/)
    assert.match(source, /onMouseEnter=\{handleMouseEnter\}/)
    assert.match(source, /onMouseLeave=\{handleMouseLeave\}/)
    // Expandable slider container: w-0 when closed, expands to w-20 or w-24 when open
    assert.match(source, /isOpen \? 'w-20 md:w-24 opacity-100 mr-2 pointer-events-auto' : 'w-0 opacity-0 mr-0 pointer-events-none'/)
    // Dynamic volume icons
    assert.match(source, /VolumeX/)
    assert.match(source, /Volume1/)
    assert.match(source, /Volume2/)
    // Rendered within right control cluster in GlobalBottomPlayer
    assert.match(source, /<VolumeControl dict=\{dict\} \/>/)
  })

  it('splits timestamps cleanly and animates player speed and timeline numbers with NumberFlow', async () => {
    const { formatPlaybackTimestamp, splitPlaybackTimestamp } = await import('../lib/playback-share')
    const playerSource = await readFile(new URL('../components/global-bottom-player.tsx', import.meta.url), 'utf8')

    assert.deepEqual(splitPlaybackTimestamp(-5), { hours: 0, minutes: 0, seconds: 0 })
    assert.deepEqual(splitPlaybackTimestamp(61.9), { hours: 0, minutes: 1, seconds: 1 })
    assert.deepEqual(splitPlaybackTimestamp(3665), { hours: 1, minutes: 1, seconds: 5 })
    assert.equal(formatPlaybackTimestamp(3665), '1:01:05')

    assert.match(playerSource, /@number-flow\/react/)
    assert.match(playerSource, /AnimatedTimestamp/)
    assert.match(playerSource, /animated=\{!isScrubbing\}/)
    assert.match(playerSource, /value=\{playbackRate\}/)
  })
})

describe('getAlternateLangPath language switcher', () => {
  it('correctly toggles between English and Chinese across home, post, and tab routes', async () => {
    const { getAlternateLangPath } = await import('../components/lang-toggle')

    // Homepage
    assert.deepEqual(getAlternateLangPath('/'), { isEn: false, nextPath: '/en' })
    assert.deepEqual(getAlternateLangPath('/en'), { isEn: true, nextPath: '/' })

    // Post default (summary)
    assert.deepEqual(getAlternateLangPath('/post/2026-10-17'), { isEn: false, nextPath: '/post/2026-10-17/en' })
    assert.deepEqual(getAlternateLangPath('/post/2026-10-17/en'), { isEn: true, nextPath: '/post/2026-10-17' })

    // Post tabs
    assert.deepEqual(getAlternateLangPath('/post/2026-10-17/podcast'), { isEn: false, nextPath: '/post/2026-10-17/en/podcast' })
    assert.deepEqual(getAlternateLangPath('/post/2026-10-17/en/podcast'), { isEn: true, nextPath: '/post/2026-10-17/podcast' })
    assert.deepEqual(getAlternateLangPath('/post/2026-10-17/references'), { isEn: false, nextPath: '/post/2026-10-17/en/references' })
    assert.deepEqual(getAlternateLangPath('/post/2026-10-17/en/references'), { isEn: true, nextPath: '/post/2026-10-17/references' })
    assert.deepEqual(getAlternateLangPath('/post/2026-10-17/summary'), { isEn: false, nextPath: '/post/2026-10-17/en' })
    assert.deepEqual(getAlternateLangPath('/post/2026-10-17/en/summary'), { isEn: true, nextPath: '/post/2026-10-17' })
  })
})


