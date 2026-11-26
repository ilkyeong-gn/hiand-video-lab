// L2 player 소유. hls.js + ManagedMediaSource. iOS 17.1 이상 WKWebView 대상.
// ManagedMediaSource가 없으면(iOS 17.1 미만, Chromium) 일반 MediaSource로 몰래 넘어가지 않고 error를 내고 끝낸다.
import type { PlaybackEngine } from '../shared/contract.ts'
import type { EngineOptions } from './common.ts'
import { createHlsJsEngine } from './hlsjs.ts'

export function managedMediaSourceSupported(): boolean {
  return typeof (globalThis as { ManagedMediaSource?: unknown }).ManagedMediaSource === 'function'
}

export function createHlsJsMmsEngine(options: EngineOptions = {}): PlaybackEngine {
  return createHlsJsEngine(options, {
    kind: 'hlsjs-mms',
    preferManagedMediaSource: true,
    preflight(video) {
      if (!managedMediaSourceSupported()) return 'ManagedMediaSource is not supported (iOS 17.1+ needed)'
      // AirPlay용 대체 소스가 없으면 ManagedMediaSource가 열리지 않는다.
      video.disableRemotePlayback = true
      return null
    },
  })
}
