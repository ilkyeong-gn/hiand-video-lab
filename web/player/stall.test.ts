import { describe, expect, it } from 'vitest'
import { FakeVideo } from './fake-video.ts'
import { type StallEvent, watchStalls } from './stall.ts'

function setup() {
  const video = new FakeVideo()
  const events: StallEvent[] = []
  let clock = 0
  const watcher = watchStalls(video, (event) => events.push(event), () => clock)
  return { video, events, watcher, tick: (ms: number) => (clock += ms) }
}

describe('watchStalls', () => {
  it('첫 playing 전의 waiting(시작 지연)은 끊김으로 세지 않는다', () => {
    const { video, events } = setup()
    video.fire('waiting')
    video.fire('playing')
    expect(events).toEqual([])
  })

  it('재생 중 waiting → playing 을 start/end와 걸린 시간으로 낸다', () => {
    const { video, events, tick } = setup()
    video.fire('playing')
    tick(1000)
    video.fire('waiting')
    tick(250)
    video.fire('waiting') // 끊긴 동안 또 와도 한 번만 센다
    tick(500)
    video.fire('playing')
    expect(events).toEqual([
      { type: 'stall', phase: 'start', at: 1000 },
      { type: 'stall', phase: 'end', at: 1750, durationMs: 750 },
    ])
  })

  it('forceStart는 다음 playing에서 끝난다(swap의 src 교체)', () => {
    const { video, events, watcher, tick } = setup()
    watcher.forceStart()
    expect(watcher.stalled).toBe(true)
    tick(300)
    video.fire('playing')
    expect(watcher.stalled).toBe(false)
    expect(events.map((event) => event.phase)).toEqual(['start', 'end'])
    expect(events[1]).toMatchObject({ durationMs: 300 })
  })

  it('dispose 뒤에는 듣지 않는다', () => {
    const { video, events, watcher } = setup()
    video.fire('playing')
    watcher.dispose()
    video.fire('waiting')
    expect(events).toEqual([])
  })
})
