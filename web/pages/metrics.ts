// L2 player 소유. lab.ts가 재는 값의 규칙: 첫 프레임 기준 시각, play() 거부 분류, 떨어진 프레임 보고.

/**
 * 첫 프레임까지 시간 = 재생 요청부터 첫 playing까지(docs/demo-design.md 6절).
 * 재생 요청은 실제로 video.play()를 부른 순간이다. 자동 재생이 막히면 사용자가 재생을 누른 순간(play 이벤트)으로 다시 잡는다.
 */
export class FirstFrameTimer {
  private requestedAt: number | null = null
  private sent = false

  constructor(private readonly clock: () => number = () => performance.now()) {}

  /** video.play()를 부르기 직전 */
  requested(): void {
    this.requestedAt = this.clock()
  }

  /** play()가 NotAllowedError로 거부됐다. 사용자가 누를 때까지 기준 시각이 없다 */
  blocked(): void {
    this.requestedAt = null
  }

  /** video의 play 이벤트. 기준 시각이 없을 때(막힌 뒤 사용자가 누름)만 잡는다 */
  played(): void {
    if (this.requestedAt === null) this.requestedAt = this.clock()
  }

  /** 첫 playing. 보낼 ms를 한 번만 돌려준다 */
  playing(): number | null {
    if (this.sent || this.requestedAt === null) return null
    this.sent = true
    return Math.round(this.clock() - this.requestedAt)
  }
}

/** play() 거부 중 NotAllowedError만 자동 재생 차단이다. 나머지(NotSupportedError, AbortError …)는 오류로 남긴다 */
export function isAutoplayBlocked(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'NotAllowedError'
}

export function playErrorDetail(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const { name, message } = err as { name: unknown; message?: unknown }
    return `play(): ${String(name)}${message ? `: ${String(message)}` : ''}`
  }
  return `play(): ${String(err)}`
}

export interface FrameCounts {
  dropped: number
  total: number
}

/**
 * 떨어진 프레임 보고. 주기 보고(tick)는 떨어진 수가 바뀔 때만 보내고,
 * ended·pagehide(final)는 값이 같아도 최종값을 보낸다(바로 앞에 보낸 것과 완전히 같으면 다시 보내지 않는다).
 */
export class DroppedFramesReporter {
  private last: FrameCounts | null = null

  constructor(
    private readonly read: () => FrameCounts | null,
    private readonly send: (counts: FrameCounts) => void,
  ) {}

  tick(): void {
    const counts = this.read()
    if (!counts || counts.dropped === this.last?.dropped) return
    this.emit(counts)
  }

  final(): void {
    const counts = this.read()
    if (!counts || (counts.dropped === this.last?.dropped && counts.total === this.last.total)) return
    this.emit(counts)
  }

  private emit(counts: FrameCounts): void {
    this.last = counts
    this.send(counts)
  }
}
