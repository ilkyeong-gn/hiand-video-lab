import { describe, expect, it, vi } from 'vitest'
import type { EngineEvent, PlaybackSource } from '../shared/contract.ts'
import { FakeVideo, SEED_MASTER } from './fake-video.ts'
import { createSwapEngine } from './swap.ts'

const SOURCE: PlaybackSource = {
  master: '/media/pattern/ladder-4/fmp4/master.m3u8',
  variants: {
    1080: '/media/pattern/ladder-4/fmp4/master-1080p.m3u8',
    720: '/media/pattern/ladder-4/fmp4/master-720p.m3u8',
    480: '/media/pattern/ladder-4/fmp4/master-480p.m3u8',
    360: '/media/pattern/ladder-4/fmp4/master-360p.m3u8',
  },
}

async function setup(source: PlaybackSource = SOURCE) {
  const engine = createSwapEngine(async () => SEED_MASTER)
  const video = new FakeVideo()
  const events: EngineEvent[] = []
  engine.on((event) => events.push(event))
  return { engine, video, events, load: () => engine.load(video.asVideo(), source) }
}

describe('swap engine', () => {
  it('seeked가 8초 안에 오지 않으면 복원을 끝내고 오류를 남긴다(영구 정지 방지)', async () => {
    vi.useFakeTimers()
    try {
      const { engine, video, events, load } = await setup()
      await load()
      video.fire('playing')
      video.paused = false
      video.currentTime = 5
      engine.setLevel(1080)
      video.videoHeight = 1080
      video.fire('loadedmetadata')
      events.length = 0
      vi.advanceTimersByTime(8_000)
      expect(events).toMatchObject([
        { type: 'error', fatal: false, detail: 'swap seek timeout after 8000ms' },
        { type: 'levelSwitched', height: 1080, auto: false },
      ])
      // 끝난 뒤에는 다음 교체가 새로 시작된다
      engine.setLevel('auto')
      expect(video.src).toBe(SOURCE.master)
    } finally {
      vi.useRealTimers()
    }
  })


  it('load: auto는 master, levels는 variants와 BANDWIDTH', async () => {
    const { engine, video, load } = await setup()
    await load()
    expect(video.src).toBe(SOURCE.master)
    expect(engine.currentChoice()).toBe('auto')
    expect(engine.levels()).toEqual([
      { index: 0, height: 1080, bitrate: 6135114 },
      { index: 1, height: 720, bitrate: 3135110 },
      { index: 2, height: 480, bitrate: 1335102 },
      { index: 3, height: 360, bitrate: 834901 },
    ])
  })

  it('재생 중 바꾸면 위치·재생 상태를 저장했다가 loadedmetadata에서 위치를 옮기고 곧바로 재생한다(iOS 교착 방지)', async () => {
    const { engine, video, events, load } = await setup()
    await load()
    video.fire('playing')
    video.paused = false
    video.currentTime = 3.2
    events.length = 0

    engine.setLevel(720)
    expect(video.src).toBe(SOURCE.variants![720])
    expect(engine.currentChoice()).toBe(720)
    expect(events).toMatchObject([{ type: 'stall', phase: 'start' }])

    video.videoHeight = 720
    video.fire('resize') // 되살리는 중의 resize는 바로 알리지 않는다
    expect(video.playCalls).toBe(0) // src만 바꾼 때는 아직 재생하지 않는다(0초 프레임이 뜨지 않게)
    video.fire('loadedmetadata')
    expect(video.currentTime).toBe(3.2) // 위치를 먼저 옮기고
    expect(video.playCalls).toBe(1) // 곧바로 재생한다. iOS는 play가 있어야 세그먼트를 받아 seeked에 이른다
    expect(events).toHaveLength(1)

    video.fire('seeked')
    expect(video.playCalls).toBe(1) // seeked에서 다시 부르지 않는다
    expect(events[1]).toMatchObject({ type: 'levelSwitched', height: 720, auto: false })
    video.fire('playing')
    expect(events[2]).toMatchObject({ type: 'stall', phase: 'end' })
  })

  it('멈춘 상태에서 바꾸면 끊김을 세지 않고 재생하지 않는다', async () => {
    const { engine, video, events, load } = await setup()
    await load()
    video.currentTime = 5
    engine.setLevel(480)
    video.videoHeight = 480
    video.fire('loadedmetadata')
    video.fire('seeked')
    expect(video.playCalls).toBe(0)
    expect(video.currentTime).toBe(5)
    expect(events).toEqual([expect.objectContaining({ type: 'levelSwitched', height: 480 })])
  })

  it('바꾸는 중에 또 눌러도 처음 위치를 쓴다', async () => {
    const { engine, video, load } = await setup()
    await load()
    video.paused = false
    video.currentTime = 7.5
    engine.setLevel(720)
    engine.setLevel(360) // 새 src라 currentTime은 0
    video.fire('loadedmetadata')
    expect(video.src).toBe(SOURCE.variants![360])
    expect(video.currentTime).toBe(7.5)
  })

  it('auto로 돌아가면 master를 쓰고, auto의 resize는 levelSwitched(auto)로 낸다', async () => {
    const { engine, video, events, load } = await setup()
    await load()
    engine.setLevel(720)
    video.fire('loadedmetadata')
    engine.setLevel('auto')
    expect(video.src).toBe(SOURCE.master)
    video.fire('loadedmetadata')
    events.length = 0
    video.videoHeight = 1080
    video.fire('resize')
    expect(events).toEqual([expect.objectContaining({ type: 'levelSwitched', height: 1080, auto: true })])
  })

  it('load 전에 고르면 그 화질의 재생목록으로 시작한다', async () => {
    const { engine, video, load } = await setup()
    engine.setLevel(480)
    await load()
    expect(video.src).toBe(SOURCE.variants![480])
    expect(engine.currentChoice()).toBe(480)
  })

  it('없는 화질은 바꾸지 않고 non-fatal error를 낸다', async () => {
    const { engine, video, events, load } = await setup({ master: SOURCE.master, variants: { 1080: 'a', 720: 'b' } })
    await load()
    engine.setLevel(360)
    expect(video.src).toBe(SOURCE.master)
    expect(engine.currentChoice()).toBe('auto')
    expect(engine.levels().map((level) => level.height)).toEqual([1080, 720])
    expect(events).toEqual([expect.objectContaining({ type: 'error', fatal: false })])
  })

  it('되살릴 때 프레임 크기가 아직 0이면 알리지 않고, 크기가 정해진 resize에서 한 번 알린다', async () => {
    const { engine, video, events, load } = await setup()
    await load()
    video.currentTime = 2
    engine.setLevel(720)
    video.videoHeight = 0
    video.fire('loadedmetadata')
    video.fire('seeked')
    expect(events).toEqual([])
    video.videoHeight = 720
    video.fire('resize')
    video.fire('resize')
    expect(events).toEqual([expect.objectContaining({ type: 'levelSwitched', height: 720, auto: false })])
  })

  it('교체 중 오류가 나면 저장한 위치·재생 상태·끊김을 버린다', async () => {
    const { engine, video, events, load } = await setup()
    await load()
    video.fire('playing')
    video.paused = false
    video.currentTime = 6
    engine.setLevel(720)
    video.fire('error')
    expect(events.map((event) => event.type)).toEqual(['stall', 'stall', 'error'])
    expect(events[1]).toMatchObject({ phase: 'end' })

    // 오류 뒤에는 resize가 다시 알려지고, 다음 교체는 그때의 위치를 쓴다
    events.length = 0
    video.videoHeight = 720
    video.fire('resize')
    expect(events).toEqual([expect.objectContaining({ type: 'levelSwitched', height: 720 })])
    video.currentTime = 1.5
    engine.setLevel(480)
    video.fire('loadedmetadata')
    expect(video.currentTime).toBe(1.5)
  })

  it('교체 뒤 play가 거부되면 끊김을 닫고 non-fatal error를 낸다', async () => {
    const { engine, video, events, load } = await setup()
    await load()
    video.fire('playing')
    video.paused = false
    video.currentTime = 4
    video.videoHeight = 720
    engine.setLevel(720)
    video.rejectNextPlay = new DOMException('no gesture', 'NotAllowedError')
    video.fire('loadedmetadata')
    video.fire('seeked')
    await Promise.resolve()
    await Promise.resolve()
    expect(events.map((event) => `${event.type}${'phase' in event ? `:${event.phase}` : ''}`)).toEqual([
      'stall:start',
      'levelSwitched',
      'stall:end',
      'error',
    ])
    expect(events[3]).toMatchObject({ fatal: false, detail: expect.stringContaining('NotAllowedError') })
  })
})
