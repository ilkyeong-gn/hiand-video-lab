// L2 player 소유. 재생 방식 4종을 같은 인터페이스(PlaybackEngine)로 만든다.
import type { EngineKind, PlaybackEngine } from '../shared/contract.ts'
import type { EngineOptions } from './common.ts'
import { createHlsJsEngine } from './hlsjs.ts'
import { createHlsJsMmsEngine } from './hlsjs-mms.ts'
import { createNativeEngine } from './native.ts'
import { createSwapEngine } from './swap.ts'

export type { EngineOptions } from './common.ts'

export function createEngine(kind: EngineKind, options: EngineOptions = {}): PlaybackEngine {
  switch (kind) {
    case 'native':
      return createNativeEngine()
    case 'hlsjs':
      return createHlsJsEngine(options)
    case 'hlsjs-mms':
      return createHlsJsMmsEngine(options)
    case 'swap':
      return createSwapEngine()
  }
}
