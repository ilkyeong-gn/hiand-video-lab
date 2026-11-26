// L2 player 소유. waiting → playing 구간을 끊김으로 잰다(EngineEvent stall).
// 첫 playing 전의 waiting은 시작 지연이라 끊김으로 세지 않는다(첫 프레임 시간은 lab.ts가 따로 잰다).
// 사용자가 버퍼 밖으로 seek해서 생긴 waiting도 끊김으로 잡히니, 측정 중에는 seek하지 않는다.
import type { EngineEvent } from '../shared/contract.ts'
import { listen, now } from './common.ts'

export type StallEvent = Extract<EngineEvent, { type: 'stall' }>

export interface StallWatcher {
  /** 엔진이 일부러 재생을 끊을 때(swap의 src 교체) 끊김 시작을 직접 알린다. 다음 playing에서 끝난다 */
  forceStart(): void
  readonly stalled: boolean
  dispose(): void
}

export function watchStalls(
  video: EventTarget,
  emit: (event: StallEvent) => void,
  clock: () => number = now,
): StallWatcher {
  let hasPlayed = false
  let startedAt: number | null = null

  const start = () => {
    if (startedAt !== null) return
    startedAt = clock()
    emit({ type: 'stall', phase: 'start', at: startedAt })
  }

  const offs = [
    listen(video, 'waiting', () => {
      if (hasPlayed) start()
    }),
    listen(video, 'playing', () => {
      hasPlayed = true
      if (startedAt === null) return
      const at = clock()
      const durationMs = at - startedAt
      startedAt = null
      emit({ type: 'stall', phase: 'end', at, durationMs })
    }),
  ]

  return {
    forceStart: start,
    get stalled() {
      return startedAt !== null
    },
    dispose() {
      for (const off of offs) off()
    },
  }
}
