// L2 player 소유. waiting → playing 구간을 끊김으로 잰다(EngineEvent stall).
// - 첫 playing 전의 waiting은 시작 지연이라 끊김으로 세지 않는다(첫 프레임 시간은 lab.ts가 따로 잰다).
// - 정지 시간은 끊김에 넣지 않는다: 멈춘 상태의 waiting은 무시하고, 끊긴 중에 pause·ended·error가 오면 그 순간 닫는다.
// - 엔진이 일부러 끊은 것(swap의 src 교체)은 forceStart로 연다. src 교체가 paused를 켜므로 이때는 pause로 닫지 않는다.
// 사용자가 버퍼 밖으로 seek해서 생긴 waiting도 끊김으로 잡히니, 측정 중에는 seek하지 않는다.
import type { EngineEvent } from '../shared/contract.ts'
import { listen, now } from './common.ts'

export type StallEvent = Extract<EngineEvent, { type: 'stall' }>

export interface StallVideo extends EventTarget {
  readonly paused: boolean
}

export interface StallWatcher {
  /** 엔진이 일부러 재생을 끊을 때(swap의 src 교체) 끊김 시작을 직접 알린다. 다음 playing에서 끝난다 */
  forceStart(): void
  /** 진행 중인 끊김을 지금 닫는다(재생을 되살리지 못했을 때). 없으면 아무것도 안 한다 */
  close(): void
  readonly stalled: boolean
  dispose(): void
}

export function watchStalls(
  video: StallVideo,
  emit: (event: StallEvent) => void,
  clock: () => number = now,
): StallWatcher {
  let hasPlayed = false
  let startedAt: number | null = null
  let forced = false

  const start = (byEngine: boolean) => {
    if (startedAt !== null) {
      forced ||= byEngine
      return
    }
    startedAt = clock()
    forced = byEngine
    emit({ type: 'stall', phase: 'start', at: startedAt })
  }

  const close = () => {
    if (startedAt === null) return
    const at = clock()
    const durationMs = at - startedAt
    startedAt = null
    forced = false
    emit({ type: 'stall', phase: 'end', at, durationMs })
  }

  const offs = [
    listen(video, 'waiting', () => {
      if (hasPlayed && !video.paused) start(false)
    }),
    listen(video, 'playing', () => {
      hasPlayed = true
      close()
    }),
    listen(video, 'pause', () => {
      if (!forced) close()
    }),
    listen(video, 'ended', close),
    listen(video, 'error', close),
  ]

  return {
    forceStart: () => start(true),
    close,
    get stalled() {
      return startedAt !== null
    },
    dispose() {
      for (const off of offs) off()
    },
  }
}
