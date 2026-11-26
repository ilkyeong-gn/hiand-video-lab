// L2 player 소유. hls.js(MSE) 엔진. Android WebView 대상.
// smooth = nextLevel(다음 세그먼트부터), immediate = currentLevel(버퍼를 비우고 바로), -1 = auto.
import Hls, { ErrorTypes, Events } from 'hls.js'
import type { EngineKind, Height, Level, LevelChoice, PlaybackEngine } from '../shared/contract.ts'
import { Emitter, type EngineOptions, now } from './common.ts'
import { type StallWatcher, watchStalls } from './stall.ts'

type Mode = 'smooth' | 'immediate'

export interface HlsJsVariant {
  kind: Extract<EngineKind, 'hlsjs' | 'hlsjs-mms'>
  preferManagedMediaSource: boolean
  /** 붙이기 전에 확인한다. 안 되면 이유 문자열을 돌려주고, 엔진은 error 이벤트를 낸 뒤 끝낸다 */
  preflight?: (video: HTMLVideoElement) => string | null
}

const PLAIN: HlsJsVariant = { kind: 'hlsjs', preferManagedMediaSource: false }

export function createHlsJsEngine(options: EngineOptions = {}, variant: HlsJsVariant = PLAIN): PlaybackEngine {
  const emitter = new Emitter()
  let hls: Hls | null = null
  let stalls: StallWatcher | null = null
  let ready = false
  let choice: LevelChoice = 'auto'
  let pending: { choice: LevelChoice; mode: Mode } | null = null
  let mediaRecoveries = 0

  const fail = (fatal: boolean, detail: string) => emitter.emit({ type: 'error', fatal, detail, at: now() })

  function apply(next: LevelChoice, mode: Mode): void {
    if (!hls) return
    const index = next === 'auto' ? -1 : hls.levels.findIndex((level) => level.height === next)
    if (index < 0 && next !== 'auto') {
      fail(false, `level ${next}p is not in the playlist`)
      choice = hls.autoLevelEnabled ? 'auto' : choice
      return
    }
    choice = next
    if (mode === 'immediate') hls.currentLevel = index
    else hls.nextLevel = index
  }

  return {
    kind: variant.kind,

    load(video, source) {
      const reason = variant.preflight?.(video) ?? (Hls.isSupported() ? null : 'MediaSource is not supported')
      if (reason) {
        fail(true, reason)
        return Promise.resolve()
      }

      const instance = new Hls({
        preferManagedMediaSource: variant.preferManagedMediaSource,
        capLevelToPlayerSize: options.capLevelToPlayerSize ?? false,
        ...(options.cmcd ? { cmcd: { sessionId: options.cmcd.sessionId, contentId: options.cmcd.contentId } } : {}),
      })
      hls = instance
      stalls = watchStalls(video, (event) => emitter.emit(event))

      return new Promise<void>((resolve, reject) => {
        instance.on(Events.MANIFEST_PARSED, () => {
          ready = true
          // MANIFEST_PARSED 안에서 고르면 첫 세그먼트부터 그 화질로 받는다(manualLevel이 startLevel이 된다).
          if (pending) apply(pending.choice, pending.mode)
          pending = null
          resolve()
        })
        instance.on(Events.LEVEL_SWITCHED, (_event, data) => {
          const level = instance.levels[data.level]
          emitter.emit({
            type: 'levelSwitched',
            height: level?.height ?? 0,
            auto: instance.autoLevelEnabled,
            at: now(),
          })
        })
        instance.on(Events.ERROR, (_event, data) => {
          const message = data.error?.message
          const detail = `${data.type}/${data.details}${message ? `: ${message}` : ''}`
          fail(data.fatal, detail)
          if (!data.fatal) return
          if (!ready) reject(new Error(detail))
          else if (data.type === ErrorTypes.MEDIA_ERROR && mediaRecoveries++ < 1) instance.recoverMediaError()
        })
        instance.attachMedia(video)
        instance.loadSource(source.master)
      })
    },

    levels(): Level[] {
      return (hls?.levels ?? []).map((level, index) => ({
        index,
        height: level.height as Height,
        bitrate: level.bitrate,
      }))
    },

    currentChoice: () => choice,

    setLevel(next, mode = 'smooth') {
      if (!hls || !ready) {
        pending = { choice: next, mode }
        choice = next
        return
      }
      apply(next, mode)
    },

    on: (listener) => emitter.on(listener),

    hlsInstance: () => hls ?? undefined,

    destroy() {
      stalls?.dispose()
      hls?.destroy()
      hls = null
      emitter.clear()
    },
  }
}
