import { describe, expect, it } from 'vitest'
import { autoHref, buildSteps, parseAutoOptions, stepHref } from './auto.ts'
import { formatActions, parseActions, parseAutopilot } from './autopilot.ts'

describe('parseActions', () => {
  it('시각·화질·모드를 읽고 시각 순으로 둔다', () => {
    expect(parseActions('35:1080:i,15:720,75:auto')).toEqual([
      { at: 15, choice: 720, mode: 'smooth' },
      { at: 35, choice: 1080, mode: 'immediate' },
      { at: 75, choice: 'auto', mode: 'smooth' },
    ])
  })
  it('잘못된 조각은 버린다', () => {
    expect(parseActions('x:720,10:999,-1:720,:720,20:')).toEqual([])
    expect(parseActions(null)).toEqual([])
  })
  it('formatActions는 되돌린다', () => {
    const text = '15:720,35:1080:i,75:auto'
    expect(formatActions(parseActions(text))).toBe(text)
  })
})

describe('parseAutopilot', () => {
  const origin = 'http://127.0.0.1:8080'
  it('dur와 같은 출처 next를 읽는다', () => {
    const plan = parseAutopilot(new URLSearchParams('dur=90&next=%2Fauto.html%3Fi%3D2'), origin)
    expect(plan.dur).toBe(90)
    expect(plan.next).toBe('http://127.0.0.1:8080/auto.html?i=2')
  })
  it('다른 출처 next와 잘못된 dur는 버린다', () => {
    const plan = parseAutopilot(new URLSearchParams('dur=0&next=https%3A%2F%2Fexample.com%2F'), origin)
    expect(plan.dur).toBeNull()
    expect(plan.next).toBeNull()
  })
})

describe('buildSteps', () => {
  it('suite 순서대로, 엔진으로 거르고, 반복마다 run이 다르다', () => {
    const steps = buildSteps({ suite: ['E3', 'E4'], engines: ['hlsjs'], reps: 2, dur: 90, tag: 'sim' })
    // E3 hlsjs 3조건 + E4 hlsjs 4조건(native·custom·hls·frame), 각 2회
    expect(steps).toHaveLength(14)
    expect(steps[0]!.label.startsWith('E3')).toBe(true)
    const runs = steps.map((s) => new URLSearchParams(s.href.split('?')[1]).get('run'))
    expect(new Set(runs).size).toBe(14)
    expect(steps.every((s) => s.href.includes('dur=90'))).toBe(true)
    expect(new URLSearchParams(steps[0]!.href.split('?')[1]).get('actions')).toBe('15:720,30:1080:i,45:480,60:720:i,75:auto')
  })
  it('E7은 넣지 않고, ABR 실험은 actions가 없다', () => {
    const steps = buildSteps({ suite: ['E7', 'E5'], engines: ['native'], reps: 1, dur: 60, tag: 't' })
    expect(steps).toHaveLength(4)
    expect(steps.every((s) => !s.href.includes('actions='))).toBe(true)
    expect(steps.every((s) => s.href.includes('quality=auto'))).toBe(true)
  })
  it('stepHref는 다음 자동 진행 주소를 next로 단다', () => {
    const query = new URLSearchParams('suite=E3&engines=hlsjs&reps=1')
    const opts = parseAutoOptions(query)
    const [first] = buildSteps(opts)
    const href = stepHref(first!, autoHref(query, 1))
    const next = new URLSearchParams(href.split('?')[1]).get('next')
    expect(next).toBe('./auto.html?suite=E3&engines=hlsjs&reps=1&i=1')
  })
  it('subs로 자막 방식을 거른다', () => {
    const steps = buildSteps({ suite: ['E2b', 'E4'], engines: ['swap'], reps: 1, dur: 60, tag: 't', subs: ['custom', 'frame'] })
    // E2b swap custom 1 + E4 swap custom·frame 2
    expect(steps.map((s) => s.label.split(' · ')[0])).toEqual(['E2b', 'E4', 'E4'])
    expect(steps.every((s) => /subs=(custom|frame)/.test(s.href) || !s.href.includes('subs='))).toBe(true)
  })
})
