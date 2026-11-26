// L3 subs-hud. 비디오에서 주기적으로 읽어 HUD 행을 채우는 도우미(버퍼, 실제 videoHeight, 대역폭 추정).
import type { HudSink, PlaybackEngine } from '../shared/contract'

interface RangesLike {
  readonly length: number
  start(index: number): number
  end(index: number): number
}

/** 지금 위치부터 앞으로 쌓인 버퍼(초). 지금 위치가 버퍼 밖이면 0 */
export function bufferAhead(buffered: RangesLike, currentTime: number, tolerance = 0.1): number {
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i)
    const end = buffered.end(i)
    if (currentTime >= start - tolerance && currentTime <= end) return Math.max(0, end - currentTime)
  }
  return 0
}

export function formatBitrate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '–'
  return bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbps` : `${Math.round(bps / 1e3)} kbps`
}

/** hls.js의 대역폭 추정(bps). 엔진이 hls.js가 아니면 null */
export function bandwidthEstimate(engine?: PlaybackEngine): number | null {
  const hls = engine?.hlsInstance?.() as { bandwidthEstimate?: unknown } | undefined
  const bw = hls?.bandwidthEstimate
  return typeof bw === 'number' && Number.isFinite(bw) ? bw : null
}

/**
 * intervalMs(기본 500ms)마다 HUD의 height·buffer·bandwidth 행을 채운다. resize 이벤트에서도 height를 바로 고친다.
 * 돌려받은 함수를 부르면 멈춘다.
 */
export function watchVideo(
  hud: HudSink,
  video: HTMLVideoElement,
  options: { engine?: PlaybackEngine; intervalMs?: number } = {},
): () => void {
  const update = () => {
    hud.setRow('height', video.videoHeight ? `${video.videoHeight}p (${video.videoWidth}×${video.videoHeight})` : '–')
    hud.setRow('buffer', `${bufferAhead(video.buffered, video.currentTime).toFixed(1)}s @ ${video.currentTime.toFixed(1)}s`)
    const bw = bandwidthEstimate(options.engine)
    hud.setRow('bandwidth', bw == null ? '– (엔진이 알려 주지 않음)' : formatBitrate(bw))
  }
  const timer = setInterval(update, options.intervalMs ?? 500)
  video.addEventListener('resize', update)
  update()
  return () => {
    clearInterval(timer)
    video.removeEventListener('resize', update)
  }
}
