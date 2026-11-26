// L3 subs-hud e2e (Chromium). LAB_TEST_PORT=8383 pnpm e2e
// 계약 6절 L3: subs-test.html에서 custom 자막이 예정 시각 ±200ms 안에 보이고, 비콘 본문이 BeaconEvent 모양과 같다.
import { expect, test, type Page } from '@playwright/test'
import { beaconShapeErrors } from '../hud/beacon'
import type { BeaconEvent, CueEvent } from '../shared/contract'

const TOLERANCE_S = 0.2
/** 여기까지 재생하고 멈춘다(e2e는 12초 씨앗 미디어로 돈다. CONTRACT.md 7절) */
const EVAL_END = 11.3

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
          const m = /^\s*\[((?:\d+:){0,2}\d+(?:\.\d+)?)\]/.exec(span.textContent ?? '')
          const rect = span.getBoundingClientRect()
          if (!m || rect.width === 0 || rect.height === 0) continue
          const key = `${span.dataset.cueId}@${m[1]}`
          if (seen.has(key)) continue
          seen.add(key)
          const mark = m[1]!.split(':').reduce((acc, part) => acc * 60 + Number(part), 0)
          window.__visible!.push({ cueId: span.dataset.cueId ?? '', mark, mediaTime: video.currentTime })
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

/**
 * Chromium이 HLS를 바로 재생하지 못하면 engine=native 시험은 건너뛴다(그때 subs-test 기본 재생은 hls.js).
 * 첫 빈 페이지에서 본다. 시험 페이지를 탐침으로 열면 그 페이지의 늦은 비콘이 뒤에 붙인 collectBeacons에 섞인다
 */
async function skipIfNoNativeHls(page: Page, engine: 'native' | 'hlsjs') {
  if (engine !== 'native') return
  const ok = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '')
  test.skip(!ok, '이 Chromium은 HLS를 기본 재생하지 못한다')
}

/** 붙인 순간(위치 0) 이미 시작한 큐는 재지 않으므로, 0 뒤에 시작해 EVAL_END 전에 나오는 큐가 cueShown 대상이다 */
function expectedShown(cues: VttCue[]): VttCue[] {
  return cues.filter((c) => c.start > 0 && c.start < EVAL_END - 0.05)
}

function expectShownOnTime(cueEvents: CueEvent[], cues: VttCue[]) {
  const shown = cueEvents.filter((e) => e.type === 'cueShown')
  console.table(shown.map((e) => ({ cueId: e.cueId, scheduled: e.scheduledStart, mediaTime: e.mediaTime, offsetMs: Math.round((e.mediaTime - e.scheduledStart) * 1000) })))
  const expected = expectedShown(cues)
  expect(expected.length).toBeGreaterThanOrEqual(3)
  expect(shown.map((e) => e.cueId)).toEqual(expected.map((c) => c.id))
  expect(shown.map((e) => e.scheduledStart)).toEqual(expected.map((c) => c.mark ?? c.start))
  for (const e of shown) expect(Math.abs(e.mediaTime - e.scheduledStart), e.cueId).toBeLessThanOrEqual(TOLERANCE_S)
  // 알린 큐 가운데 멈추기 전에 끝난 것은 cueHidden도 나온다
  const hidden = cueEvents.filter((e) => e.type === 'cueHidden').map((e) => e.cueId)
  expect(hidden).toEqual(expected.filter((c) => c.end < EVAL_END - 0.05).map((c) => c.id))
}

// ── subs=hls: 자막 렌디션이 든 master-subs.m3u8을 시험 안에서 만든다(씨앗 미디어에는 없다) ──

interface VttCue {
  id: string
  start: number
  end: number
  timing: string
  body: string
  mark: number | null // 문장 앞 [SS.s]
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
      const [from, to] = timing.split('-->').map((x) => x.trim().split(/\s+/)[0]!)
      const body = lines.slice(at + 1).join('\n').trimEnd() // 마지막 블록에 남는 파일 끝 줄바꿈
      const mark = /^\s*\[((?:\d+:){0,2}\d+(?:\.\d+)?)\]/.exec(body)
      return { id: at > 0 ? lines[0]! : '', start: toSec(from!), end: toSec(to!), timing, body, mark: mark ? toSec(mark[1]!) : null }
    })
    .sort((a, b) => a.start - b.start)
}

async function loadVtt(page: Page, lang: string): Promise<VttCue[]> {
  const cues = parseVtt(await (await page.request.get(`/media/subtitles/${lang}.vtt`)).text())
  expect(cues.length, `${lang}.vtt 큐`).toBeGreaterThanOrEqual(6)
  return cues
}

const SEG = 6

async function serveHlsSubtitleRenditions(page: Page, dir = '/media/pattern/ladder-4/fmp4') {
  const master = await (await page.request.get(`${dir}/master.m3u8`)).text()
  const langs = { ko: '한국어', en: 'English' } as const
  const cues: Record<string, VttCue[]> = {}
  for (const lang of Object.keys(langs)) cues[lang] = await loadVtt(page, lang)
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

/** 자막 렌디션 요청 경로 */
function collectSubtitleRequests(page: Page): string[] {
  const paths: string[] = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path.includes('/subs/')) paths.push(path)
  })
  return paths
}

async function waitReady(page: Page) {
  await page.waitForFunction(() => window.__subsTest?.ready === true, null, { timeout: 20_000 })
}

/** 재생 위치가 t에 닿을 때까지 기다린다. pause면 그 프레임에서 멈춘다 */
async function waitForTime(page: Page, t: number, pause = false) {
  await page.waitForFunction(
    ([until, stop]) => {
      const v = window.__subsTest?.video
      if (!v || !(v.ended || v.currentTime >= until)) return false
      if (stop) v.pause()
      return true
    },
    [t, pause] as const,
    { timeout: 45_000, polling: 'raf' },
  )
}

/** EVAL_END까지 재생하고 멈춘다. 그 뒤로는 큐 이벤트가 더 생기지 않는다 */
async function playToEnd(page: Page) {
  await waitReady(page)
  await waitForTime(page, EVAL_END, true)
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

  const cues = await loadVtt(page, 'ko')
  // 화면에 그려진 시각(렌더러의 말과 따로 잰 값). 붙일 때 이미 시작한 첫 큐는 재생 전에 그려질 수 있어 뺀다
  const expected = expectedShown(cues)
  const timed = visible.filter((v) => v.mark > 0)
  expect(timed.map((v) => v.cueId)).toEqual(expected.map((c) => c.id))
  for (const v of timed) {
    expect(Math.abs(v.mediaTime - v.mark), `${v.cueId} 보인 시각 ${v.mediaTime}`).toBeLessThanOrEqual(TOLERANCE_S)
  }
  // 큐 ID 읽기: 그려진 큐의 ID가 VTT에 적힌 ID와 같다
  const idByMark = new Map(cues.map((c) => [c.mark, c.id]))
  for (const v of visible) expect(v.cueId).toBe(idByMark.get(v.mark))

  // 렌더러가 낸 CueEvent도 같은 범위 안
  expectShownOnTime(cueEvents, cues)

  // 비콘: 보낸 본문이 모두 JSON 한 줄이고 BeaconEvent 모양
  const cueEventCount = cueEvents.length
  await expect.poll(() => beaconBodies.filter((b) => b.includes('"type":"cue"')).length, { timeout: 5_000 }).toBe(cueEventCount)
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
    if (e.phase === 'shown') expect(Math.abs(e.offsetMs)).toBeLessThanOrEqual(200)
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
  expectShownOnTime((await page.evaluate(() => window.__subsTest?.cueEvents ?? [])) as CueEvent[], await loadVtt(page, 'en'))
})

test('hls (engine=hlsjs, 합성 master-subs): subtitleTracks에서 고른 언어를 보이고 큐 표시 시각이 ±200ms 안이다', async ({ page }) => {
  await serveHlsSubtitleRenditions(page)
  const subsRequests = collectSubtitleRequests(page)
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
  const en = await loadVtt(page, 'en')
  for (const c of en.filter((c) => c.start < EVAL_END)) expect(state.showing[0]!.cues).toContain(`${c.id}:${c.body}`)
  // 재생목록 DEFAULT(ko) 자막은 한 번도 불러오지 않는다
  expect(subsRequests.filter((p) => p.includes('/subs/ko/'))).toEqual([])
  expect(subsRequests.some((p) => p.includes('/subs/en/'))).toBe(true)
  const cueEvents = (await page.evaluate(() => window.__subsTest?.cueEvents ?? [])) as CueEvent[]
  expectShownOnTime(cueEvents, en)
  const beacons = (await page.evaluate(() => window.__subsTest?.beacons ?? [])) as BeaconEvent[]
  expect(beacons.filter((b) => b.type === 'cue').every((b) => b.type === 'cue' && b.renderer === 'hls')).toBe(true)
})

test('hls (engine=hlsjs, lang=off): 자막 렌디션을 하나도 불러오지 않고 보이는 트랙이 없다', async ({ page }) => {
  await serveHlsSubtitleRenditions(page)
  const subsRequests = collectSubtitleRequests(page)
  await page.goto('/subs-test.html?subs=hls&lang=off&engine=hlsjs&run=e2e-hls-off')
  await waitReady(page)
  await waitForTime(page, 4.5, true)
  const state = await page.evaluate(() => {
    const hls = window.__subsTest?.engine.hlsInstance?.() as { subtitleTracks: unknown[]; subtitleTrack: number }
    return {
      tracks: hls.subtitleTracks.length,
      selected: hls.subtitleTrack,
      showing: [...(window.__subsTest?.video.textTracks ?? [])].filter((t) => t.mode === 'showing').length,
      cueEvents: window.__subsTest?.cueEvents.length,
    }
  })
  expect(state).toEqual({ tracks: 2, selected: -1, showing: 0, cueEvents: 0 })
  expect(subsRequests.filter((p) => !p.endsWith('/master-subs.m3u8'))).toEqual([])
})

test('custom (engine=native): 탐색·언어 전환·소스 교체(swap)는 이벤트 없이 맞추고, 그 뒤 새로 시작한 큐만 잰다', async ({ page }) => {
  await skipIfNoNativeHls(page, 'native')
  await watchOverlay(page)
  const ko = await loadVtt(page, 'ko')
  const en = await loadVtt(page, 'en')
  const [, a, b, c, d, e] = ko as [VttCue, VttCue, VttCue, VttCue, VttCue, VttCue]
  await page.goto('/subs-test.html?subs=custom&lang=KO&engine=native&run=e2e-discontinuity')
  await waitReady(page)

  // 1) 연속 재생으로 a·b를 잰다. b가 보이는 도중에 c의 한가운데로 탐색한다
  await waitForTime(page, b.start + 0.4)
  await page.evaluate((t) => {
    window.__subsTest!.video.currentTime = t
  }, (c.start + c.end) / 2)
  // 2) d는 연속 재생 중 새로 시작하므로 잰다. d가 보이는 도중에 언어를 EN으로 바꾼다
  await waitForTime(page, d.start + 0.3)
  await page.selectOption('select[name=lang]', 'EN')
  // 3) 화질 교체(swap)처럼 src를 다시 넣고 loadedmetadata에서 위치를 되살린다. emptied 때 위치가 0이 된다
  await waitForTime(page, d.start + 0.7)
  await page.evaluate(() => {
    const v = window.__subsTest!.video
    const t = v.currentTime
    v.addEventListener(
      'loadedmetadata',
      () => {
        v.currentTime = t
        void v.play()
      },
      { once: true },
    )
    v.src = v.currentSrc
  })
  // 4) e는 되살린 뒤 새로 시작하므로 잰다
  await waitForTime(page, e.start + 0.4, true)

  const cueEvents = (await page.evaluate(() => window.__subsTest?.cueEvents ?? [])) as CueEvent[]
  console.table(cueEvents.map((x) => ({ type: x.type, cueId: x.cueId, scheduled: x.scheduledStart, mediaTime: x.mediaTime })))
  // c(탐색으로 중간에 들어감), d의 EN 큐(언어 전환 뒤 늦게 불러옴), 첫 큐(swap 때 위치 0)는 재지 않는다
  expect(cueEvents.map((x) => `${x.type}:${x.cueId}`)).toEqual([
    `cueShown:${a.id}`,
    `cueHidden:${a.id}`,
    `cueShown:${b.id}`,
    `cueShown:${d.id}`,
    `cueShown:${e.id}`,
  ])
  for (const x of cueEvents.filter((x) => x.type === 'cueShown')) {
    expect(Math.abs(x.mediaTime - x.scheduledStart), x.cueId).toBeLessThanOrEqual(TOLERANCE_S)
  }
  // 그래도 화면은 따라간다: 탐색 뒤 c가 그려졌고, 끝에는 EN 자막이 보인다
  const visible = (await page.evaluate(() => window.__visible ?? [])) as Seen[]
  expect(visible.map((v) => v.cueId)).toContain(c.id)
  const enE = en.find((x) => x.start === e.start)!
  await expect(page.locator('.lab-subs-box .lab-subs-cue')).toHaveText([enE.body])
})
