// L3 subs-hud e2e (Chromium). LAB_TEST_PORT=8383 pnpm e2e
// 계약 6절 L3: subs-test.html에서 custom 자막이 예정 시각 ±200ms 안에 보이고, 비콘 본문이 BeaconEvent 모양과 같다.
import { expect, test, type Page } from '@playwright/test'
import { beaconShapeErrors } from '../hud/beacon'
import type { BeaconEvent, CueEvent } from '../shared/contract'

const TOLERANCE_S = 0.2

interface Seen {
  cueId: string
  mark: number // 문장 앞 [SS.s]
  mediaTime: number // 처음 그려진 프레임의 video.currentTime
}

declare global {
  interface Window {
    __visible?: Seen[]
  }
}

/** 렌더러의 말과 따로, 매 프레임 자막 상자를 들여다보며 문장이 처음 보인 순간의 currentTime을 적는다 */
async function watchOverlay(page: Page) {
  await page.addInitScript(() => {
    const seen = new Set<string>()
    window.__visible = []
    const tick = () => {
      const video = document.querySelector('video')
      if (video) {
        for (const span of document.querySelectorAll<HTMLElement>('.lab-subs-box .lab-subs-cue')) {
          const m = /^\s*\[(\d+(?:\.\d+)?)\]/.exec(span.textContent ?? '')
          const rect = span.getBoundingClientRect()
          if (!m || rect.width === 0 || rect.height === 0) continue
          const key = `${span.dataset.cueId}@${m[1]}`
          if (seen.has(key)) continue
          seen.add(key)
          window.__visible!.push({ cueId: span.dataset.cueId ?? '', mark: Number(m[1]), mediaTime: video.currentTime })
        }
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

/** /beacon POST 본문을 모은다 */
function collectBeacons(page: Page): string[] {
  const bodies: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/beacon') bodies.push(req.postData() ?? '')
  })
  return bodies
}

/** Chromium이 HLS를 바로 재생하지 못하면 engine=native 시험은 건너뛴다(그때 subs-test 기본 재생은 hls.js) */
async function skipIfNoNativeHls(page: Page, engine: 'native' | 'hlsjs') {
  if (engine !== 'native') return
  await page.goto('/subs-test.html?subs=none&autoplay=0')
  const ok = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '')
  test.skip(!ok, '이 Chromium은 HLS를 기본 재생하지 못한다')
}

function expectShownOnTime(cueEvents: CueEvent[]) {
  const shown = cueEvents.filter((e) => e.type === 'cueShown' && e.scheduledStart >= 2)
  console.table(shown.map((e) => ({ cueId: e.cueId, scheduled: e.scheduledStart, mediaTime: e.mediaTime, offsetMs: Math.round((e.mediaTime - e.scheduledStart) * 1000) })))
  expect(shown.map((e) => e.cueId)).toEqual(['c02', 'c04', 'c06', 'c08', 'c10'])
  for (const e of shown) expect(Math.abs(e.mediaTime - e.scheduledStart), e.cueId).toBeLessThanOrEqual(TOLERANCE_S)
  expect(cueEvents.filter((e) => e.type === 'cueHidden').length).toBeGreaterThanOrEqual(5)
}

// ── subs=hls: 자막 렌디션이 든 master-subs.m3u8을 시험 안에서 만든다(씨앗 미디어에는 없다) ──

interface VttCue {
  id: string
  start: number
  timing: string
  body: string
}

function parseVtt(text: string): VttCue[] {
  const toSec = (t: string) => t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0)
  return text
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .slice(1)
    .map((block) => block.split('\n'))
    .filter((lines) => lines.some((l) => l.includes('-->')))
    .map((lines) => {
      const at = lines.findIndex((l) => l.includes('-->'))
      const timing = lines[at]!
      return { id: at > 0 ? lines[0]! : '', start: toSec(timing.split('-->')[0]!.trim()), timing, body: lines.slice(at + 1).join('\n') }
    })
}

const SEG = 6

async function serveHlsSubtitleRenditions(page: Page, dir = '/media/pattern/ladder-4/fmp4') {
  const master = await (await page.request.get(`${dir}/master.m3u8`)).text()
  const langs = { ko: '한국어', en: 'English' } as const
  const cues: Record<string, VttCue[]> = {}
  for (const lang of Object.keys(langs)) cues[lang] = parseVtt(await (await page.request.get(`/media/subtitles/${lang}.vtt`)).text())
  const duration = Math.max(...Object.values(cues).flat().map((c) => c.start)) + SEG
  const segments = Math.ceil(duration / SEG) - 1

  const media = Object.entries(langs).map(
    ([lang, name], i) =>
      `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${name}",LANGUAGE="${lang}",DEFAULT=${i === 0 ? 'YES' : 'NO'},AUTOSELECT=YES,URI="subs/${lang}/index.m3u8"`,
  )
  const withSubs = master
    .split('\n')
    .map((line) => (line.startsWith('#EXT-X-STREAM-INF:') ? `${line},SUBTITLES="subs"` : line))
  withSubs.splice(2, 0, ...media)
  // hls.js가 CMCD 쿼리를 붙이므로 경로만 본다
  const path = (suffix: RegExp) => (url: URL) => url.pathname.startsWith(`${dir}/`) && suffix.test(url.pathname)
  await page.route(path(/\/master-subs\.m3u8$/), (route) =>
    route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: withSubs.join('\n') }),
  )
  await page.route(path(/\/subs\/[^/]+\/index\.m3u8$/), (route) => {
    const lines = ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${SEG}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD']
    for (let i = 0; i < segments; i++) lines.push(`#EXTINF:${SEG}.000,`, `seg_${String(i).padStart(3, '0')}.vtt`)
    lines.push('#EXT-X-ENDLIST')
    return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: lines.join('\n') })
  })
  await page.route(path(/\/subs\/[^/]+\/seg_\d+\.vtt$/), (route) => {
    const m = /\/subs\/([^/]+)\/seg_(\d+)\.vtt$/.exec(new URL(route.request().url()).pathname)!
    const index = Number(m[2])
    const inSegment = (cues[m[1]!] ?? []).filter((c) => c.start >= index * SEG && c.start < (index + 1) * SEG)
    const body = ['WEBVTT', 'X-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000', '']
    for (const c of inSegment) body.push(...(c.id ? [c.id] : []), c.timing, c.body, '')
    return route.fulfill({ contentType: 'text/vtt; charset=utf-8', body: body.join('\n') })
  })
}

async function playToEnd(page: Page) {
  await page.waitForFunction(() => window.__subsTest?.ready === true, null, { timeout: 20_000 })
  await page.waitForFunction(
    () => {
      const v = window.__subsTest?.video
      return !!v && (v.ended || v.currentTime >= 11.3)
    },
    null,
    { timeout: 45_000, polling: 200 },
  )
}

for (const engine of ['native', 'hlsjs'] as const) {
test(`custom (engine=${engine}): 자막이 예정 시각 ±200ms 안에 보이고 비콘이 BeaconEvent 모양이다`, async ({ page }) => {
  await skipIfNoNativeHls(page, engine)
  await watchOverlay(page)
  const beaconBodies = collectBeacons(page)
  await page.goto(`/subs-test.html?subs=custom&lang=KO&engine=${engine}&run=e2e-custom`)
  await playToEnd(page)

  const visible = (await page.evaluate(() => window.__visible ?? [])) as Seen[]
  const cueEvents = (await page.evaluate(() => window.__subsTest?.cueEvents ?? [])) as CueEvent[]
  expect(await page.evaluate(() => window.__subsTest?.engine.kind)).toBe(engine)
  console.log(`custom engine=${engine}`)
  console.table(visible.map((v) => ({ ...v, offsetMs: Math.round((v.mediaTime - v.mark) * 1000) })))

  // 첫 큐(c00)는 재생 시작 전에 보일 수 있어 뺀다. 12초 영상이라 c02…c10 다섯 개가 나온다
  const timed = visible.filter((v) => v.mark >= 2)
  expect(timed.map((v) => v.cueId)).toEqual(['c02', 'c04', 'c06', 'c08', 'c10'])
  for (const v of timed) {
    expect(Math.abs(v.mediaTime - v.mark), `${v.cueId} 보인 시각 ${v.mediaTime}`).toBeLessThanOrEqual(TOLERANCE_S)
  }
  // 문장 앞 예정 시각과 VTT 큐 ID가 맞는지(큐 ID 읽기)
  for (const v of visible) expect(v.cueId).toBe(`c${String(Math.floor(v.mark)).padStart(2, '0')}`)

  // 렌더러가 낸 CueEvent도 같은 범위 안
  const shown = cueEvents.filter((e) => e.type === 'cueShown' && e.scheduledStart >= 2)
  expect(shown.map((e) => e.cueId)).toEqual(['c02', 'c04', 'c06', 'c08', 'c10'])
  for (const e of shown) expect(Math.abs(e.mediaTime - e.scheduledStart)).toBeLessThanOrEqual(TOLERANCE_S)
  const hidden = cueEvents.filter((e) => e.type === 'cueHidden')
  expect(hidden.length).toBeGreaterThanOrEqual(5)

  // 비콘: 보낸 본문이 모두 JSON 한 줄이고 BeaconEvent 모양
  await expect.poll(() => beaconBodies.filter((b) => b.includes('"type":"cue"')).length, { timeout: 5_000 }).toBeGreaterThanOrEqual(10)
  const events: BeaconEvent[] = []
  for (const body of beaconBodies) {
    expect(body).not.toContain('\n')
    const parsed: unknown = JSON.parse(body)
    expect(beaconShapeErrors(parsed), body).toEqual([])
    events.push(parsed as BeaconEvent)
  }
  const types = new Set(events.map((e) => e.type))
  for (const type of ['session', 'firstFrame', 'cue']) expect(types, `비콘 종류 ${[...types]}`).toContain(type)
  const session = new Set(events.map((e) => e.session))
  expect(session.size).toBe(1)
  for (const e of events) expect(e.run).toBe('e2e-custom')
  const cueBeacons = events.filter((e): e is Extract<BeaconEvent, { type: 'cue' }> => e.type === 'cue')
  for (const e of cueBeacons) {
    expect(e.renderer).toBe('custom')
    if (e.phase === 'shown' && e.scheduledStart >= 2) expect(Math.abs(e.offsetMs)).toBeLessThanOrEqual(200)
  }

  // HUD: 기본은 한 줄로 접혀 있고 자막 어긋남 행이 채워진다
  const hud = page.locator('[data-lab-hud]')
  await expect(hud).toHaveAttribute('data-expanded', 'false')
  await expect(hud.locator('[data-hud-row="subs"]')).toHaveText(/^c\d{2} [+-]?\d+ms/)
})
}

test('native: 고른 언어 <track>만 showing이고, 큐 표시 시각이 ±200ms 안이다', async ({ page }) => {
  await page.goto('/subs-test.html?subs=native&lang=EN&run=e2e-native')
  await playToEnd(page)
  const tracks = await page.evaluate(() =>
    [...document.querySelectorAll('video track')].map((t) => ({
      lang: (t as HTMLTrackElement).srclang,
      mode: (t as HTMLTrackElement).track.mode,
    })),
  )
  expect(tracks.filter((t) => t.mode === 'showing')).toEqual([{ lang: 'en', mode: 'showing' }])
  expect(tracks.filter((t) => t.mode !== 'disabled')).toHaveLength(1)
  expectShownOnTime((await page.evaluate(() => window.__subsTest?.cueEvents ?? [])) as CueEvent[])
})

test('hls (engine=hlsjs, 합성 master-subs): subtitleTracks에서 고른 언어를 보이고 큐 표시 시각이 ±200ms 안이다', async ({ page }) => {
  await serveHlsSubtitleRenditions(page)
  await page.goto('/subs-test.html?subs=hls&lang=EN&engine=hlsjs&run=e2e-hls')
  await playToEnd(page)
  const state = await page.evaluate(() => {
    const hls = window.__subsTest?.engine.hlsInstance?.() as { subtitleTracks: { lang?: string }[]; subtitleTrack: number }
    const showing = [...(window.__subsTest?.video.textTracks ?? [])].filter((t) => t.mode === 'showing')
    return {
      langs: hls.subtitleTracks.map((t) => t.lang),
      selected: hls.subtitleTracks[hls.subtitleTrack]?.lang,
      showing: showing.map((t) => ({ lang: t.language, cues: [...(t.cues ?? [])].map((c) => `${c.id}:${(c as VTTCue).text}`) })),
    }
  })
  expect(state.langs).toEqual(['ko', 'en'])
  expect(state.selected).toBe('en') // 재생목록 DEFAULT는 ko지만 lang=EN을 골랐다
  expect(state.showing).toHaveLength(1)
  expect(state.showing[0]!.lang).toBe('en')
  expect(state.showing[0]!.cues).toContain('c04:[04.0] cue 4')
  const cueEvents = (await page.evaluate(() => window.__subsTest?.cueEvents ?? [])) as CueEvent[]
  expectShownOnTime(cueEvents)
  const beacons = (await page.evaluate(() => window.__subsTest?.beacons ?? [])) as BeaconEvent[]
  expect(beacons.filter((b) => b.type === 'cue').every((b) => b.type === 'cue' && b.renderer === 'hls')).toBe(true)
})
