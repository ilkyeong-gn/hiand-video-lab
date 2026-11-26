import { describe, expect, it } from 'vitest'
import type { EngineEvent, EngineKind } from '../shared/contract.ts'
import { FakeVideo } from './fake-video.ts'
import { createEngine } from './index.ts'

describe('createEngine', () => {
  it.each<EngineKind>(['native', 'hlsjs', 'hlsjs-mms', 'swap'])('%s 엔진을 만든다', (kind) => {
    const engine = createEngine(kind)
    expect(engine.kind).toBe(kind)
    expect(engine.currentChoice()).toBe('auto')
    expect(engine.levels()).toEqual([])
  })

  it('hlsInstance는 hls.js 엔진에만 있다', () => {
    expect(createEngine('hlsjs').hlsInstance).toBeTypeOf('function')
    expect(createEngine('hlsjs-mms').hlsInstance).toBeTypeOf('function')
    expect(createEngine('native').hlsInstance).toBeUndefined()
    expect(createEngine('swap').hlsInstance).toBeUndefined()
  })

  it('native: src = master, resize의 videoHeight를 levelSwitched(auto)로 낸다', async () => {
    const engine = createEngine('native')
    const video = new FakeVideo()
    const events: EngineEvent[] = []
    engine.on((event) => events.push(event))
    await engine.load(video.asVideo(), { master: '/m.m3u8' })
    expect(video.src).toBe('/m.m3u8')
    video.videoHeight = 720
    video.fire('resize')
    video.fire('resize') // 같은 높이는 다시 내지 않는다
    engine.setLevel(1080) // 고정할 수 없다
    expect(engine.currentChoice()).toBe('auto')
    expect(events).toEqual([expect.objectContaining({ type: 'levelSwitched', height: 720, auto: true })])
  })

  it('hlsjs-mms: ManagedMediaSource가 없으면 fatal error를 내고 끝낸다', async () => {
    const engine = createEngine('hlsjs-mms')
    const events: EngineEvent[] = []
    engine.on((event) => events.push(event))
    await engine.load(document.createElement('video'), { master: '/m.m3u8' })
    expect(events).toEqual([
      expect.objectContaining({ type: 'error', fatal: true, detail: expect.stringContaining('ManagedMediaSource') }),
    ])
    expect(engine.hlsInstance?.()).toBeUndefined()
  })

  it('hlsjs: load 전에 고른 화질은 currentChoice에 남는다(MANIFEST_PARSED에서 적용)', () => {
    const engine = createEngine('hlsjs')
    engine.setLevel(720, 'immediate')
    expect(engine.currentChoice()).toBe(720)
  })

  it('on이 돌려준 함수로 듣기를 끊는다', async () => {
    const engine = createEngine('native')
    const video = new FakeVideo()
    const events: EngineEvent[] = []
    const off = engine.on((event) => events.push(event))
    await engine.load(video.asVideo(), { master: '/m.m3u8' })
    off()
    video.videoHeight = 360
    video.fire('resize')
    expect(events).toEqual([])
  })
})
