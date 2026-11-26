// L3 subs-hud. 자막 표시 방식들의 입구. L2(/lab)는 이것만 가져다 쓴다. frame은 L5 subclock(P3).
import type { SubsKind, SubtitleRenderer } from '../shared/contract'
import { createCustomRenderer } from './custom'
import { createFrameRenderer } from './frame'
import { createHlsRenderer } from './hls'
import { createNativeRenderer } from './native'

/** subs=none이면 null */
export function createRenderer(kind: SubsKind): SubtitleRenderer | null {
  switch (kind) {
    case 'native':
      return createNativeRenderer()
    case 'custom':
      return createCustomRenderer()
    case 'hls':
      return createHlsRenderer()
    case 'frame':
      return createFrameRenderer()
    case 'none':
      return null
  }
}

/**
 * subs=hls는 자막 렌디션이 든 master-subs.m3u8을 재생해야 한다.
 * `.../master.m3u8` → `.../master-subs.m3u8`. 다른 방식이거나 master.m3u8이 아니면 그대로 둔다.
 */
export function masterFor(kind: SubsKind, master: string): string {
  return kind === 'hls' ? master.replace(/\/master\.m3u8(\?|$)/, '/master-subs.m3u8$1') : master
}

export { createCustomRenderer, renderCues, stripCueTags, CUSTOM_BOX_CLASS, CUSTOM_CUE_CLASS } from './custom'
export { createFrameRenderer, pickCues } from './frame'
export { createHlsRenderer, findSubtitleTrackIndex, subtitlePreferenceFor } from './hls'
export { createNativeRenderer } from './native'
export {
  CueTracker,
  LANG_LABEL,
  LANG_TAG,
  cueBeaconBody,
  cueIdOf,
  cueOffsetMs,
  scheduledMark,
  scheduledStartOf,
  toServiceLanguage,
  watchContinuity,
} from './cue'
