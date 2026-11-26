// L2 player 소유. 선택값 저장(localStorage). 읽고 쓰는 곳은 모두 try/catch로 감싸고, 실패하면 기본값으로 돌아간다.
import type { LevelChoice, ServiceLanguage } from '../shared/contract.ts'
import { parseLanguage, parseQuality, type QualityParam } from './params.ts'

export { parseQuality } from './params.ts'

export function readStored(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function writeStored(key: string, value: string): boolean {
  try {
    globalThis.localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

/** ServiceLanguage | 'off' 저장값. 'off'면 null, 없거나 모르는 값이면 undefined */
export function parseStoredLanguage(value: string | null): ServiceLanguage | null | undefined {
  return parseLanguage(value)
}

export interface InitialQuality {
  choice: LevelChoice
  from: 'query' | 'saved' | 'default'
}

/**
 * 처음 화질. 쿼리 quality=saved(기본)일 때만 localStorage를 읽는다(E7).
 * ABR 실험 링크는 quality=auto를 명시해 저장값이 섞이지 않게 한다(CONTRACT.md 7절).
 */
export function initialQuality(param: QualityParam | undefined, readSaved: () => string | null): InitialQuality {
  if (param !== undefined && param !== 'saved') return { choice: param, from: 'query' }
  const saved = parseQuality(readSaved())
  return saved === null ? { choice: 'auto', from: 'default' } : { choice: saved, from: 'saved' }
}
