// L2 player 소유. 화질별 단일 마스터(master-<h>p.m3u8)로 src를 바꿔 화질을 고정한다. iOS 전 버전 대상.
// 바꾸기 직전의 currentTime과 재생 상태를 저장했다가 loadedmetadata에서 위치를 옮기고 곧바로 play한다. auto는 master.m3u8.
// (src를 넣자마자 play하면 0초 프레임·c00 자막이 잠깐 뜨고 끊김이 일찍 끝난 것으로 잡힌다. 그래서 위치를 먼저 옮긴다.)
// seeked를 기다린 뒤 play하면 iOS 기본 플레이어는 play 전까지 세그먼트를 받지 않아 seeked가 오지 않고 영구 정지한다
// (2026-11-26 P3 iOS 27 시뮬레이터에서 확인, 감독자 수정). seeked가 8초 안에 안 오면 복원을 끝내고 오류를 남긴다.
// src를 바꾸면 재생이 멈추므로(load 알고리즘이 paused를 켠다) waiting이 안 올 수 있다. 그래서 끊김 시작을 직접 알린다.
import type { Height, Level, LevelChoice, PlaybackEngine, PlaybackSource } from '../shared/contract.ts'
import { Emitter, errorDetail, HEIGHTS, listen, mediaErrorEvent, now } from './common.ts'
import { parseMasterPlaylist } from './playlist.ts'
import { type StallWatcher, watchStalls } from './stall.ts'

export type FetchText = (url: string) => Promise<string>

const defaultFetchText: FetchText = async (url) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.text()
}

interface Restore {
  time: number
  wasPaused: boolean
  /** loadedmetadata에서 이미 play를 불렀다 */
  played?: boolean
}

const SEEK_TIMEOUT_MS = 8_000

export function createSwapEngine(fetchText: FetchText = defaultFetchText): PlaybackEngine {
  const emitter = new Emitter()
  let video: HTMLVideoElement | null = null
  let source: PlaybackSource | null = null
  let stalls: StallWatcher | null = null
  let offs: (() => void)[] = []
  let levels: Level[] = []
  let choice: LevelChoice = 'auto'
  let restore: Restore | null = null
  let seeking = false
  let lastHeight = 0

  const urlFor = (next: LevelChoice): string | undefined =>
    next === 'auto' ? source?.master : source?.variants?.[next]

  const fail = (fatal: boolean, detail: string) => emitter.emit({ type: 'error', fatal, detail, at: now() })

  function switched(target: HTMLVideoElement): void {
    const height = target.videoHeight
    lastHeight = height
    // 프레임 크기를 아직 모르면 알리지 않는다. 크기가 정해질 때 resize가 알린다.
    if (!height) return
    emitter.emit({ type: 'levelSwitched', height, auto: choice === 'auto', at: now() })
  }

  let seekTimer: ReturnType<typeof setTimeout> | null = null
  const clearSeekTimer = () => {
    if (seekTimer !== null) clearTimeout(seekTimer)
    seekTimer = null
  }

  function playAfterSwap(target: HTMLVideoElement): void {
    target.play().catch((err: unknown) => {
      if (restore && !restore.played) return // 그 사이 또 바꿨다. 새 교체가 끊김과 재생을 맡는다
      stalls?.close()
      fail(false, `play after swap: ${errorDetail(err)}`)
    })
  }

  function finishRestore(target: HTMLVideoElement): void {
    clearSeekTimer()
    const done = restore
    restore = null
    seeking = false
    if (done && !done.wasPaused && !done.played) playAfterSwap(target)
    switched(target)
  }

  function resetRestore(): void {
    clearSeekTimer()
    restore = null
    seeking = false
  }

  function swapTo(target: HTMLVideoElement, url: string): void {
    // 바꾸는 중에 또 누르면 처음 저장한 위치를 그대로 쓴다(새 src의 currentTime은 0이다).
    restore ??= { time: target.currentTime, wasPaused: target.paused || target.ended }
    restore.played = false
    clearSeekTimer()
    if (!restore.wasPaused) stalls?.forceStart()
    seeking = false
    target.src = url
  }

  function onLoadedMetadata(target: HTMLVideoElement): void {
    if (!restore) return
    if (restore.time > 0) {
      seeking = true
      target.currentTime = restore.time
      // 위치를 옮긴 뒤 바로 play한다. iOS 기본 플레이어는 play가 있어야 세그먼트를 받아 seeked에 이른다.
      if (!restore.wasPaused) {
        restore.played = true
        playAfterSwap(target)
      }
      clearSeekTimer()
      seekTimer = setTimeout(() => {
        if (!seeking) return
        fail(false, `swap seek timeout after ${SEEK_TIMEOUT_MS}ms`)
        finishRestore(target)
      }, SEEK_TIMEOUT_MS)
    } else {
      finishRestore(target)
    }
  }

  return {
    kind: 'swap',

    async load(target, playbackSource) {
      video = target
      source = playbackSource
      stalls = watchStalls(target, (event) => emitter.emit(event))
      offs = [
        listen(target, 'loadedmetadata', () => onLoadedMetadata(target)),
        listen(target, 'seeked', () => {
          if (seeking) finishRestore(target)
        }),
        listen(target, 'resize', () => {
          // 교체 중의 resize는 되살린 뒤 한 번에 알린다. 그 밖(auto의 기본 ABR)은 videoHeight가 바뀔 때마다.
          if (restore || !target.videoHeight || target.videoHeight === lastHeight) return
          switched(target)
        }),
        listen(target, 'error', () => {
          // 교체 중 오류면 저장한 위치·재생 상태를 버린다(끊김은 watchStalls가 error에서 닫는다).
          resetRestore()
          emitter.emit(mediaErrorEvent(target))
        }),
      ]

      let first = urlFor(choice)
      if (!first) {
        fail(false, `level ${choice}p has no single-rendition playlist`)
        choice = 'auto'
        first = playbackSource.master
      }
      target.src = first

      const heights = HEIGHTS.filter((height) => playbackSource.variants?.[height])
      let bitrates = new Map<Height, number>()
      try {
        const variants = parseMasterPlaylist(await fetchText(playbackSource.master))
        bitrates = new Map(variants.map((variant) => [variant.height, variant.bitrate]))
      } catch (err) {
        fail(false, `master playlist for bitrates: ${errorDetail(err)}`)
      }
      levels = heights.map((height, index) => ({ index, height, bitrate: bitrates.get(height) ?? 0 }))
    },

    levels: () => levels,
    currentChoice: () => choice,

    setLevel(next) {
      if (!video) {
        choice = next
        return
      }
      if (next === choice) return
      const url = urlFor(next)
      if (!url) {
        fail(false, `level ${next}p has no single-rendition playlist`)
        return
      }
      choice = next
      swapTo(video, url)
    },

    on: (listener) => emitter.on(listener),

    destroy() {
      for (const off of offs) off()
      stalls?.dispose()
      if (video) {
        video.removeAttribute('src')
        video.load()
      }
      emitter.clear()
    },
  }
}
