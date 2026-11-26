import { describe, expect, it } from 'vitest'
import { DroppedFramesReporter, FirstFrameTimer, type FrameCounts, isAutoplayBlocked, playErrorDetail } from './metrics.ts'

describe('FirstFrameTimer', () => {
  function setup() {
    let clock = 0
    const timer = new FirstFrameTimer(() => clock)
    return { timer, at: (ms: number) => (clock = ms) }
  }

  it('기준은 video.play()를 부른 순간(로드·자막 연결 시간은 넣지 않는다)', () => {
    const { timer, at } = setup()
    at(500) // load·자막 연결이 끝난 뒤
    timer.requested()
    at(520)
    timer.played() // 우리 play()가 낸 play 이벤트는 기준을 바꾸지 않는다
    at(700)
    expect(timer.playing()).toBe(200)
    expect(timer.playing()).toBeNull() // 한 번만
  })

  it('자동 재생이 막히면 사용자가 재생을 누른 순간으로 다시 잡는다', () => {
    const { timer, at } = setup()
    at(100)
    timer.requested()
    timer.blocked()
    at(5_000)
    timer.played() // 사용자가 누름
    at(5_150)
    expect(timer.playing()).toBe(150)
  })

  it('기준 시각이 없으면 보내지 않는다', () => {
    const { timer } = setup()
    timer.requested()
    timer.blocked()
    expect(timer.playing()).toBeNull()
  })
})

describe('play() 거부 분류', () => {
  it('NotAllowedError만 자동 재생 차단', () => {
    expect(isAutoplayBlocked(new DOMException('no gesture', 'NotAllowedError'))).toBe(true)
    expect(isAutoplayBlocked(new DOMException('no source', 'NotSupportedError'))).toBe(false)
    expect(isAutoplayBlocked(new DOMException('interrupted', 'AbortError'))).toBe(false)
    expect(isAutoplayBlocked('NotAllowedError')).toBe(false)
  })

  it('오류 내용은 이름과 메시지를 남긴다', () => {
    expect(playErrorDetail(new DOMException('no source', 'NotSupportedError'))).toBe('play(): NotSupportedError: no source')
    expect(playErrorDetail('x')).toBe('play(): x')
  })
})

describe('DroppedFramesReporter', () => {
  function setup() {
    let counts: FrameCounts | null = { dropped: 0, total: 100 }
    const sent: FrameCounts[] = []
    const reporter = new DroppedFramesReporter(
      () => counts,
      (value) => sent.push(value),
    )
    return { reporter, sent, set: (value: FrameCounts | null) => (counts = value) }
  }

  it('주기 보고는 떨어진 수가 바뀔 때만', () => {
    const { reporter, sent, set } = setup()
    reporter.tick()
    set({ dropped: 0, total: 300 })
    reporter.tick()
    set({ dropped: 2, total: 400 })
    reporter.tick()
    expect(sent).toEqual([
      { dropped: 0, total: 100 },
      { dropped: 2, total: 400 },
    ])
  })

  it('ended·pagehide는 떨어진 수가 같아도 최종 total을 한 번 보낸다', () => {
    const { reporter, sent, set } = setup()
    reporter.tick()
    set({ dropped: 0, total: 360 })
    reporter.final() // ended
    reporter.final() // pagehide: 같은 값은 다시 보내지 않는다
    expect(sent).toEqual([
      { dropped: 0, total: 100 },
      { dropped: 0, total: 360 },
    ])
  })

  it('읽을 수 없으면 보내지 않는다', () => {
    const { reporter, sent, set } = setup()
    set(null)
    reporter.tick()
    reporter.final()
    expect(sent).toEqual([])
  })
})
