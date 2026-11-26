// 감독자 소유(P3 추가 검증 1, 2026-11-26). 전체화면 세 방식과 자막 표시를 비교한다.
// native : 비디오 요소 전체화면(iOS webkitEnterFullscreen, 그 밖 video.requestFullscreen). 플랫폼 기본 플레이어 화면이 된다
// element: 영상 칸(stage) 전체화면(Fullscreen API). 우리가 그린 자막·HUD가 함께 간다. iPhone은 비디오 요소만 된다
// web    : CSS로 영상 칸을 화면 가득 채우고 앱에 가로 회전을 요청(VideoLab). 브라우저 전체화면 API를 쓰지 않는다
export type FullscreenMode = 'native' | 'element' | 'web'

type Recorder = (text: string, error?: boolean) => void

interface WebkitVideo extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void
  webkitExitFullscreen?: () => void
  webkitSupportsFullscreen?: boolean
  webkitDisplayingFullscreen?: boolean
}

interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => void
}

export function parseFullscreenMode(value: string | null): FullscreenMode | null {
  return value === 'native' || value === 'element' || value === 'web' ? value : null
}

export function fullscreenCapabilities(video: HTMLVideoElement, stage: HTMLElement): string {
  const v = video as WebkitVideo
  const s = stage as WebkitElement
  return [
    `document.fullscreenEnabled=${String(document.fullscreenEnabled)}`,
    `stage.requestFullscreen=${typeof stage.requestFullscreen === 'function' || typeof s.webkitRequestFullscreen === 'function'}`,
    `video.requestFullscreen=${typeof video.requestFullscreen === 'function'}`,
    `video.webkitEnterFullscreen=${typeof v.webkitEnterFullscreen === 'function'}`,
    `video.webkitSupportsFullscreen=${String(v.webkitSupportsFullscreen)}`,
  ].join(' ')
}

export function createFullscreen(
  video: HTMLVideoElement,
  stage: HTMLElement,
  record: Recorder,
  orient: (value: 'landscape' | 'auto') => void,
) {
  const v = video as WebkitVideo
  const s = stage as WebkitElement
  let web = false

  // 들어가고 나간 것을 플랫폼 이벤트로 기록한다(요청이 성공했다는 것과 실제로 들어간 것은 다르다)
  document.addEventListener('fullscreenchange', () =>
    record(`fullscreenchange element=${document.fullscreenElement ? (document.fullscreenElement === video ? 'video' : 'stage') : 'none'}`),
  )
  video.addEventListener('webkitbeginfullscreen', () => record('webkitbeginfullscreen (iOS 기본 플레이어)'))
  video.addEventListener('webkitendfullscreen', () => record('webkitendfullscreen'))

  const attempt = (label: string, run: () => unknown) => {
    try {
      const result = run()
      if (result instanceof Promise) {
        result.then(
          () => record(`fullscreen ${label}: resolved`),
          (err: unknown) => record(`fullscreen ${label}: rejected ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`, true),
        )
      } else {
        record(`fullscreen ${label}: called`)
      }
    } catch (err) {
      record(`fullscreen ${label}: threw ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`, true)
    }
  }

  function enter(mode: FullscreenMode): void {
    record(`fullscreen ${mode}: request (userActivation=${String(navigator.userActivation?.isActive ?? 'unknown')})`)
    if (mode === 'native') {
      if (typeof v.webkitEnterFullscreen === 'function' && !video.requestFullscreen) attempt('native(webkit)', () => v.webkitEnterFullscreen!())
      else if (typeof v.webkitEnterFullscreen === 'function' && /iPhone|iPad/.test(navigator.userAgent)) attempt('native(webkit)', () => v.webkitEnterFullscreen!())
      else if (typeof video.requestFullscreen === 'function') attempt('native(video.requestFullscreen)', () => video.requestFullscreen())
      else record('fullscreen native: unsupported', true)
      return
    }
    if (mode === 'element') {
      if (typeof stage.requestFullscreen === 'function') attempt('element(requestFullscreen)', () => stage.requestFullscreen())
      else if (typeof s.webkitRequestFullscreen === 'function') attempt('element(webkitRequestFullscreen)', () => s.webkitRequestFullscreen!())
      else record('fullscreen element: unsupported', true)
      return
    }
    web = true
    stage.classList.add('web-fs')
    document.body.classList.add('web-fs')
    orient('landscape')
    record(`fullscreen web: on (viewport ${innerWidth}x${innerHeight})`)
    // 회전이 끝난 뒤 크기를 한 번 더 남긴다
    setTimeout(() => record(`fullscreen web: viewport after rotate ${innerWidth}x${innerHeight}`), 1500)
  }

  function exit(): void {
    if (web) {
      web = false
      stage.classList.remove('web-fs')
      document.body.classList.remove('web-fs')
      orient('auto')
      record('fullscreen web: off')
    }
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    if (v.webkitDisplayingFullscreen) v.webkitExitFullscreen?.()
  }

  return { enter, exit }
}
