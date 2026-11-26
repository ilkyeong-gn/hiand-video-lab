import { describe, expect, it } from 'vitest'
import { loadL3 } from './l3.ts'

describe('loadL3', () => {
  // L3가 머지되기 전후 모두 통과해야 한다: 있으면 함수, 없으면 undefined이고 missing에 이름이 남는다.
  it('없는 모듈·이름은 던지지 않고 꺼진 기능으로 알린다', async () => {
    const l3 = await loadL3()
    for (const name of ['createRenderer', 'createHud', 'createBeacon'] as const) {
      const value = l3[name]
      if (value === undefined) expect(l3.missing).toContain(`${name} 없음`)
      else expect(value).toBeTypeOf('function')
    }
  })
})
