// L2 player 소유. 단위 시험용 가짜 <video>와 재생목록. jsdom은 미디어를 재생하지 못해서 필요한 속성만 흉내 낸다.

// .seed-media/pattern/ladder-4/fmp4/master.m3u8 과 같은 모양
export const SEED_MASTER = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-STREAM-INF:BANDWIDTH=6135114,AVERAGE-BANDWIDTH=6028890,RESOLUTION=1920x1080,CODECS="avc1.4d4028,mp4a.40.2"
1080p/index.m3u8

#EXT-X-STREAM-INF:BANDWIDTH=3135110,AVERAGE-BANDWIDTH=3078886,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
720p/index.m3u8

#EXT-X-STREAM-INF:BANDWIDTH=1335102,AVERAGE-BANDWIDTH=1308878,RESOLUTION=854x480,CODECS="avc1.4d401f,mp4a.40.2"
480p/index.m3u8

#EXT-X-STREAM-INF:BANDWIDTH=834901,AVERAGE-BANDWIDTH=817034,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"
360p/index.m3u8
`

export class FakeVideo extends EventTarget {
  currentTime = 0
  paused = true
  ended = false
  videoWidth = 0
  videoHeight = 0
  error: MediaError | null = null
  disableRemotePlayback = false
  playCalls = 0
  srcHistory: string[] = []
  private current = ''

  get src(): string {
    return this.current
  }

  /** 실제 load 알고리즘처럼 src를 바꾸면 위치는 0, 재생은 멈춘다 */
  set src(value: string) {
    this.current = value
    this.srcHistory.push(value)
    this.currentTime = 0
    this.paused = true
  }

  /** 다음 play()를 이 오류로 거부한다(한 번) */
  rejectNextPlay: unknown = null

  play(): Promise<void> {
    this.playCalls++
    if (this.rejectNextPlay !== null) {
      const err = this.rejectNextPlay
      this.rejectNextPlay = null
      return Promise.reject(err)
    }
    this.paused = false
    return Promise.resolve()
  }

  removeAttribute(): void {
    this.current = ''
  }

  load(): void {}

  fire(type: string): void {
    this.dispatchEvent(new Event(type))
  }

  asVideo(): HTMLVideoElement {
    return this as unknown as HTMLVideoElement
  }
}
