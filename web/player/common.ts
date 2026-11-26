// L2 player 소유. 엔진들이 함께 쓰는 작은 도구.
import type { EngineEvent, Height } from '../shared/contract.ts'

export type EngineListener = (event: EngineEvent) => void

/** 엔진 옵션. 쿼리에서 lab.ts가 채운다 */
export interface EngineOptions {
  /** hls.js capLevelToPlayerSize. 쿼리 cap=1일 때만 켠다 */
  capLevelToPlayerSize?: boolean
  /** hls.js CMCD. sessionId는 비콘의 session과 같은 값 */
  cmcd?: { sessionId: string; contentId?: string }
}

export const HEIGHTS: readonly Height[] = [1080, 720, 480, 360]

export function isHeight(value: number): value is Height {
  return (HEIGHTS as readonly number[]).includes(value)
}

export const now = (): number => performance.now()

export class Emitter {
  private readonly listeners = new Set<EngineListener>()

  on(listener: EngineListener): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  emit(event: EngineEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch (err) {
        console.error('[player] listener failed', err)
      }
    }
  }

  clear(): void {
    this.listeners.clear()
  }
}

/** addEventListener를 걸고 떼는 함수를 돌려준다 */
export function listen(target: EventTarget, type: string, handler: (event: Event) => void): () => void {
  target.addEventListener(type, handler)
  return () => target.removeEventListener(type, handler)
}

export function mediaErrorEvent(video: Pick<HTMLVideoElement, 'error'>): EngineEvent {
  const err = video.error
  return {
    type: 'error',
    fatal: true,
    detail: err ? `MediaError ${err.code}${err.message ? `: ${err.message}` : ''}` : 'MediaError',
    at: now(),
  }
}

export function errorDetail(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err)
}
