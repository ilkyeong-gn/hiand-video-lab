# HIAND-1518 영상 화질·자동 번역 자막 검증 데모(hiand-video-lab) 설계

| 항목 | 내용 |
|---|---|
| 티켓 | [HIAND-1518](https://genesisnest.atlassian.net/browse/HIAND-1518) `[FE][F-S-LNG-054] 영상 화질 선택·자동 번역 자막 웹뷰 검증` |
| 작성 | 2026-11-26 12:16 |
| 상태 | 설계안. 아직 만들지 않았다 |
| 데모 위치(제안) | `~/Workspace/demos/hiand-video-lab` (버리는 코드. hiand-fe·hiand-app에 커밋하지 않는다) |
| 근거 스레드 | [#내부_hiand 11/25](https://genesisnest.slack.com/archives/C0BU35AR9GA/p1795601909324949) |

## 1. 목적과 범위

FE가 실제로 만들 부분(플레이어 재생 방식, 화질 전환, 자막 표시)만 진짜로 만든다. 나머지 구성 요소(BE 인코딩, CDN, 라운지 API, 자막 생성, 앱)는 기술 검증에 필요한 만큼만 대역으로 둔다. 이렇게 해서 HIAND-1518의 질문에 실기기 근거로 답한다.

답할 질문:

1. iOS WKWebView와 Android WebView에서 HLS 자동 화질(ABR)이 네트워크 변화에 맞게 동작하는가
2. 1080p/720p 수동 고정을 iOS에서 어떤 방법으로 할 수 있고, 바꿀 때 얼마나 끊기는가
3. 자막(WebVTT)이 화질을 바꾼 뒤와 가로·전체화면에서도 싱크를 유지하는가
4. 화질 사다리를 1080p/720p 두 단계로만 두면 나쁜 네트워크에서 자동이 제 역할을 하는가
5. 선택값을 저장하는 방식(웹 저장소)이 앱을 다시 켜도 유지되는가
6. (P1) STT와 번역으로 만든 자막의 품질, 생성 시간, 비용은 어느 정도인가

하지 않는 것: 실제 BE·CDN 연동, 서명 쿠키의 교차 사이트 동작(BE dev CloudFront에서 따로 본다), 시안 그대로의 UI, 프로덕션 품질 코드, 라이브 송출.

## 2. 설계 원칙

- **가장 위험한 가정부터 확인한다.** iOS 수동 고정(질문 2)과 자막 싱크(질문 3)가 먼저이고, 나머지는 그다음이다.
- **FE 밖은 대역(test double)으로 둔다.** 대역은 실제와 같은 계약을 따르고(HLS 재생목록, MIME, Range 206, `subtitles[]` 응답 모양), 내부는 가장 단순하게 만든다(xUnit Test Patterns의 Fake·Stub 개념).
- **결과는 한 출처만 믿지 않는다.** 서버 요청 로그, 클라이언트 측정값, 화면 녹화 세 가지를 맞춰 본다(6절).
- **실험은 재현할 수 있어야 한다.** 네트워크 조건은 서버에서 정해진 프로필로 만들고, 조건마다 3회 반복하고, 기기·OS·WebView 버전을 함께 남긴다(HIAND-1256 측정 관례).
- **버린다고 정하고 만든다.** 데모 코드는 버린다. 다만 재생 방식 모듈은 React와 무관한 TypeScript로 짜서, 결과가 좋으면 hiand-fe `src/shared/ui`로 옮길 수 있게 한다.

## 3. 전체 구조

```mermaid
flowchart LR
  subgraph Mac["맥 (같은 Wi-Fi / adb reverse)"]
    FX["fixtures/<br/>ffmpeg 픽스처<br/>(BE 인코딩 대역)"] -->|HLS·VTT 파일| OR
    SP["subtitle-pipeline/ P1<br/>STT·번역 CLI<br/>(BE 자막 생성 대역)"] -->|AI 자막 VTT| OR
    OR["origin/server.mjs<br/>정적 서빙·대역폭 프로필·요청 로그·<br/>/api/contents·/beacon<br/>(CloudFront·S3·라운지 API 대역)"]
  end
  subgraph Device["실기기"]
    AS["hiand-app<br/>main_video_lab.dart<br/>(앱 대역: 실제 AppWebView 설정)"] --> WEB
    WEB["web/ 시험 페이지<br/>재생 방식 4종·자막 표시 3종·HUD<br/>(FE: 실험 대상)"]
  end
  WEB -->|재생목록·세그먼트·VTT 요청| OR
  WEB -->|측정 이벤트 /beacon| OR
  OR -->|requests.jsonl·beacons.jsonl| RS["results/"]
```

| 실제 구성 요소 | 데모 대역 | 줄인 것 | 실제와 같게 둔 것 |
|---|---|---|---|
| BE 업로드·인코딩(MediaConvert 등) | `fixtures/` ffmpeg 스크립트 | 업로드, 작업 큐, 완료 알림 | HLS 사다리 구조, 키프레임 정렬, 세그먼트 길이, 자막 렌디션 |
| S3 + CloudFront | `origin/server.mjs` 정적 서빙 | 캐시, 지역 분산, 서명 | MIME, Range(206), CORS, 세그먼트 단위 요청 |
| 라운지 콘텐츠 API | `GET /api/contents/:id` 고정 JSON | 권한, 잠금, DB | 응답 모양(`playbackUrl`, `subtitles[]`, 제안 필드) |
| 다시보기 자막 생성(STT·번역) | `subtitle-pipeline/` CLI (P1) | 자동 실행, 재시도, 저장 | 언어 6개, 큐 ID·시간 유지, WebVTT 출력 |
| hiand-app | 진입점 하나 `lib/main_video_lab.dart` | 로그인, 내비게이션, 나머지 화면 | 실제 `AppWebView`(WKWebView 인라인 재생 설정, Android 합성 방식) |
| 네트워크 | 서버 대역폭 프로필 + 기기 Network Link Conditioner | 실제 통신사 망 | 대역폭 변화 모양(계단형, 실측 트레이스) |

## 4. 구성 요소 상세

### 4.1 미디어 픽스처 (BE 인코딩 대역) — `fixtures/`

미리 준비할 것: `brew install ffmpeg`. 지금 맥에는 ffmpeg가 없다.

**원본 영상 두 가지**

- **측정용 합성 영상** (`source-pattern.mp4`, 3분): `testsrc2` 패턴에 화면 위 표시를 굽는다. 표시는 화질마다 따로 그린다. 스케일한 뒤 `drawtext`로 `1080p | 00:01:23.456 | frame 2504`처럼 그리면 화면만 보고도 지금 화질과 위치를 알 수 있다. 오디오는 1초마다 짧은 비프를 넣고, 5초마다 흰 화면을 번쩍여 A/V 싱크와 끊김을 녹화에서 바로 볼 수 있게 한다. 방송 장비 시험에서 쓰는 타임코드·비프·플래시 방식이다.
- **실제 움직임 영상**: Tears of Steel(Blender Foundation, CC BY)에서 2~3분을 자른다. 스트리밍 업계에서 표준 시험 영상으로 쓰고, 공식 다국어 자막도 있다. 합성 패턴은 압축이 쉬워 비트레이트가 현실과 다르기 때문에, 화질 전환 체감은 이 영상으로 본다.

**HLS 사다리 두 벌** (질문 4를 비교하기 위해)

| 이름 | 렌디션 | 용도 |
|---|---|---|
| `ladder-2` | 1080p ≈ 6 Mbps, 720p ≈ 3 Mbps | 요청 그대로(메뉴 = 사다리) |
| `ladder-4` | 위 두 단계 + 480p ≈ 1.2 Mbps, 360p ≈ 0.7 Mbps | 자동이 낮은 화질까지 내려갈 수 있게. 메뉴에는 1080p/720p만 둔다 |

비트레이트는 Apple HLS Authoring Specification의 예시 사다리를 줄여 잡은 값이다.

**인코딩 규칙** (화질을 바꿀 때 끊기지 않게 하는 핵심)

- 모든 렌디션의 키프레임 위치를 맞춘다. GOP를 2초로 고정하고(`-g`·`-keyint_min`을 프레임 수로) 장면 전환 키프레임은 끈다(`-sc_threshold 0`).
- 세그먼트는 6초(`-hls_time 6`)로 GOP 3개에 해당한다. `-hls_playlist_type vod`를 쓰고 `#EXT-X-INDEPENDENT-SEGMENTS`를 넣는다.
- 세그먼트 형식은 fMP4(`-hls_segment_type fmp4`)를 기본으로 하고, IVS 녹화본이 TS라 TS 한 벌도 만든다.
- 마스터 재생목록(`-master_pl_name`, `-var_stream_map`)에 `BANDWIDTH`·`AVERAGE-BANDWIDTH`·`RESOLUTION`·`CODECS`·`FRAME-RATE`를 넣는다.
- iOS 수동 고정 방법 (b)를 위해 화질별로 렌디션 하나만 든 마스터 재생목록(`master-1080p.m3u8`, `master-720p.m3u8`)도 만든다.

**자막** (`fixtures/subtitles/`)

- 합성 영상용: 6개 언어(KO, EN, JA, ZH-Hans, ZH-Hant, ES) WebVTT를 손으로 만든다. 큐 문장에 예정 시각을 적어(`[01:23.0] 자막 41`) 녹화에서 어긋남을 프레임 단위로 잴 수 있게 한다. 두 줄짜리, 긴 CJK 문장, 1초 미만 큐도 넣는다.
- 각 언어를 세 가지 형태로 둔다.
  - 따로 붙이는 파일(`ko.vtt`)
  - HLS 자막 렌디션(`EXT-X-MEDIA TYPE=SUBTITLES` + 세그먼트별 VTT + `X-TIMESTAMP-MAP`)
  - 큐 ID를 붙인 AI 자막 자리(`*.ai.vtt`, P1에서 4.5가 채운다)

### 4.2 오리진 서버 (CloudFront·S3·라운지 API 대역) — `origin/server.mjs`

의존성 없이 Node 내장 `http`로 파일 하나에 만든다. 포트는 8080 하나로 웹, 미디어, API를 모두 같은 출처에서 서빙한다.

| 기능 | 내용 | 왜 필요한가 |
|---|---|---|
| 정적 서빙 | `.m3u8` → `application/vnd.apple.mpegurl`, `.m4s`/`.mp4` → `video/mp4`, `.ts` → `video/mp2t`, `.vtt` → `text/vtt` | 잘못된 MIME은 iOS 기본 플레이어에서 바로 실패한다 |
| Range | `206 Partial Content` 지원 | iOS 재생 조건(HIAND-1256에서 확인) |
| CORS | `Access-Control-Allow-Origin`, `Range` 헤더 허용 | 나중에 미디어 출처를 나누는 실험에 대비 |
| 대역폭 프로필 | 미디어 응답만 토큰 버킷으로 속도 제한. `?profile=`나 `/admin/profile`로 바꾼다 | 같은 조건을 반복해 만들 수 있다 |
| 요청 로그 | `results/requests.jsonl`: 시각, 경로, 렌디션, 바이트, 걸린 시간, 세션 ID, CMCD 값 | 플레이어가 무엇을 받았는지에 대한 정답지 |
| CMCD 파싱 | 쿼리의 `CMCD=` 값(CTA-5004: `br` 비트레이트, `bl` 버퍼 길이, `mtp` 측정 처리량, `sid` 세션) | hls.js의 판단 근거를 서버에서 본다 |
| 콘텐츠 API | `GET /api/contents/:id`: 부록 B 모양의 고정 JSON | 실제 계약 모양으로 플레이어를 붙인다 |
| 측정 수신 | `POST /beacon` → `results/beacons.jsonl` | 기기에서 나온 측정값을 한곳에 모은다 |
| 쿠키 (P1) | `/auth`에서 쿠키를 주고 `/media/secure/*`에서 검사 | 같은 출처일 때 세그먼트 요청에 쿠키가 붙는지 확인 |

대역폭 프로필 (`origin/profiles.json`):

| 이름 | 모양 | 보는 것 |
|---|---|---|
| `steady-10m` | 10 Mbps 고정 | 기준선. 1080p 유지 |
| `step-down` | 10 → 2 → 0.8 → 10 Mbps, 20초마다 | 화질이 내려갔다 돌아오는지, 끊기는지 |
| `outage` | 10 Mbps 중 2초 동안 0 | 끊김 뒤 회복 |
| `lte-trace` | 공개 실측 트레이스 재생 | 실제 셀룰러에 가까운 변동 |

`lte-trace`에는 Ghent University 4G/LTE 대역폭 로그(van der Hooft et al., 2016)나 Norway HSDPA 3G 트레이스(Riiser et al., 2013)를 쓴다. 둘 다 ABR 연구(예: Pensieve, SIGCOMM 2017)에서 표준으로 쓰는 공개 데이터다.

### 4.3 웹 시험 페이지 (FE, 실험 대상) — `web/`

Vite + TypeScript로 만들고 React는 쓰지 않는다. 재생 방식과 자막 표시는 DOM 수준 로직이라 프레임워크가 필요 없고, 나중에 React로 감싸 옮기기 쉽다. hls.js는 설치할 때의 최신 안정판을 정확한 버전으로 고정한다.

**페이지 하나를 쿼리로 조합한다.** 실험마다 페이지를 따로 만들지 않는다.

```
/lab?engine=native|hlsjs|hlsjs-mms|swap
    &ladder=2|4  &segments=fmp4|ts
    &subs=none|native|custom|hls  &lang=KO
    &profile=step-down  &run=E2a-iphone15-ios18-r1
```

첫 화면(`/`)은 실험별 URL 목록인 실행 순서표다. 앱 셸이 이 화면을 연다.

**재생 방식 인터페이스** (`web/player/engine.ts`)

```ts
interface PlaybackEngine {
  load(source: { master: string; variants?: Record<Height, string> }): Promise<void>
  levels(): Level[]                      // 재생목록에 실제 있는 화질 (메뉴는 이것으로 그린다)
  setLevel(choice: 'auto' | Height, mode?: 'smooth' | 'immediate'): void
  on(event: 'levelSwitched' | 'stall' | 'error', fn: Listener): Unsubscribe
  destroy(): void
}
```

| 엔진 | 대상 | 화질 고정 방법 | 확인할 점 |
|---|---|---|---|
| `native` | iOS WKWebView(그리고 Safari) | 없음. 자동만 | 실제 화질은 `videoHeight`와 `resize` 이벤트로 읽는다 |
| `hlsjs` | Android WebView(MSE) | `nextLevel`(다음 세그먼트부터, 부드럽게), `currentLevel`(즉시, 버퍼 비움), `-1`이면 자동 | `capLevelToPlayerSize`를 켜고 끌 때 차이. 작은 인라인 플레이어에서 1080p를 막을지 |
| `hlsjs-mms` | iOS 17.1 이상 WKWebView | hls.js + ManagedMediaSource, `video.disableRemotePlayback = true` | WKWebView에서 실제로 되는지, AirPlay와 백그라운드 동작. **앱 최소 iOS가 15.0이라 이 방법만으로는 모든 기기를 덮지 못한다** |
| `swap` | iOS 전 버전 | 화질별 단일 재생목록으로 `src`를 바꾸고 `loadedmetadata`에서 위치를 되살린다 | 바꿀 때 끊기는 시간, 붙여 둔 `<track>`이 유지되는지 |

**자막 표시 세 가지** (`web/subs/`)

| 방식 | 구현 | 장단점 |
|---|---|---|
| `native` | `<track kind="subtitles">`를 기본 렌더러로 표시 | 가장 단순하다. 스타일은 `::cue` 정도만 바꿀 수 있고 기기마다 모양이 다르다 |
| `custom` | `track.mode = 'hidden'`과 `cuechange` 이벤트로 DOM 오버레이에 직접 그린다 | 모양이 기기마다 같고, 설정 UI와 웹 안 전체화면에서도 유지된다 |
| `hls` | 재생목록의 자막 렌디션(hls.js `subtitleTracks`, iOS 기본) | iOS 기본 전체화면에서도 자막이 보일 가능성이 있다 |

**측정 HUD와 비콘** (`web/hud/`)

- 화면 위 HUD에 다음을 보인다.
  - 엔진, 엔진이 말하는 화질과 실제 `videoHeight`
  - 앞으로 쌓인 버퍼(`video.buffered`), 대역폭 추정(`hls.bandwidthEstimate`)
  - 끊김 횟수와 시간, 떨어진 프레임(`getVideoPlaybackQuality()`)
  - 지금 자막과 예정 자막
- 다음 이벤트를 `navigator.sendBeacon('/beacon')`으로 보낸다: 첫 프레임까지 시간, `waiting`→`playing` 구간, 화질 변경(요청 시각과 반영 시각), 자막 큐 표시 시각과 예정 시각의 차이, 오류.
- 이벤트마다 `run` ID, 기기 정보(UA, OS 버전, WebView/Chrome 버전, DPR)를 붙인다.
- hls.js에서는 CMCD를 켜(`cmcd: { sessionId: run, contentId }`) 서버 로그와 클라이언트 이벤트를 같은 세션 ID로 맞춘다.

**선택값 저장** (질문 5): 수동 화질과 자막 언어를 `localStorage`에 저장한다. 읽고 쓰는 곳은 모두 try/catch로 감싸고, 실패하면 자동으로 되돌린다.

UI는 시안을 따라 하지 않고 단순한 컨트롤 패널로 만든다(화질 버튼, 자막 언어 선택, 가로 모드 버튼). [자동 번역] 메뉴가 비활성으로 보이는 처리는 기술 위험이 없어 데모에서 뺀다.

### 4.4 앱 셸 (앱 대역) — hiand-app `lib/main_video_lab.dart`

새 앱을 만들지 않는다. hiand-app에 진입점 파일 하나만 더해 실제 `AppWebView`를 그대로 쓴다. 그래야 WKWebView 설정(`allowsInlineMediaPlayback: true`, `mediaTypesRequiringUserAction: {audio}`)과 Android 합성 방식이 운영과 같아진다. HIAND-1256의 시험 진입점들처럼 로컬 spike 브랜치(`spike/HIAND-1518-video-lab`)에만 두고 커밋하지 않는다.

| 항목 | 내용 |
|---|---|
| 실행 (iOS) | `flutter run -t lib/main_video_lab.dart --dart-define=LAB_URL=http://<맥 IP>:8080/`. Info.plist에 `NSAllowsLocalNetworking`이 이미 있고, HIAND-1256 때 같은 방식으로 맥 서버에 붙었다 |
| 실행 (Android) | `adb reverse tcp:8080 tcp:8080` 후 `LAB_URL=http://127.0.0.1:8080/`. `network_security_config.xml`이 `127.0.0.1` 평문만 허용하므로 앱 설정을 고칠 필요가 없다 |
| JS 채널 `VideoLab` | `AppWebView.javaScriptChannels`에 등록한다. 메시지 `{type:"orientation", value:"landscape"\|"portrait"\|"auto"}` → `SystemChrome.setPreferredOrientations`와 몰입 모드 |
| 네이티브 기준선 (P2) | `{type:"nativePlayer", url}` → 기존 `core/widgets/full_screen_video_player.dart`(Flutter `video_player`: iOS AVPlayer, Android ExoPlayer)로 같은 HLS를 연다. 웹뷰 결과가 나쁠 때 비교할 기준(2차 라이브의 네이티브 플레이어 검토와 연결) |

앱 셸에서 하지 않는 것: 선택값을 앱 저장소에 두는 브리지. 웹 `localStorage`로 충분한지(E7)를 먼저 보고, 부족하면 그때 더한다.

### 4.5 자막 생성 파이프라인 (BE 자막 생성 대역, P1) — `subtitle-pipeline/`

Python CLI 몇 개로 만든다. 자동 실행이나 저장소 연동은 하지 않고, 품질, 생성 시간, 비용을 재는 것이 목적이다.

```
audio.wav ─▶ stt.py ─▶ words.json ─▶ build_cues.py ─▶ ko.vtt (큐 ID·시간 확정)
                                                     └─▶ translate.py --engine aws|claude ─▶ {en,ja,zh-Hans,zh-Hant,es}.ai.vtt
                                                                                             └─▶ eval/ (CER, MQM 표본지)
```

- **입력**: 직접 녹음한 3~5분짜리 "모의 라이브"를 쓴다. 권리 문제가 없고, 어려운 경우를 일부러 넣을 수 있다.
  - 두 사람이 겹쳐 말하는 구간, 배경음악
  - 가상의 멤버·팬덤·곡 이름, 웃음, 노래 한 소절
  - 손으로 받아 적은 정답 원고(CER 계산용)
- **STT**
  - A안: AWS Transcribe ko-KR 배치 + 사용자 어휘. 사내 선례는 `tbl-infra/functions/dayoff/transcribe-captions-start`.
  - B안(선택): 로컬 Whisper 계열(whisper.cpp 또는 faster-whisper). 음악·무음 구간에서 없는 문장을 지어내는 문제가 있어 VAD(Silero 등)로 발화 구간만 넣는다.
- **큐 만들기**: 사내 `extract_ivs_captions.py`의 묶기·`fix_end_times` 규칙(끝에 1.5초 여유, 최소 1.0초, 다음 큐 시작에서 자름)을 출발점으로 쓴다. 줄 길이와 초당 글자 수는 Netflix Timed Text Style Guide의 언어별 기준을 따른다.
- **번역**: 큐 ID와 시간은 그대로 두고 글자만 바꾼다. 그래서 싱크는 STT 단계가 정한다.
  - A안: AWS Translate + 사용자 용어. 사내 relay-server 선례가 있고, 간체(`zh`)를 더해야 한다.
  - B안: Claude API(`claude-opus-5-5`)를 Message Batches로 보낸다(비동기, 50% 비용). 구조화 출력(`output_config.format`, JSON 스키마)으로 `[{id, text}]`를 받는다.
    - 큐 20~30개 창 단위로 보내고, 앞뒤 큐는 문맥으로만 준다.
    - 받은 결과의 ID 집합과 개수를 검사하고, 다르면 그 창만 다시 보낸다.
    - 응답의 `stop_reason`이 `refusal`인지 확인한다.
    - 용어 사전은 프롬프트에 넣는다.
    - 모델과 effort는 비용·품질을 보고 바꿀 수 있는 변수로 둔다.
- **평가**
  - 한국어 STT: CER(글자 오류율, 한국어는 단어 기준 WER보다 적합하다).
  - 번역: MQM 방식 표본 검수(언어마다 큐 30개, 정확성·유창성·용어 오류를 심각도별로). 참조 번역이 없으니 자동 지표가 필요하면 참조 없는 품질 추정 모델(CometKiwi)을 보조로 쓴다.
  - 영상 1분당 생성 시간과 비용.
- **미리 필요한 것**: AWS 자격(Transcribe·Translate)과 Anthropic API 키, 언어별 검수자. 이 부분은 BE 몫이라 relay-server를 만든 개발자(GitHub dongwook-gn)와 재사용 범위를 먼저 상의한다.

## 5. 실험 목록

P0은 11/27(금) 답변 전에, P1은 다음 주에, P2는 필요할 때 한다.

| ID | 질문 | 조건 | 지표 | 통과 기준(팀이 정한 값, 바꿀 수 있음) | 우선 |
|---|---|---|---|---|---|
| E1 | iOS 자동 화질 | `engine=native`, `ladder=4`, `step-down`·`outage` | 화질 변화 시점, 끊김 횟수·시간 | 대역폭이 내려가면 끊기기 전에 화질이 내려가고, 회복 뒤 다시 올라간다 | P0 |
| E2a | iOS 수동 고정 (MMS) | `engine=hlsjs-mms`, iOS 17.1 이상 | 고정 유지, 바꾸는 데 걸린 시간, 검은 화면 | 고정이 유지되고, 바꾸기가 1초 안에 검은 화면 없이 된다 | P0 |
| E2b | iOS 수동 고정 (교체) | `engine=swap`, iOS 17.1 미만 포함 | 끊기는 시간, 위치 오차, 자막 유지 | 끊김 2초 이하, 위치 오차 0.5초 이하, 자막이 이어진다 | P0 |
| E3 | Android 자동·수동 | `engine=hlsjs`, `nextLevel`·`currentLevel` 비교 | 바꾸는 데 걸린 시간, 끊김 | `nextLevel`이 끊김 없이 다음 세그먼트에 반영된다 | P0 |
| E4 | 자막 싱크 | `subs=native\|custom\|hls`, 화질 변경 전후 | 큐 표시 시각 − 예정 시각 | ±200ms 안 | P0 |
| E5 | 사다리 두 단계 vs 네 단계 | `ladder=2` vs `4`, `step-down`·`lte-trace` | 끊김 비율(끊긴 시간 / 재생 시간), 화질 변경 횟수 | 차이가 크면 BE 사다리에 낮은 단계를 넣자고 제안한다 | P0 |
| E6 | 가로·전체화면 | 기본 전체화면(`webkitEnterFullscreen`) vs 앱 회전 + 웹 안 꽉 찬 화면 | 설정·자막 UI 유지, 자막 표시 | 앱 회전 방식에서 UI와 자막이 유지된다 | P1 |
| E7 | 선택값 저장 | 다른 영상, 앱 재시작, 웹뷰 다시 만들기 | 저장값 유지 | 세 경우 모두 유지된다 | P0 |
| E8 | 서명 쿠키 | 같은 출처 데모 쿠키 → (BE와) dev CloudFront | 세그먼트·VTT 요청에 쿠키가 붙는지 | hls.js와 iOS 기본 플레이어 모두 붙는다 | P1 |
| E9 | 자막 생성 품질 | 4.5 파이프라인, STT 2안 × 번역 2안 | CER, MQM 오류 수, 1분당 시간·비용 | 기준은 기획이 정한다(공개 전 검수가 필요한지 판단하는 근거) | P1 |
| E10 | 네이티브 기준선 | Flutter `video_player`로 같은 HLS | 끊김, 화질 변화 | 웹뷰 결과와 비교만 한다 | P2 |

## 6. 측정 방법

**정답을 세 곳에서 맞춘다.**

1. **서버 요청 로그와 CMCD**: 실제로 어떤 렌디션의 세그먼트를 언제 받았는지 보여준다. 플레이어 보고와 상관없는 사실이다.
2. **클라이언트 비콘**: 플레이어가 무엇을 보여줬다고 말하는지(`videoHeight`, 끊김, 큐 표시)를 기록한다.
3. **화면 녹화**: iPhone 화면 기록이나 QuickTime, Android `scrcpy --record`로 60fps 녹화한다. 구워 넣은 화질 표시와 타임코드를 프레임 단위로 넘겨 보며 바꾸는 시간, 검은 화면, 자막 어긋남을 잰다.

셋이 다르면 녹화를 기준으로 하고, 다른 이유를 결과에 적는다.

**지표 정의**

- 첫 프레임까지 시간: 재생 요청부터 첫 `playing`까지.
- 끊김 비율: `waiting`부터 `playing`까지의 합 ÷ 재생 시간.
- 바꾸는 데 걸린 시간: 화질을 누른 시각부터 새 화질이 화면에 나온 시각까지(녹화 기준).
- 끊기는 시간: 그동안 화면이 멈추거나 검었던 시간.
- 자막 어긋남: 큐가 화면에 나온 시각 − 큐 시작 시각.
- 1분당 받은 바이트: 비용 추정용.

이 항목들은 ITU-T P.1203(적응형 스트리밍 체감 품질 모델)이 쓰는 입력(끊김, 화질 변화)과 맞춘 것이다.

## 7. 기기·환경과 실행 절차

| 구분 | 기기 | 이유 |
|---|---|---|
| iOS (MMS 가능) | iPhone, iOS 17.1 이상 1대 | E2a |
| iOS (MMS 불가) | iOS 15~17.0 실기기, 없으면 시뮬레이터(기능 확인만) | 앱 최소 iOS가 15.0이라 E2b 경로가 필요하다 |
| Android | Galaxy Z Flip3(HIAND-1256 측정 기기) | 이전 측정과 비교 가능 |
| Android 저사양 (P1) | Android 9~10 기기 | minSdk 28 |
| 개발용 | 데스크톱 Chrome·Safari | 개발만 하고 결과에는 넣지 않는다 |

실행 절차:

1. 맥에서 `origin` 서버를 띄우고, 프로필과 실행 ID를 정한다.
2. 앱 셸로 실행 순서표의 URL을 연다.
3. 조건마다 3회 반복한다.
4. 회차마다 OS, WebView/Chrome 버전, 네트워크(Wi-Fi 또는 adb), 앱 커밋을 `results/runs.csv`에 적는다.
5. `results/summarize.mjs`로 `requests.jsonl`과 `beacons.jsonl`을 조건별 표로 묶는다.

## 8. 결과에서 결정으로

| 결과 | FE 결론 | 누가 결정하나 |
|---|---|---|
| E2a 통과, 앱 최소 iOS를 17.1로 올릴 수 있음 | 모든 플랫폼에 hls.js 엔진 하나 | 앱(최소 iOS 버전) |
| E2a 통과, 최소 iOS는 그대로 | iOS 17.1 이상은 hls.js, 그 미만은 `swap` 또는 자동만 | 기획(iOS 구버전에서 수동을 뺄지) |
| E2a 실패, E2b 끊김 허용 범위 | iOS 수동은 `swap`으로 하고, 바꿀 때 짧게 멈추는 것을 기획이 받아들임 | 기획 |
| E2a·E2b 모두 실패 | iOS는 자동만, 또는 네이티브 플레이어(E10) 검토 | 기획·앱 |
| E5에서 두 단계 사다리의 끊김이 뚜렷이 많음 | BE 사다리에 480p·360p를 넣고, 메뉴는 1080p/720p 유지 | BE |
| E4 `native`가 기기마다 다름 | 자막은 `custom` 방식을 표준으로 | FE |
| E6 기본 전체화면에서 UI·자막이 사라짐 | 가로 모드는 앱 회전 + 웹 안 꽉 찬 화면 | 앱·FE |
| E7 실패 | 앱 저장소 브리지 추가 | 앱 |
| E9 품질이 기획 기준 미달 | 공개 전 검수 단계, 또는 번역 방식 변경 | 기획·BE |

## 9. 일정

| 언제 | 할 일 | 산출물 |
|---|---|---|
| 11/26(목) 오후 | ffmpeg 설치, 픽스처 두 벌, 오리진 서버, 시험 페이지(엔진 4종, `custom` 자막, HUD), 앱 셸 | 데모 실행 가능 |
| 11/27(금) 오전 | P0 실험(E1·E2a·E2b·E3·E4·E5·E7), 조건별 3회 | `results/` |
| 11/27(금) 오후 | 결과 표 정리, 스레드 공유, HIAND-1518 갱신 | 된다 / 안 된다 / 조건부 표 |
| 다음 주 | P1(E6·E8·E9, 저사양 Android), 필요하면 P2 | 결정 표(8절) 채우기 |

하루 안에 P0을 다 못 하면 E2a·E2b·E4를 먼저 하고, E5·E7은 다음 주로 넘긴다.

## 10. 한계와 위험

- 맥 서버와 Wi-Fi는 실제 CDN과 다르다. 지연 시간과 연결 재사용이 달라서 첫 프레임까지 시간은 참고로만 본다.
- 합성 영상은 압축이 쉽다. 비트레이트와 화질 체감은 Tears of Steel로 다시 본다.
- 시뮬레이터 결과는 기능 확인으로만 쓴다(MMS·디코딩 성능이 실기기와 다르다).
- 결론은 시험한 OS·WebView 버전에만 해당한다. 버전을 결과와 함께 남긴다.
- 데모 쿠키는 같은 출처만 본다. 교차 사이트(ITP 등) 동작은 실제 도메인에서 BE와 따로 본다(E8).
- E9는 FE 혼자 끝낼 수 없다. AWS·API 자격, 검수자, 용어 사전이 있어야 한다.

## 11. 참고

사내:
- Confluence [미디어 경로·미디어 처리 검토](https://genesisnest.atlassian.net/wiki/spaces/HIAND/pages/2683961665): VOD=HLS, 서명 쿠키, WebView 재생 시험 항목
- `genesisnest/tbl-fandom-live-relay-server`: README(Transcribe Streaming → Translate → IVS PutMetadata), `docs/superpowers/specs/2026-05-11-batch-caption-design.md`, `scripts/extract_ivs_captions.md`·`.py`
- `genesisnest/tbl-infra` `functions/dayoff/transcribe-captions-start`, `transcribe-to-mediaconvert-id3`
- `specs/HIAND-1256-blocked-decisions/source-hiand-app-community-webview-20261126-0024.md`: 웹뷰 영상 측정 방식, iOS 인라인 재생 설정, Range 요구
- hiand-app `lib/core/webview/app_web_view.dart`, `android/app/src/main/res/xml/network_security_config.xml`, `ios/Runner/Info.plist`

표준·도구:
- RFC 8216 (HTTP Live Streaming), Apple HLS Authoring Specification for Apple Devices
- hls.js API(`levels`, `currentLevel`, `nextLevel`, `autoLevelEnabled`, `capLevelToPlayerSize`, `cmcd`), WebKit ManagedMediaSource(Safari 17.1)
- CTA-5004 Common Media Client Data(CMCD), ITU-T P.1203
- W3C WebVTT, Netflix Timed Text Style Guide
- 대역폭 트레이스: Ghent 4G/LTE logs(van der Hooft et al., 2016), Norway HSDPA(Riiser et al., 2013), Pensieve(Mao et al., SIGCOMM 2017)
- 평가: CER, MQM, CometKiwi
- 방법: XP 스파이크(시간을 정한 버리는 실험), xUnit Test Patterns(Meszaros)의 Fake·Stub

## 부록 A. 폴더 구조

```
hiand-video-lab/
├── README.md                 # 준비물, 실행법, 실험 순서
├── fixtures/
│   ├── make-sources.sh       # 측정용 합성 영상, Tears of Steel 자르기
│   ├── make-ladder.sh        # ladder-2·ladder-4 × fmp4·ts, 화질별 단일 재생목록, 자막 렌디션
│   └── subtitles/            # 6개 언어 WebVTT (예정 시각이 적힌 큐)
├── origin/
│   ├── server.mjs            # 의존성 없는 Node http 서버
│   └── profiles.json
├── web/
│   ├── player/               # engine.ts, native.ts, hlsjs.ts, hlsjs-mms.ts, swap.ts
│   ├── subs/                 # native.ts, custom.ts, hls.ts
│   ├── hud/                  # hud.ts, beacon.ts
│   └── pages/                # index(실행 순서표), lab
├── subtitle-pipeline/        # P1: stt.py, build_cues.py, translate.py, to_vtt.py, eval/
├── app-shell/
│   └── main_video_lab.dart   # hiand-app lib/에 복사해 쓰는 원본과 실행법
└── results/                  # runs.csv, requests.jsonl, beacons.jsonl, 녹화, summarize.mjs
```

## 부록 B. 콘텐츠 API 응답 초안 (BE와 합의 전 제안)

지금 계약(`LoungePostInfoResponse.content`)에 필드를 더하는 모양이다. 데모 서버는 이 모양을 그대로 돌려주고, 결과와 함께 BE에 제안한다.

```json
{
  "content": {
    "playbackUrl": "http://<host>:8080/media/ladder-4/fmp4/master.m3u8",
    "playbackType": "HLS",
    "isLiveReplay": true,
    "subtitles": [
      { "language": "KO", "url": ".../subtitles/ko.vtt",       "source": "UPLOADED" },
      { "language": "EN", "url": ".../subtitles/en.ai.vtt",    "source": "AI" },
      { "language": "ZH_HANS", "url": ".../subtitles/zh-hans.ai.vtt", "source": "AI" }
    ]
  }
}
```

- `playbackType`(제안): `HLS`이면 재생 방식을 고르고, 예전 MP4 주소면 `<video src>`로 재생한다.
- `isLiveReplay`(제안): [자동 번역] 메뉴를 켤지 정한다.
- `subtitles[].source`(제안): `UPLOADED`면 어드민이 올린 자막, `AI`면 자동 생성 자막이다. 메뉴의 위치와 이름을 이 값으로 정한다.
