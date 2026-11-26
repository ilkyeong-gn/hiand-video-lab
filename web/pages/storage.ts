// L2 player 소유. 선택값 저장(localStorage). 읽고 쓰는 곳은 모두 try/catch로 감싸고, 실패하면 기본값으로 돌아간다.
import type { LevelChoice, ServiceLanguage } from '../shared/contract.ts'
import { isHeight } from '../player/common.ts'
import { parseLanguage } from './params.ts'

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

/** 'auto' | '1080' | '720' … 를 LevelChoice로. 모르는 값은 null */
export function parseQuality(value: string | null): LevelChoice | null {
  if (value === 'auto') return 'auto'
  const height = Number(value)
  return value !== null && isHeight(height) ? height : null
}

/** ServiceLanguage | 'off' 저장값. 'off'면 null, 없거나 모르는 값이면 undefined */
export function parseStoredLanguage(value: string | null): ServiceLanguage | null | undefined {
  return parseLanguage(value)
}
