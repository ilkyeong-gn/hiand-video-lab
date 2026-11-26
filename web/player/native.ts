// L2 player 소유. 브라우저 기본 HLS(iOS WKWebView·Safari). 화질은 자동만 된다.
// 엔진이 화질을 알려 주지 않으니 실제 화질은 videoHeight와 resize 이벤트로 읽는다.
import type { LevelChoice, PlaybackEngine } from '../shared/contract.ts'
import { Emitter, listen, mediaErrorEvent, now } from './common.ts'
import { type StallWatcher, watchStalls } from './stall.ts'

export function createNativeEngine(): PlaybackEngine {
  const emitter = new Emitter()
  let video: HTMLVideoElement | null = null
  let stalls: StallWatcher | null = null
  let offs: (() => void)[] = []
  let lastHeight = 0

  return {
    kind: 'native',

    async load(target, source) {
      video = target
      stalls = watchStalls(target, (event) => emitter.emit(event))
      offs = [
        listen(target, 'resize', () => {
          const height = target.videoHeight
          if (!height || height === lastHeight) return
          lastHeight = height
          emitter.emit({ type: 'levelSwitched', height, auto: true, at: now() })
        }),
        listen(target, 'error', () => emitter.emit(mediaErrorEvent(target))),
      ]
      target.src = source.master
    },

    levels: () => [],
    currentChoice: (): LevelChoice => 'auto',
    setLevel() {
      // 고정할 수 없다. 메뉴는 levels()가 비어 있어 숨는다.
    },
    on: (listener) => emitter.on(listener),

    destroy() {
      for (const off of offs) off()
      stalls?.dispose()
      if (video) {
        video.removeAttribute('src')
        video.load()
      }
      emitter.clear()
    },
  }
}
