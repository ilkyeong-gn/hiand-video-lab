import { describe, expect, it } from 'vitest'
import { FakeVideo } from './fake-video.ts'
import { type StallEvent, watchStalls } from './stall.ts'

function setup() {
  const video = new FakeVideo()
  const events: StallEvent[] = []
  let clock = 0
  const watcher = watchStalls(video, (event) => events.push(event), () => clock)
  const play = () => {
    video.paused = false
    video.fire('playing')
  }
  return { video, events, watcher, play, tick: (ms: number) => (clock += ms) }
}

describe('watchStalls', () => {
  it('첫 playing 전의 waiting(시작 지연)은 끊김으로 세지 않는다', () => {
    const { video, events, play } = setup()
    video.paused = false
    video.fire('waiting')
    play()
    expect(events).toEqual([])
  })

  it('재생 중 waiting → playing 을 start/end와 걸린 시간으로 낸다', () => {
    const { video, events, play, tick } = setup()
    play()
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

  it('멈춘 상태의 waiting(멈춘 채 seek 등)은 끊김이 아니다', () => {
    const { video, events, play } = setup()
    play()
    video.paused = true
    video.fire('pause')
    video.fire('waiting')
    expect(events).toEqual([])
  })

  it('끊긴 중에 멈추면 그 순간 닫고, 멈춘 시간은 넣지 않는다', () => {
    const { video, events, play, tick } = setup()
    play()
    video.fire('waiting')
    tick(400)
    video.paused = true
    video.fire('pause')
    tick(10_000) // 멈춘 시간
    play()
    expect(events).toEqual([
      { type: 'stall', phase: 'start', at: 0 },
      { type: 'stall', phase: 'end', at: 400, durationMs: 400 },
    ])
  })

  it.each(['ended', 'error'])('끊긴 중 %s 이면 닫는다', (type) => {
    const { video, events, watcher, play, tick } = setup()
    play()
    video.fire('waiting')
    tick(300)
    video.fire(type)
    expect(watcher.stalled).toBe(false)
    expect(events[1]).toMatchObject({ phase: 'end', durationMs: 300 })
  })

  it('forceStart는 다음 playing에서 끝나고, src 교체의 pause로는 닫히지 않는다', () => {
    const { video, events, watcher, play, tick } = setup()
    play()
    watcher.forceStart()
    expect(watcher.stalled).toBe(true)
    video.paused = true
    video.fire('pause') // src 교체가 paused를 켠다
    expect(watcher.stalled).toBe(true)
    tick(300)
    play()
    expect(watcher.stalled).toBe(false)
    expect(events.map((event) => event.phase)).toEqual(['start', 'end'])
    expect(events[1]).toMatchObject({ durationMs: 300 })
  })

  it('close는 진행 중인 끊김을 지금 닫는다(재생을 되살리지 못함)', () => {
    const { events, watcher, tick } = setup()
    watcher.forceStart()
    tick(120)
    watcher.close()
    watcher.close() // 두 번째는 아무것도 안 한다
    expect(events).toEqual([
      { type: 'stall', phase: 'start', at: 0 },
      { type: 'stall', phase: 'end', at: 120, durationMs: 120 },
    ])
  })

  it('dispose 뒤에는 듣지 않는다', () => {
    const { video, events, watcher, play } = setup()
    play()
    watcher.dispose()
    video.fire('waiting')
    expect(events).toEqual([])
  })
})
