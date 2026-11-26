// L2 player 소유. EngineEvent·CueEvent를 BeaconEvent로 바꾼다(HUD와 비콘에 같은 것을 넘긴다).
import type { BeaconBase, BeaconEvent, CueEvent, EngineEvent, EngineKind, SubsKind } from '../shared/contract.ts'

/** performance.now() 값을 Date.now() 기준 시각으로 */
export function epochMs(at: number, timeOrigin: number = performance.timeOrigin): number {
  return Math.round(timeOrigin + at)
}

/** native·swap은 기본 플레이어라 화질을 videoHeight로만 안다 */
export function levelReporter(kind: EngineKind): 'engine' | 'videoHeight' {
  return kind === 'native' || kind === 'swap' ? 'videoHeight' : 'engine'
}

export function engineEventToBeacon(event: EngineEvent, base: BeaconBase, kind: EngineKind): BeaconEvent {
  switch (event.type) {
    case 'levelSwitched':
      return {
        ...base,
        type: 'levelSwitched',
        height: event.height,
        auto: event.auto,
        reportedBy: levelReporter(kind),
      }
    case 'stall':
      return {
        ...base,
        type: 'stall',
        phase: event.phase,
        ...(event.durationMs === undefined ? {} : { durationMs: Math.round(event.durationMs) }),
      }
    case 'error':
      return { ...base, type: 'error', fatal: event.fatal, detail: event.detail }
  }
}

/** 자막 어긋남 = 큐가 나온(숨은) 순간의 mediaTime − 큐 시작 시각 */
export function cueEventToBeacon(event: CueEvent, base: BeaconBase, renderer: SubsKind): BeaconEvent {
  return {
    ...base,
    mediaTime: event.mediaTime,
    type: 'cue',
    phase: event.type === 'cueShown' ? 'shown' : 'hidden',
    cueId: event.cueId,
    scheduledStart: event.scheduledStart,
    offsetMs: Math.round((event.mediaTime - event.scheduledStart) * 1000),
    renderer,
  }
}
