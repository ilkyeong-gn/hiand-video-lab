import { afterEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEYS } from '../shared/contract.ts'
import { initialQuality, parseQuality, parseStoredLanguage, readStored, writeStored } from './storage.ts'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('storage', () => {
  it('저장한 값을 다음에 읽는다', () => {
    expect(writeStored(STORAGE_KEYS.quality, '720')).toBe(true)
    expect(parseQuality(readStored(STORAGE_KEYS.quality))).toBe(720)
  })

  it('localStorage가 던져도 죽지 않고 기본값으로 돌아간다', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(readStored(STORAGE_KEYS.quality)).toBeNull()
    expect(writeStored(STORAGE_KEYS.quality, 'auto')).toBe(false)
  })

  it('parseQuality: auto와 계약의 높이만', () => {
    expect(parseQuality('auto')).toBe('auto')
    expect(parseQuality('1080')).toBe(1080)
    expect(parseQuality('240')).toBeNull()
    expect(parseQuality('')).toBeNull()
    expect(parseQuality(null)).toBeNull()
  })

  it('initialQuality: quality=saved(기본)일 때만 저장값을 읽는다', () => {
    let reads = 0
    const saved720 = () => {
      reads++
      return '720'
    }
    expect(initialQuality('saved', saved720)).toEqual({ choice: 720, from: 'saved' })
    expect(initialQuality(undefined, saved720)).toEqual({ choice: 720, from: 'saved' })
    expect(reads).toBe(2)
    expect(initialQuality('auto', saved720)).toEqual({ choice: 'auto', from: 'query' })
    expect(initialQuality(480, saved720)).toEqual({ choice: 480, from: 'query' })
    expect(reads).toBe(2)
    expect(initialQuality('saved', () => null)).toEqual({ choice: 'auto', from: 'default' })
    expect(initialQuality('saved', () => 'garbage')).toEqual({ choice: 'auto', from: 'default' })
  })

  it('parseStoredLanguage: off는 null, 모르는 값은 undefined', () => {
    expect(parseStoredLanguage('ZH_HANT')).toBe('ZH_HANT')
    expect(parseStoredLanguage('off')).toBeNull()
    expect(parseStoredLanguage('klingon')).toBeUndefined()
    expect(parseStoredLanguage(null)).toBeUndefined()
  })
})
