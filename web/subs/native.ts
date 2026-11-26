// L3 subs-hud. subs=native: <track kind="subtitles">를 언어마다 붙이고 고른 언어만 'showing'.
// 그리기는 브라우저 기본 렌더러가 한다(모양은 ::cue 정도만 바꿀 수 있다).
import type { CueEvent, PlaybackEngine, ServiceLanguage, SubtitleRenderer, SubtitleTrackSource } from '../shared/contract'
import { TrackSet } from './tracks'

export function createNativeRenderer(): SubtitleRenderer {
  const set = new TrackSet('showing')
  return {
    kind: 'native',
    async attach(video: HTMLVideoElement, _overlay: HTMLElement, tracks: SubtitleTrackSource[], _engine?: PlaybackEngine) {
      set.attach(video, tracks)
    },
    select: (language: ServiceLanguage | null) => set.select(language),
    on: (listener: (event: CueEvent) => void) => set.events.on(listener),
    destroy: () => set.destroy(),
  }
}
