# hiand-video-lab 계약

레인 사이의 약속이다. **감독자(`t1h`)만 고친다.** 레인은 읽고 따르며, 모호하거나 바꿔야 하면 감독자에게 질문한다(5절).
배경과 이유는 `docs/demo-design.md`, 진행 방식은 `docs/parallel-plan.md`에 있다. 타입의 원본은 `web/shared/contract.ts`다.

## 1. 레인과 소유

| 레인 | 브랜치 / 위치 | 쓰는 곳(이 밖은 고치지 않는다) |
|---|---|---|
| 감독자 | `main` | `CONTRACT.md`, `briefs/`, `docs/`, `contract/`, `scripts/`, `web/shared/`, 루트 설정(`package.json`, `vite.config.ts`, `playwright.config.ts`, `tsconfig.json`, `.gitignore`) |
| L1 `be-stub` | `lane/be-stub` | `fixtures/`, `origin/`, `results/summarize.mjs`, `results/README.md` |
| L2 `player` | `lane/player` | `web/player/`, `web/pages/`, `web/index.html`, `web/lab.html` |
| L3 `subs-hud` | `lane/subs-hud` | `web/subs/`, `web/hud/`, `web/subs-test.html` |
| L4 `app-shell` | `~/Workspace/demos/hiand-video-lab-app` (hiand-app 복제본) `spike/HIAND-1518-video-lab` | `lib/main_video_lab.dart`, `video-lab/` |

## 2. 공통 규칙

- 의존성을 더 깔지 않는다(네트워크 설치 금지). 필요하면 감독자에게 질문한다. `package.json`은 감독자 소유다.
- 커밋은 자기 브랜치에만 한다. push, merge, rebase, 다른 브랜치 checkout은 하지 않는다.
- 다른 레인과 직접 이야기하지 않는다. 메시지는 감독자에게만, 한 방향으로 보낸다.
- `sleep`으로 기다리지 않는다. 서버가 필요한 확인은 시험 코드 안에서 띄우고 끝낸다(Playwright `webServer`, `node:test`).
- 확인은 자기 Bash에서 돌리고 종료 코드로 판단한다.

## 3. 미디어 경로와 표시 규칙

서버 경로 `/media/`는 미디어 폴더에 대응한다. dev/preview는 `LAB_MEDIA_DIR`, 없으면 `media/`, 그것도 없으면 `.seed-media/`를 쓴다.

```
media/
├── <src>/ladder-<2|4>/<fmp4|ts>/
│   ├── master.m3u8              # 자막 렌디션 없음
│   ├── master-subs.m3u8         # EXT-X-MEDIA TYPE=SUBTITLES 포함 (subs=hls용)
│   ├── master-<height>p.m3u8    # 렌디션 하나만 든 마스터 (swap 엔진용)
│   ├── <height>p/index.m3u8, init_*.mp4, seg_*.m4s|.ts
│   └── subs/<lang>/index.m3u8   # HLS 자막 렌디션 (세그먼트별 VTT + X-TIMESTAMP-MAP)
└── subtitles/<lang>.vtt         # 따로 붙이는 자막. AI 자막은 <lang>.ai.vtt
```

- `<src>`: `pattern`(합성 측정용, P0), `tos`(Tears of Steel, P1). `<height>`: 1080, 720, 480, 360. `ladder-2`는 1080·720만 둔다.
- `<lang>` 파일 이름: `ko`, `en`, `ja`, `zh-hans`, `zh-hant`, `es`. 계약의 `ServiceLanguage`(`KO`…`ZH_HANT`)와 짝이다.
- 렌디션 표시는 왼쪽 위 색 상자다: 1080p 빨강, 720p 초록(lime), 480p 파랑, 360p 노랑. 시간은 `testsrc`의 타임스탬프를 쓴다. 이 ffmpeg에는 `drawtext`가 없다.
- 인코딩 규칙(L1): GOP 2초 고정, 장면 전환 키프레임 끔, 세그먼트 6초, CBR(`-minrate`=`-b:v`=`-maxrate`, `nal-hrd=cbr`)로 실제 크기가 BANDWIDTH와 맞게 한다. 예시는 `scripts/make-seed.sh`.
- 자막 큐 ID는 `c<초 두 자리>` 형식이고, 문장 앞에 예정 시각 `[SS.s]`를 적는다(녹화로 어긋남을 잰다).

## 4. 서버 경로와 포트

| 경로 | 응답 | dev/preview (감독자 `vite.config.ts`) | 실험용 origin (L1 `origin/server.mjs`) |
|---|---|---|---|
| `/`, `/lab.html`, `/subs-test.html` | 페이지 | Vite | `dist/web` 정적 서빙 |
| `/media/**` | 위 3절. MIME(`.m3u8` `application/vnd.apple.mpegurl`, `.m4s`·`.mp4` `video/mp4`, `.ts` `video/mp2t`, `.vtt` `text/vtt`), Range 206 | 있음 | 있음 + 대역폭 프로필 + 요청 로그 |
| `GET /api/contents/:id` | `contract/content-<id>.json` 그대로 | 있음 | 있음 |
| `POST /beacon` | 본문(JSON 한 줄)을 jsonl에 덧붙이고 204 | `results/beacons-dev.jsonl` | `results/beacons.jsonl` |
| `GET /admin/profile?name=…` | 대역폭 프로필 바꾸기 | 없음 | 있음 |

- 대역폭 프로필: 미디어 요청의 쿼리 `profile=` 또는 `/admin/profile`로 정한다. 이름은 `none`, `steady-10m`, `step-down`, `outage`, `lte-trace`(정의는 `docs/demo-design.md` 4.2).
- origin 요청 로그 `results/requests.jsonl` 한 줄: `{t, method, path, status, bytes, ms, range?, rendition?, segment?, sid?, cmcd?, profile}`. `cmcd`는 쿼리 `CMCD=`를 풀어 넣는다(CTA-5004 키 그대로).
- 포트: origin 실험 8080, L1 시험 8181, L2 e2e 8282(`LAB_TEST_PORT`), L3 e2e 8383, dev 5173.

## 5. 메시지 (워커 → 감독자 `t1h`)

```bash
hc send t1h "[<lane>] done: <한 줄 요약> / commits: <첫 sha>..<마지막 sha> / checks: <돌린 확인과 결과>"
hc send t1h "[<lane>] question: <질문 하나>"   # 보낸 뒤 그 질문에 걸린 일은 멈추고 답을 기다린다
```

질문은 레인당 두 번까지다. 그 뒤에는 가장 단순한 쪽으로 정하고, done 메시지에 "가정: …"으로 적는다.

## 6. 레인별 완료 기준

| 레인 | 끝났다는 증거 |
|---|---|
| L1 | `pnpm fixtures`로 `pattern`의 ladder-2·ladder-4 × fmp4·ts가 생기고, 렌디션 사이 키프레임 시각이 같다(ffprobe). `pnpm test:origin` 통과: MIME, Range 206, `step-down` 프로필의 실측 속도, API·비콘 응답, 요청 로그 한 줄의 모양 |
| L2 | `pnpm typecheck`, `pnpm test` 통과. `LAB_TEST_PORT=8282 pnpm e2e` 통과: `engine=hlsjs`에서 화질 4개 인식, 720 고정 후 `videoHeight`가 720, `auto` 복귀. `swap`이 화질을 바꾼 뒤 재생 위치를 0.5초 안으로 되살림 |
| L3 | `pnpm typecheck`, `pnpm test` 통과(큐 시각·어긋남 계산). `LAB_TEST_PORT=8383 pnpm e2e` 통과: `subs-test.html`에서 `custom` 자막이 예정 시각 ±200ms 안에 보이고, 비콘 본문이 `BeaconEvent` 모양과 같음 |
| L4 | 복제본에서 `flutter analyze lib/main_video_lab.dart` 통과. 실행 명령을 `video-lab/RUN.md`에 적음 |

## 7. 계약 변경 기록

- 2026-11-26: `LabParams`에 선택 필드 `quality`(`'saved'` | `LevelChoice`, 기본 `saved`)와 `cap`(기본 false)을 더했다. 쿼리 `quality=`, `cap=1`로 받는다. 이유는 player 리뷰다. ABR 실험이 저장된 수동 화질에 오염되고, `cap` 조건이 비콘에서 구분되지 않았다.
- 2026-11-26: origin은 `?profile`이 붙은 `.m3u8`을 줄 때 안의 상대 URI에 같은 `profile`을 이어 붙인다(be-stub 구현).
- 2026-11-26: 비콘 `cue`의 `offsetMs`는 phase와 관계없이 큐 시작 기준이다. 자막 어긋남 집계는 `shown`만 쓴다.
- 2026-11-26: `/lab`은 master 재생목록 주소(`master*.m3u8`)에 `profile`과 함께 `sid=<session>`을 붙인다. origin은 `sid`도 하위 URI에 이어 붙이고, 프로필 시계와 요청 로그를 `sid` 기준으로 나눈다. 이유는 be-stub 리뷰다. iOS `native`·`swap`은 CMCD를 보내지 않아 회차가 섞였다.
- 2026-11-26: e2e(Playwright)는 `LAB_MEDIA_DIR`가 없으면 `.seed-media`(12초)를 쓴다. `media/`가 생겨도 시험 기대값은 씨앗 미디어 기준이다.
- 2026-11-26: origin 요청 로그 한 줄에 선택 필드 `aborted`(boolean)를 더한다. 응답 도중 클라이언트가 끊으면 `aborted: true`, `status`는 실제로 보낸 값 그대로, `bytes`는 그때까지 보낸 양이다.
- 2026-11-26(P3): `/lab.html`에 자동 진행 쿼리 `actions`(첫 playing 뒤 `초:화질[:i]` 목록), `dur`(초), `next`(같은 출처 주소)를 더했다. `/auto.html`은 실험 묶음·엔진·반복·길이를 받아 조건을 차례로 돈다(E7 제외). L2 레인이 끝나 `web/pages/`의 이 부분과 `web/auto.html`은 감독자가 맡는다.
- 2026-11-26(P3): `SubsKind`에 `frame`을 더했다. 숨김 트랙의 큐를 `requestVideoFrameCallback`(없으면 `requestAnimationFrame`) 프레임 시계로 그리는 custom 변형이다. iOS WKWebView의 `cuechange`가 약 250ms 단위로 와서 custom 자막이 늦게 뜨는지 비교하려는 것이다. 구현은 L5 `subclock` 레인(`web/subs/frame.ts`)이 맡는다.
- 2026-11-26(추가 검증 1·2): `/lab.html`에 `holds`·`holdMs`(그 미디어 시각에 멈춰 둠)와 `fs=native|element|web`(첫 playing에 전체화면 시도)를 더했다. `/seq.html?plan=i18n|fs-web|fs-native|fs-element|fs-tap`이 조건을 차례로 돈다. `fs-tap`은 25초 멈춰 두고 사람(또는 adb 탭)이 전체화면 버튼을 누르게 한다. `/i18n-test.html`은 lang별 한자 모양을 보이고, `mode=track`이면 같은 글자를 기본 `<track>`(srclang별)로 띄운다. 바탕 영상은 `web/public/glyph-bg.mp4`다.
