// L3 subs-hud. subs=custom: track.mode='hidden' + cuechange로 overlay 위에 DOM으로 직접 그린다.
// 기기마다 모양이 같고, 웹 안 전체화면·설정 UI 위에서도 유지된다.
// overlay는 비디오를 덮는 자리여야 한다(예: position:absolute; inset:0). 그 안에 자막 상자 하나를 둔다.
import type { CueEvent, PlaybackEngine, ServiceLanguage, SubtitleRenderer, SubtitleTrackSource } from '../shared/contract'
import { LANG_TAG, cueIdOf } from './cue'
import { TrackSet } from './tracks'

export const CUSTOM_BOX_CLASS = 'lab-subs-box'
export const CUSTOM_CUE_CLASS = 'lab-subs-cue'

const BOX_STYLE: Partial<CSSStyleDeclaration> = {
  position: 'absolute',
  left: 'max(4%, env(safe-area-inset-left, 0px))',
  right: 'max(4%, env(safe-area-inset-right, 0px))',
  // 하단 안전 영역(홈 인디케이터) 위로 띄운다
  bottom: 'calc(5% + env(safe-area-inset-bottom, 0px))',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: '0.15em',
  pointerEvents: 'none',
  textAlign: 'center',
  zIndex: '2',
}

const CUE_STYLE: Partial<CSSStyleDeclaration> = {
  display: 'inline-block',
  maxWidth: '100%',
  padding: '0.08em 0.45em',
  borderRadius: '0.2em',
  background: 'rgba(0, 0, 0, 0.72)',
  color: '#fff',
  fontFamily: 'system-ui, -apple-system, "Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif',
  fontWeight: '600',
  lineHeight: '1.35',
  // VTT 안의 줄바꿈은 살리고, 긴 줄은 상자 폭에서 접는다(두 줄 이상 가능)
  whiteSpace: 'pre-line',
  overflowWrap: 'anywhere',
  textShadow: '0 0 2px #000',
}

function applyStyle(el: HTMLElement, style: Partial<CSSStyleDeclaration>): void {
  Object.assign(el.style, style)
}

/** 자막 상자 폭(cqw)에 맞춘 글자 크기. container query를 모르는 브라우저(iOS 15)는 앞의 vmin 값을 쓴다 */
function applyFontSize(el: HTMLElement): void {
  el.style.fontSize = 'clamp(14px, 4.6vmin, 34px)'
  el.style.fontSize = 'clamp(13px, 4.4cqw, 36px)'
}

export function renderCues(
  box: HTMLElement,
  cues: readonly TextTrackCue[],
  language: ServiceLanguage | null,
): void {
  const doc = box.ownerDocument
  box.lang = language ? LANG_TAG[language] : ''
  // 한국어는 어절 단위로 접는다. 중국어·일본어는 글자 사이에서 접어야 하므로 기본값
  box.style.wordBreak = language === 'KO' ? 'keep-all' : 'normal'
  const lines = cues.map((cue) => {
    const line = doc.createElement('div')
    const span = doc.createElement('span')
    span.className = CUSTOM_CUE_CLASS
    span.dataset.cueId = cueIdOf(cue as TextTrackCue & { text?: string })
    applyStyle(span, CUE_STYLE)
    applyFontSize(span)
    const html = (cue as VTTCue).getCueAsHTML?.()
    if (html) span.append(html)
    else span.textContent = stripCueTags((cue as { text?: string }).text ?? '')
    line.append(span)
    return line
  })
  box.replaceChildren(...lines)
}

/** <v Name>, <i>, <c.cls>, <00:01.000> 같은 VTT 태그를 걷어 낸다(getCueAsHTML이 없는 환경용) */
export function stripCueTags(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
}

export function createCustomRenderer(): SubtitleRenderer {
  let box: HTMLElement | null = null
  const set = new TrackSet('hidden', {
    onActiveCues(cues, language) {
      if (box) renderCues(box, cues, language)
    },
  })
  return {
    kind: 'custom',
    async attach(video: HTMLVideoElement, overlay: HTMLElement, tracks: SubtitleTrackSource[], _engine?: PlaybackEngine) {
      box?.remove()
      box = overlay.ownerDocument.createElement('div')
      box.className = CUSTOM_BOX_CLASS
      box.setAttribute('aria-live', 'off')
      applyStyle(box, BOX_STYLE)
      // 큐 글자 크기(cqw)를 비디오 폭에 맞추려고 상자를 container로 둔다
      box.style.setProperty('container-type', 'inline-size')
      overlay.append(box)
      set.attach(video, tracks)
    },
    select: (language: ServiceLanguage | null) => set.select(language),
    on: (listener: (event: CueEvent) => void) => set.events.on(listener),
    destroy() {
      set.destroy()
      box?.remove()
      box = null
    },
  }
}
