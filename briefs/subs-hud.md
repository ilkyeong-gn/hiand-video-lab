# L3 subs-hud 브리프

**목표:** 자막 표시 3종(`SubtitleRenderer`)과 측정 HUD·비콘을 만든다. 자막 싱크를 재는 근거가 이 레인에서 나온다.

먼저 읽을 것: `CONTRACT.md`(전부), `web/shared/contract.ts`, `docs/demo-design.md` 4.3·6절.

## 만들 것

1. `web/subs/`
   - `native.ts`: `<track kind="subtitles">`를 언어마다 붙이고 고른 언어만 `showing`
   - `custom.ts`: `track.mode = 'hidden'` + `cuechange`로 `overlay`에 DOM으로 그린다. 두 줄, 줄바꿈, 하단 안전 영역을 처리한다
   - `hls.ts`: `engine.hlsInstance()`의 `subtitleTracks`·`subtitleTrack`을 쓴다. 엔진이 hls.js가 아니면(iOS native) 비디오의 `textTracks`에서 HLS 자막 트랙을 찾아 쓴다. `master-subs.m3u8`이 필요하다
   - 셋 다 큐가 보이고 사라질 때 `CueEvent`를 낸다
     - `offsetMs = (mediaTime − scheduledStart) × 1000`
     - `scheduledStart`는 큐 시작 시각, `cueId`는 VTT 큐 ID
   - `index.ts`: `createRenderer(kind: SubsKind): SubtitleRenderer | null` (`none`이면 null)
2. `web/hud/`
   - `hud.ts`: `createHud(container): HudSink`. 고정 위치의 반투명 패널
     - 행: 엔진, 고른 화질, 실제 `videoHeight`, 버퍼(앞으로 쌓인 초), 대역폭 추정, 끊김 횟수·총시간, 떨어진 프레임, 지금 자막과 어긋남(ms)
     - 접고 펼 수 있다. 녹화를 가리지 않게 기본은 화면 위쪽 한 줄
   - `beacon.ts`: `createBeacon(run, session): BeaconSender`
     - `navigator.sendBeacon('/beacon', JSON.stringify(event))`
     - 실패하면 `fetch(..., {keepalive:true})`로 다시 보낸다
   - `quality.ts`: `getVideoPlaybackQuality()`를 5초마다 읽어 `droppedFrames` 이벤트를 만드는 도우미
   - `index.ts`: 위를 내보낸다
3. `web/subs-test.html` + `web/subs/subs-test.ts`: L2 없이 혼자 확인하는 시험 페이지
   - `native` 엔진 수준의 최소 재생(`video.src`)으로 `.seed-media`를 재생
   - 쿼리 `subs=`로 방식을 고르고 HUD와 비콘을 붙인다
4. 시험
   - 단위: `web/subs/*.test.ts`, `web/hud/*.test.ts`. 어긋남 계산, VTT 큐 ID 읽기, 비콘 본문 모양
   - e2e: `web/subs/*.e2e.ts` (Chromium, `LAB_TEST_PORT=8383`). `custom` 자막이 예정 시각 ±200ms 안에 보이는지, `/beacon` 요청 본문이 `BeaconEvent` 모양인지

## 끝나면

계약 6절 L3 기준을 확인하고 커밋한 뒤 `hc send t1h`. Chromium은 HLS를 기본 재생하지 못하므로 subs-test의 최소 재생은 hls.js로 해도 된다. 그 경우 done 메시지에 적는다.
