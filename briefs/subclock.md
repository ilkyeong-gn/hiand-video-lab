# L5 subclock 브리프 (P3 추가 레인, 2026-11-26)

**목표:** `subs=frame` 자막 렌더러를 만든다. custom과 같이 숨김 트랙의 큐를 DOM으로 그리되, `cuechange` 대신 **프레임 시계**로 그린다. iOS WKWebView에서 `cuechange`가 약 250ms 단위로 와서 custom 자막이 최대 250ms 늦게 뜨는지, 프레임 시계로 그리면 줄어드는지 비교하려는 것이다.

먼저 읽을 것: `CONTRACT.md`(특히 7절 마지막 줄), `web/shared/contract.ts`, `web/subs/custom.ts`·`tracks.ts`·`cue.ts`(CueTracker 규칙), `web/subs/subs.e2e.ts`.

## 근거 (P3 중간 결과)

iOS 27 시뮬레이터에서 shown 큐의 어긋남이 0~250ms에 고르게 퍼지고, 최대가 늘 약 250ms다(Android는 중앙 2ms·최대 24ms). WebKit이 숨김·보임 트랙의 `cuechange`를 `timeupdate` 주기(약 250ms)에 맞춰 보낸다는 가설이다.

## 만들 것 (소유: 아래 파일만)

1. `web/subs/frame.ts`: `createFrameRenderer(): SubtitleRenderer` (`kind: 'frame'`)
   - 트랙 붙이기, 언어 고르기, 숨김 모드, 그리기는 custom과 같게 한다. 공용 함수(`renderCues`, `TrackSet`, `CueTracker` 등)를 재사용하고, 그 파일들은 고치지 않는다. 꼭 고쳐야 하면 질문한다.
   - 시계: `video.requestVideoFrameCallback`이 있으면 그 콜백의 `metadata.mediaTime`(화면에 올라간 프레임의 미디어 시각)을, 없으면 `requestAnimationFrame` 안의 `video.currentTime`을 쓴다. 매 프레임 `track.cues`에서 지금 보일 큐를 직접 골라 그린다(`startTime <= t < endTime`).
   - CueEvent: 연속 재생 중 새로 시작된 큐만 `cueShown`. `mediaTime`은 그 프레임 시각, `at`은 `performance.now()`. 재진입·seek·emptied·언어 전환 규칙은 CueTracker와 같다(재진입은 재지 않는다).
   - 일시정지·끝·숨김 탭일 때 루프를 멈추고, 재생하면 다시 건다. `destroy`에서 콜백을 모두 해제한다.
2. `web/subs/index.ts`: `case 'frame'`의 감독자 자리표시를 `createFrameRenderer()`로 바꾸고 export를 더한다.
3. `web/subs/subs-test.ts`·`subs-test.html`: `subs=frame`을 받게 한다(필요한 만큼만).
4. 시험
   - `web/subs/frame.test.ts`(단위): 큐 고르기, 재진입 무시, rVFC 없을 때 rAF 대체.
   - `web/subs/frame.e2e.ts`(Chromium, `LAB_TEST_PORT=8393`): `subs-test.html?subs=frame`에서 c02…c10이 각각 ±50ms 안에 shown, 재진입·seek 뒤 c00·c06 오탐 없음, `/lab.html?engine=hlsjs&subs=frame&quality=auto&run=e2e-frame`에서 비콘 cue의 `renderer`가 `frame`.

## 끝나면

`pnpm typecheck`, `pnpm test`, `LAB_TEST_PORT=8393 pnpm e2e` 통과 후 커밋하고 `hc send t1h "[subclock] done: …"`(계약 5절 형식). 다른 레인 파일(`web/pages/`, `web/player/`, `origin/`, 루트 설정)은 고치지 않는다.
