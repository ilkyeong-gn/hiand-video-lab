# L2 player 브리프

**목표:** 재생 방식 4종을 같은 인터페이스(`PlaybackEngine`)로 만들고, 실험 페이지 `/lab.html`과 실행 순서표 `/`를 조립한다. 이 레인이 실험 대상의 중심이다.

먼저 읽을 것: `CONTRACT.md`(전부), `web/shared/contract.ts`, `docs/demo-design.md` 4.3·5절.

## 만들 것

1. `web/player/`
   - `native.ts`: `video.src = master`, 자동만. 실제 화질은 `videoHeight`와 `resize` 이벤트. `levels()`는 빈 배열
   - `hlsjs.ts`: hls.js(MSE)
     - `nextLevel`(smooth) / `currentLevel`(immediate), `-1`은 auto
     - `capLevelToPlayerSize`는 쿼리 `cap=1`일 때만 켠다
     - CMCD는 `cmcd: { sessionId, contentId }`로 켠다
     - `hlsInstance()`로 Hls를 내준다
   - `hlsjs-mms.ts`: hls.js + ManagedMediaSource(`preferManagedMediaSource`), `video.disableRemotePlayback = true`. 지원하지 않으면 `error` 이벤트를 내고 끝낸다
   - `swap.ts`: 화질별 단일 마스터로 `src` 교체. `currentTime`과 재생 상태를 저장했다가 `loadedmetadata`에서 되살린다. `auto`는 `master.m3u8`
   - `stall.ts` 같은 공통부: `waiting`·`playing`으로 끊김을 잰다(EngineEvent `stall`)
   - `index.ts`: `createEngine(kind)`
2. `web/pages/lab.ts` + `web/lab.html`: 쿼리(`LabParams`, 계약 타입) 읽기
   - 엔진 생성, `/api/contents/:content`로 자막 목록을 받는다. 재생목록 경로는 쿼리의 `src/ladder/segments`로 만든다
   - L3 모듈과 끼워 맞춘다
     - L3는 아직 없으니 `web/subs/`·`web/hud/`가 내보낼 이름을 계약 타입으로만 가정한다
     - 동적 import(`import('../subs/index.ts')`, `import('../hud/index.ts')`)를 쓰고, 없으면 그 기능만 끈다
     - L3가 내보낼 이름: `createRenderer(kind: SubsKind)`, `createHud(container): HudSink`, `createBeacon(run, session): BeaconSender`
   - 컨트롤 패널: 화질 버튼(`levels()`로 그림, native면 숨김), smooth/immediate 선택, 자막 언어, 가로 모드 버튼
     - 가로 모드 버튼은 `window.VideoLab?.postMessage(JSON.stringify({type:'orientation', value}))`. 앱 밖이면 숨긴다
   - 선택값을 `localStorage`(`STORAGE_KEYS`)에 저장하고 다음에 읽는다. try/catch로 감싼다
   - 모든 EngineEvent를 BeaconEvent로 바꿔 HUD와 비콘에 넘긴다. `session` 이벤트는 처음 한 번
3. `web/pages/index.ts` + `web/index.html`: 실행 순서표
   - `docs/demo-design.md` 5절 P0 실험을 조건별 링크 목록으로 둔다
   - `run` ID 입력칸이 있고, 링크 쿼리에 붙는다
4. 시험
   - 단위: `web/player/*.test.ts`
   - e2e: `web/player/*.e2e.ts` (Chromium, `LAB_TEST_PORT=8282`)
   - 미디어는 `.seed-media`(계약 3절 경로, 12초, ladder-4/fmp4만)

## 끝나면

계약 6절 L2 기준을 확인하고 커밋한 뒤 `hc send t1h`. iOS 기본 HLS(`native`)와 MMS는 Chromium으로 확인할 수 없으니 done 메시지에 "Safari·iOS 시뮬레이터 확인 필요"라고 적는다.
