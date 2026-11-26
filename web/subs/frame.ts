// L5 subclock. subs=frame: custom처럼 숨김 트랙(track.mode='hidden')의 큐를 overlay 위에 DOM으로 그리되,
// cuechange 대신 프레임 시계로 그린다. iOS WKWebView는 cuechange를 timeupdate 주기(약 250ms)에 맞춰 보내서
// custom 자막이 최대 250ms 늦게 뜨는지, 프레임마다 track.cues에서 직접 고르면 줄어드는지 비교하려는 것이다.
//
// 시계: video.requestVideoFrameCallback이 있으면 콜백의 metadata.mediaTime(화면에 올라간 프레임의 미디어 시각),
// 없으면 requestAnimationFrame 안의 video.currentTime. 일시정지·끝·숨김 탭·소스 교체(emptied)면 루프를 멈추고
// play·playing에서 다시 건다. 시각이 유한수가 아닌 프레임은 건너뛴다.
// 트랙 붙이기·언어 고르기·모드 지키기는 TrackSet, 이벤트 규칙(재진입·탐색·emptied·언어 전환)은 CueTracker와 같다.
import type { CueEvent, PlaybackEngine, ServiceLanguage, SubtitleRenderer, SubtitleTrackSource } from '../shared/contract'
import { CueTracker, Emitter, watchContinuity } from './cue'
import { CUSTOM_BOX_CLASS, renderCues } from './custom'
import { TrackSet } from './tracks'

/** custom.ts의 자막 상자와 같은 모양(같은 자리·같은 클래스)이어야 두 방식을 나란히 비교할 수 있다 */
const BOX_STYLE: Partial<CSSStyleDeclaration> = {
  position: 'absolute',
  left: 'max(4%, env(safe-area-inset-left, 0px))',
  right: 'max(4%, env(safe-area-inset-right, 0px))',
  bottom: 'calc(5% + env(safe-area-inset-bottom, 0px))',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: '0.15em',
  pointerEvents: 'none',
  textAlign: 'center',
  zIndex: '2',
}

/** 시각 t에 보일 큐(startTime <= t < endTime), 시작 순 */
export function pickCues(track: Pick<TextTrack, 'cues'> | null | undefined, t: number): TextTrackCue[] {
  const list = track?.cues
  if (!list) return []
  const picked: TextTrackCue[] = []
  for (let i = 0; i < list.length; i++) {
    const cue = list[i]
    if (cue && cue.startTime <= t && t < cue.endTime) picked.push(cue)
  }
  return picked.sort((a, b) => a.startTime - b.startTime)
}

function sameCues(a: readonly TextTrackCue[], b: readonly TextTrackCue[]): boolean {
  return a.length === b.length && a.every((cue, i) => cue === b[i])
}

/** 다음 프레임에 한 번 부른다. rVFC가 있으면 그 프레임의 mediaTime, 없으면 rAF 때의 currentTime. 돌려받은 함수로 취소 */
function requestFrame(video: HTMLVideoElement, onFrame: (mediaTime: number) => void): () => void {
  if (typeof video.requestVideoFrameCallback === 'function') {
    const id = video.requestVideoFrameCallback((_now, metadata) => onFrame(metadata.mediaTime))
    return () => video.cancelVideoFrameCallback(id)
  }
  const win = video.ownerDocument.defaultView ?? window
  const id = win.requestAnimationFrame(() => onFrame(video.currentTime))
  return () => win.cancelAnimationFrame(id)
}

export function createFrameRenderer(): SubtitleRenderer {
  const events = new Emitter<CueEvent>()
  // 트랙·언어·숨김 모드만 맡긴다. TrackSet 자신의 cuechange 이벤트(set.events)는 쓰지 않는다
  const set = new TrackSet('hidden')
  let video: HTMLVideoElement | null = null
  let box: HTMLElement | null = null
  let tracker = new CueTracker()
  let drawn: TextTrackCue[] = []
  let drawnLang: ServiceLanguage | null = null
  let cancelFrame: (() => void) | null = null
  let cleanups: Array<() => void> = []

  /** 고른 언어의 트랙. 없거나 꺼져 있으면 null */
  const selectedTrack = (): TextTrack | null => {
    const lang = set.selected
    const el = lang ? set.trackElements.get(lang) : undefined
    return el && el.track.mode !== 'disabled' ? el.track : null
  }

  /** 큐 목록을 그린다. 바뀌었을 때만 DOM을 고친다 */
  const paint = (cues: TextTrackCue[], lang: ServiceLanguage | null): TextTrackCue[] => {
    if (!sameCues(cues, drawn) || lang !== drawnLang) {
      drawn = cues
      drawnLang = lang
      if (box) renderCues(box, cues, lang)
    }
    return drawn
  }

  /** 시각 t에 보일 큐를 그린다 */
  const draw = (t: number): TextTrackCue[] => {
    const track = selectedTrack()
    return paint(pickCues(track, t), track ? set.selected : null)
  }

  /** 연속 재생 중 한 프레임: 그리고, 새로 시작한 큐만 CueEvent로 낸다 */
  const tick = (t: number) => tracker.update(draw(t), t, performance.now(), events.emit)

  /** 불연속 뒤(탐색·소스 교체·언어 고르기·붙이기): 그리고, 이벤트 없이 큐 상태만 맞춘다 */
  const resync = () => {
    if (!video) return
    const t = video.currentTime
    if (Number.isFinite(t)) tracker.resync(draw(t), t)
  }

  /**
   * 루프 밖에서 다시 맞출 때(VTT 도착·숨김 탭에서 복귀). 탐색·소스 교체 중이면 건드리지 않는다:
   * 그 끝의 seeked·loadeddata·playing에서 watchContinuity가 다시 맞추고 그린다
   */
  const settle = () => {
    if (!video || tracker.suspended || video.seeking) return
    resync()
  }

  const running = (): boolean =>
    !!video && !video.paused && !video.ended && video.ownerDocument.visibilityState !== 'hidden'

  const stop = () => {
    cancelFrame?.()
    cancelFrame = null
  }

  /**
   * 재생 중이면 프레임 루프를 건다(이미 걸려 있으면 그대로). pause 이벤트 없이 멈춰도(소스 교체 직후 등)
   * 다음 프레임에서 그리기 전에 알아채고 그 프레임을 버린다
   */
  const loop = () => {
    const v = video
    if (!v || cancelFrame || !running()) return
    cancelFrame = requestFrame(v, (mediaTime) => {
      cancelFrame = null
      if (video !== v || !running()) return
      if (Number.isFinite(mediaTime)) tick(mediaTime)
      loop()
    })
  }

  /** 소스 교체(swap은 pause 없이 src를 바꾼다): 루프를 멈추고 자막을 비운다. 되살린 뒤 play·playing에서 다시 건다 */
  const onEmptied = () => {
    stop()
    paint([], drawnLang)
  }

  const detach = () => {
    stop()
    for (const cleanup of cleanups.splice(0)) cleanup()
    tracker.resync([], video?.currentTime ?? 0)
    video = null
  }

  return {
    kind: 'frame',
    async attach(el: HTMLVideoElement, overlay: HTMLElement, tracks: SubtitleTrackSource[], _engine?: PlaybackEngine) {
      detach()
      box?.remove()
      box = overlay.ownerDocument.createElement('div')
      box.className = CUSTOM_BOX_CLASS
      box.setAttribute('aria-live', 'off')
      Object.assign(box.style, BOX_STYLE)
      // 큐 글자 크기(cqw)를 비디오 폭에 맞추려고 상자를 container로 둔다(custom과 같다)
      box.style.setProperty('container-type', 'inline-size')
      overlay.append(box)
      drawn = []
      drawnLang = null

      video = el
      set.attach(el, tracks)
      tracker = new CueTracker(el.currentTime)
      cleanups.push(watchContinuity(el, tracker, resync))

      // 고른 언어의 VTT가 루프가 멈춘 때(일시정지·끝·숨김 탭) 도착하면 이벤트 없이 맞추고 그린다.
      // 재생 중이면 다음 프레임이 그린다
      for (const [lang, trackEl] of set.trackElements) {
        const onLoad = () => {
          if (lang === set.selected && !cancelFrame) settle()
        }
        trackEl.addEventListener('load', onLoad)
        cleanups.push(() => trackEl.removeEventListener('load', onLoad))
      }
      const doc = el.ownerDocument
      // 숨김 탭 동안은 프레임을 보지 못했으니, 돌아오면 탐색 뒤처럼 이벤트 없이 맞추고 그 뒤 새로 시작한 큐만 잰다
      const onVisibility = () => {
        if (doc.visibilityState === 'hidden') return stop()
        settle()
        loop()
      }
      const pairs: Array<[string, () => void]> = [
        ['play', loop],
        ['playing', loop],
        ['pause', stop],
        ['ended', stop],
        ['emptied', onEmptied],
      ]
      for (const [name, fn] of pairs) el.addEventListener(name, fn)
      doc.addEventListener('visibilitychange', onVisibility)
      cleanups.push(() => {
        for (const [name, fn] of pairs) el.removeEventListener(name, fn)
        doc.removeEventListener('visibilitychange', onVisibility)
      })

      resync()
      loop()
    },
    select(language: ServiceLanguage | null) {
      set.select(language)
      resync()
    },
    on: (listener: (event: CueEvent) => void) => events.on(listener),
    destroy() {
      detach()
      set.destroy()
      box?.remove()
      box = null
      drawn = []
      drawnLang = null
      events.clear()
    },
  }
}
