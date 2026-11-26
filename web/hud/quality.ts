// L3 subs-hud. getVideoPlaybackQuality()를 주기적으로(기본 5초) 읽어 droppedFrames 비콘 본문을 만든다.
import type { BeaconBody } from './beacon'

export type DroppedFramesBody = Extract<BeaconBody, { type: 'droppedFrames' }>

/** 떨어진 프레임·전체 프레임. 읽을 수 없으면 null(예전 WebKit은 webkit* 속성으로 대신 읽는다) */
export function readPlaybackQuality(video: HTMLVideoElement): { dropped: number; total: number } | null {
  if (typeof video.getVideoPlaybackQuality === 'function') {
    const q = video.getVideoPlaybackQuality()
    return { dropped: q.droppedVideoFrames, total: q.totalVideoFrames }
  }
  const legacy = video as HTMLVideoElement & { webkitDroppedFrameCount?: number; webkitDecodedFrameCount?: number }
  if (typeof legacy.webkitDecodedFrameCount === 'number') {
    // 디코드한 프레임 수에 떨어진 프레임이 이미 들어 있다
    return { dropped: legacy.webkitDroppedFrameCount ?? 0, total: legacy.webkitDecodedFrameCount }
  }
  return null
}

/**
 * intervalMs마다 읽어 값이 바뀌었으면 onSample을 부른다(멈춰 있는 동안 같은 값을 거듭 보내지 않는다).
 * 돌려받은 함수를 부르면 멈춘다. 멈출 때 마지막으로 한 번 더 읽는다.
 */
export function watchDroppedFrames(
  video: HTMLVideoElement,
  onSample: (body: DroppedFramesBody) => void,
  intervalMs = 5000,
): () => void {
  let last = ''
  const sample = () => {
    const q = readPlaybackQuality(video)
    if (!q || q.total === 0) return
    const key = `${q.dropped}/${q.total}`
    if (key === last) return
    last = key
    onSample({ type: 'droppedFrames', dropped: q.dropped, total: q.total, mediaTime: video.currentTime })
  }
  const timer = setInterval(sample, intervalMs)
  return () => {
    clearInterval(timer)
    sample()
  }
}
