# HIAND-1518 데모(hiand-video-lab) 병렬 제작 설계 — Herdr

| 항목 | 내용 |
|---|---|
| 대상 | [데모 설계안](./demo-design-20261126-1216.md)의 P0 범위를 만드는 일(구현). 실기기 실험은 사람이 한다 |
| 작성 | 2026-11-26 13:54 |
| 상태 | 설계안. 아직 실행하지 않았다 |
| 기준 문서 | herdr 저장소 `README.md` §3, `docs/03-agent-workflows.md` §2·§4·§5, `docs/05-stage2-scaling.md` §2.3·§4 |
| 확인한 환경 | hc 0.1.22, Claude Code 2.1.326(OSC 7501 기본 지원), codex-cli 0.172.0, 감독자 터미널 `t1h`(space `herdr`) |

## 1. 결론

**쓰는 사람 넷이 각자 자기 작업 공간(worktree)에서 동시에 만들고, 감독자 하나가 결과를 받아 차례로 합친다.**

- 쓰는 에이전트 4개(Claude Code), 각자 worktree와 Space를 하나씩 갖는다 — 패턴 1·A
- 감독자(지금 이 Claude, `t1h`)가 계약을 먼저 정하고, 워커를 띄운 뒤 턴을 끝낸다. 완료 소식은 워커가 `hc send`로 알린다 — 패턴 2·B-1
- 레인이 끝날 때마다 Codex가 읽기 전용으로 독립 리뷰를 한다 — docs/03 §3.2 페어링
- 사람은 사이드바에서 `Blocked`와 `Done`만 처리하고, 실기기 실험을 맡는다 — 패턴 C
- 오래 걸리는 스크립트(인코딩, 서버)는 각자 터미널로 띄워 상태를 사이드바에 보인다 — 패턴 5

## 2. 왜 이 모양인가

| 데모의 성질 | 고른 패턴 | 근거 |
|---|---|---|
| 서로 다른 폴더를 동시에 쓴다(BE 대역, 재생 방식, 자막·HUD, 앱) | worktree ↔ Space 격리, 쓰는 에이전트 하나에 worktree 하나 | README 패턴 1, docs/03 §4 A, §5.1 "동일 디렉터리 쓰기 충돌" |
| 레인끼리 인터페이스를 공유한다 | 감독자가 계약을 먼저 쓰고, 워커는 그 계약대로 만든다 | docs/05 §2.3 감독자–워커 |
| 감독자가 LLM이다 | 비동기 콜백(워커 → 감독자 한 방향), 감독자는 기다리지 않는다 | docs/03 §4 B-1, docs/05 §2.3 표 "sleep 폴링 금지" |
| 오늘 안에 합쳐야 하고 틀리면 실험이 무의미하다 | 다른 회사 모델(Codex)의 독립 리뷰 | docs/03 §3.2 "Claude Code(설계·구현) + Codex(독립 리뷰어)" |
| 사람은 한 명이고 실기기도 사람 손이 필요하다 | 인박스 트리아지, 동시 쓰기 에이전트는 4개까지 | docs/03 §4 C, docs/04 Q4(한 번에 5~6개는 혼란) |
| ffmpeg 인코딩과 로컬 서버가 오래 돈다 | 독립 터미널 + OSC 7501로 상태 표시 | README 패턴 5, docs/03 §5.2 래퍼 |

뺀 패턴과 이유:

- **README 패턴 3(UI 커스터마이징 Mod)**: 데모와 관계가 없다. 실험 현황판 Mod는 들이는 수고에 비해 얻는 게 적다.
- **패턴 4·D(원격 VPS + 모바일)**: 실기기가 맥과 같은 Wi-Fi(iOS)와 USB `adb reverse`(Android)로 붙어야 하고, 원격을 끼우면 측정에 네트워크 변수가 섞인다. 인코딩도 3분짜리라 가볍다. 자리를 비울 때 모바일 앱으로 승인하는 것만 선택으로 남긴다.
- **hiand-fe VM 야간 레인**: 쓰지 않기로 했다.
- **Claude Code 내장 서브에이전트로 레인 구성**: 끝날 때까지 안이 보이지 않고 사람이 끼어들 수 없다(docs/03 §3.1 표). 레인 안에서 잠깐 읽기 전용으로 찾아볼 때만 쓴다.

## 3. 레인

```text
                  사람 (인박스: Blocked → Done, 실기기 실험)
                                  │
        ┌─────────────── 감독자 t1h (space: herdr) ───────────────┐
        │  P0 계약·골격 → 워커 띄우고 턴 종료 → 콜백 → 리뷰 → 차례로 머지 │
        └──┬──────────────┬──────────────┬──────────────┬─────────┘
   hc send │      hc send │      hc send │      hc send │   (워커 → 감독자 한 방향)
   ┌───────▼─────┐ ┌──────▼──────┐ ┌─────▼───────┐ ┌────▼────────────┐
   │ L1 be-stub  │ │ L2 player   │ │ L3 subs-hud │ │ L4 app-shell    │
   │ fixtures/   │ │ web/player/ │ │ web/subs/   │ │ hiand-app       │
   │ origin/     │ │ web/pages/  │ │ web/hud/    │ │ lib/main_video_ │
   │             │ │             │ │             │ │ lab.dart        │
   └──────┬──────┘ └──────┬──────┘ └──────┬──────┘ └───────┬─────────┘
          ▼               ▼               ▼                ▼
     rv-be (Codex)   rv-player       rv-subs          rv-app      ← 레인이 끝나면 하나씩, 읽기 전용
```

| 레인 | 하는 일(데모 설계안 절) | 쓰는 곳(소유) | 스스로 확인하고 끝낼 것 |
|---|---|---|---|
| L0 감독자 `t1h` | 계약·골격·브리프 작성, 워커 실행, 리뷰 회수, 차례로 머지, 통합 확인, 실험 순서표 | 데모 `main`의 `CONTRACT.md`, `briefs/`, 루트 설정 | 4절 단계별 |
| L1 `be-stub` | 픽스처(4.1)와 오리진 서버(4.2), `results/summarize.mjs` | `fixtures/`, `origin/`, `results/summarize.mjs` | 사다리 두 벌 생성, 렌디션 사이 키프레임 시각 일치(ffprobe), MIME·Range 206·대역폭 프로필 실측, API·비콘 응답이 계약 모양과 같음 |
| L2 `player` | 재생 방식 4종과 `/lab` 페이지 조립(4.3) | `web/player/`, `web/pages/` | Chromium에서 `engine=hlsjs`로 화질 4개 인식, 720p 고정 후 `videoHeight` 720 확인(Playwright) |
| L3 `subs-hud` | 자막 표시 3종, HUD, 비콘(4.3) | `web/subs/`, `web/hud/` | 큐 시각 계산 단위 테스트(vitest), 혼자 띄우는 시험 페이지에서 `custom` 자막이 예정 시각에 보임, 비콘이 계약 스키마와 같음 |
| L4 `app-shell` | 앱 진입점과 `VideoLab` 채널(4.4) | hiand-app worktree의 `lib/main_video_lab.dart`만 | `flutter analyze` 통과. 실기기 실행은 사람이 한다 |

L2와 L3는 같은 `web/` 아래지만 폴더 소유를 나눈다. L3는 계약의 `SubtitleRenderer`와 `HudSink` 인터페이스만 내보내고, `/lab` 조립은 L2가 한다. 그래서 두 레인이 같은 파일을 고칠 일이 없다.

## 4. 진행 단계

### P0. 계약과 골격 (감독자, 약 40분, 사람 승인 필요)

1. 사람이 할 일: `brew install ffmpeg`를 실행하고, 계약을 승인한다.
2. 데모 저장소를 만든다. `~/Workspace/demos/hiand-video-lab`에서 `git init` 후 첫 커밋에 다음을 넣는다.
   - 골격: `package.json`(Vite, TypeScript, hls.js, vitest, Playwright를 정확한 버전으로 고정), `pnpm install`, `.gitignore`(`media/`, `results/*.jsonl`)
   - `CONTRACT.md`: 폴더 소유표, 픽스처 출력 경로 규칙(`media/<ladder>/<segments>/master.m3u8`), 서버 경로와 JSON 모양(콘텐츠 API, 비콘 이벤트), TS 인터페이스(`PlaybackEngine`, `SubtitleRenderer`, `HudSink`, `BeaconEvent`), `/lab` 쿼리, 포트, 레인별 완료 기준
   - `briefs/<lane>.md`: 레인마다 목표, 소유 폴더, 입력, 출력, 스스로 할 확인, 콜백 문장
   - 워커가 네트워크 설치를 하지 않도록 의존성은 여기서 미리 깐다.
3. worktree를 만든다. 경로 규칙은 `~/.herdr/worktrees/<repo>/<branch-slug>`(docs/03 §4 A).
   - 데모: `lane/be-stub`, `lane/player`, `lane/subs-hud`
   - hiand-app: `spike/HIAND-1518-video-lab`. 로컬 전용이고 push하지 않는다.
   - 각 worktree에서 `pnpm install --offline`. pnpm store를 같이 써서 `node_modules` 중복을 줄인다(docs/03 §5.1).
4. 템플릿 두 개를 `~/.config/herdr-core/templates/`에 만든다.

| 템플릿 | command | 본문(규칙) |
|---|---|---|
| `lab-builder` | `claude --permission-mode acceptEdits --allowedTools "Bash(pnpm:*) Bash(node:*) Bash(npx:*) Bash(ffmpeg:*) Bash(ffprobe:*) Bash(flutter analyze:*) Bash(git add:*) Bash(git commit:*) Bash(git status:*) Bash(git diff:*) Bash(hc send:*)"` | 브리프와 `CONTRACT.md`를 먼저 읽는다. 소유 폴더에만 쓴다. 네트워크 설치·push·다른 레인 파일 수정 금지. 레인 브랜치에 커밋한다. 끝나면 `hc send t1h "<lane> done: <요약> / <커밋>"`, 계약이 모호하면 `hc send t1h "<lane> question: …"` 후 멈춘다. 질문은 두 번까지. `sleep`으로 기다리지 않는다 |
| `lab-reviewer` | `codex --no-daemon -m gpt-6-luna --sandbox read-only --ask-for-approval never` (`ready: quiet`) | 레인 브랜치의 diff(`main...lane/<x>`)를 `CONTRACT.md`와 데모 설계안에 대어 본다. 버그, 계약 위반, 측정을 틀리게 만드는 실수를 `file:line`과 함께 보고한다. 고치지 않는다. 마지막 줄은 `REVIEW DONE` |

5. Space를 만든다. `herdr-app do space.new`로 레인마다 worktree 폴더를 연 Space를 `focus: false`로 만든다. worktree Space는 데모 main Space 아래로 자동으로 접혀 보인다(docs/03 §4 A). main Space에는 `origin` 서버용 탭을 둔다.

### P1. 동시 제작 (워커 4개, 약 2~3시간)

감독자는 레인마다 한 줄씩 띄우고 바로 턴을 끝낸다.

```bash
hc run --bg --name l1-be --cwd ~/.herdr/worktrees/hiand-video-lab/lane-be-stub \
  --label herdr.space=<be-stub space id> --outlive-parent \
  lab-builder "briefs/be-stub.md를 읽고 시작해"
# l2-player, l3-subs, l4-app 도 같은 모양 (L4는 hiand-app worktree, 브리프 경로는 절대 경로)
```

- `--label herdr.space`가 있어야 앱 사이드바의 해당 Space에 보인다. 2026-11-24에 라벨 없이 띄운 레인이 앱에서 보이지 않았다.
- `--outlive-parent`로 감독자 세션이 끝나도 워커가 남게 한다. 대신 끝나면 반드시 `hc kill`과 `hc rm`으로 정리한다(docs/03 §5.1 좀비).
- 처음 뜬 Claude가 외부 CLAUDE.md import 대화상자에서 멈추면 사람이 답한다. 그 경우 템플릿 본문이 전달되지 않으니 감독자가 규칙과 브리프를 `hc send`로 다시 보낸다(HIAND-1256에서 겪음).
- L1의 인코딩은 OSC 7501 래퍼(docs/03 §5.2)로 감싸 별도 터미널(`hc run --bg --name encode …`)로 돌린다. 사이드바에서 `Working`·`Done`을 보기 위한 것일 뿐이다. 성공 여부는 출력 파일과 ffprobe 결과로 판단한다. `hc run` 포그라운드의 종료 코드는 믿지 않는다(2026-11-24 확인: 스크립트가 error를 보고해도 0을 돌려준다).

### P2. 리뷰와 차례로 머지 (감독자 + Codex, 레인이 끝나는 대로)

1. 콜백을 받으면 감독자는 `hc read --lines 80 <lane>`으로 결과를 읽고, 그 레인의 리뷰어를 띄운다.

   `hc run --bg --name rv-<lane> --cwd <그 레인 worktree> --label herdr.space=<id> lab-reviewer "main...lane/<x> 를 리뷰해"`

2. Codex는 샌드박스 안에서 `hc send`를 못 하므로(HIAND-1256 확인: "cannot open core lock") 감독자가 `hc wait rv-<lane>` 뒤 `hc read`로 결과를 가져온다.
3. 지적은 감독자가 그 레인 워커에게 `hc send`로 전달한다. 고치는 일은 한 번만 한다.
4. 머지는 한 번에 하나씩 이 순서로 한다(docs/05 §4 4단계 "맹목 머지 금지"). 머지할 때마다 다음 레인을 최신 `main`에 맞춘다.
   1. `be-stub`: 나머지가 실제 픽스처로 시험하려면 먼저 들어가야 한다.
   2. `subs-hud`
   3. `player`: L3 모듈을 끼워 `/lab`을 완성한다.

   `app-shell`은 hiand-app spike 브랜치에 그대로 둔다.
5. 머지할 때마다 감독자가 통합을 확인한다.
   - `hc run --bg --name origin node origin/server.mjs` → `hc wait origin --output "Listening on"`
   - `curl`로 MIME·Range 확인, Playwright(Chromium)로 `engine=hlsjs` 화질 전환 확인
   - 확인 명령은 감독자가 자기 Bash로 돌리고 종료 코드를 본다.

### P3. 실기기 실험 준비와 실행 (사람 주도, 11/27 오전)

- 감독자는 `/` 실행 순서표(실험별 URL)와 `results/runs.csv` 양식을 만들고, iOS·Android 실행 명령을 정리해 둔다.
- 사람은 앱 셸을 기기에 올려 P0 실험을 차례로 돌린다. 기기는 한 사람 손이 필요해서 이 단계는 병렬로 하지 않는다.
- 회차가 끝날 때마다 사람이 감독자에게 알리면, 감독자가 `summarize.mjs`로 표를 갱신한다.

### 정리 (머지 직후 매번)

```bash
hc kill l1-be && hc rm l1-be          # 워커·리뷰어 모두
git worktree remove ~/.herdr/worktrees/hiand-video-lab/lane-be-stub
git branch -d lane/be-stub && git worktree prune
hc ls --all                            # 남은 터미널 점검 (docs/05 §4 5단계)
```

## 5. 사람의 몫 (인박스 순서)

1. **`Blocked` 먼저**: 권한 승인, 워커 질문 중 감독자가 답하지 못하고 넘긴 것.
2. **`Done` 다음**: 감독자의 머지 요약을 보고 승인한다.
3. **`Working`은 보지 않는다.** 화면을 지켜보지 않는다(docs/03 §4 C).

정해진 순간 세 번:

| 언제 | 할 일 |
|---|---|
| P0 시작 | `brew install ffmpeg`, 계약 승인 |
| P2 각 머지 | 감독자 요약을 보고 승인 |
| P3 | 실기기 실행 |

## 6. 일정

| 언제 | 단계 | 끝났다는 신호 |
|---|---|---|
| 11/26 14:00–14:40 | P0 계약·골격·worktree·템플릿 | 사람이 계약 승인 |
| 11/26 14:40–17:30 | P1 동시 제작 | 콜백 4개 |
| 11/26 레인 완료마다 – 19:00 | P2 리뷰·머지·통합 확인 | `main`에서 `/lab`이 Chromium으로 돎 |
| 11/27 09:00–12:00 | P3 실기기 실험 | `results/` 표 |
| 11/27 오후 | 결과 공유(HIAND-1518) | 스레드에 결과 표 |

늦어지면 먼저 줄일 것: L3의 `hls` 자막 방식, L2의 `hlsjs-mms`(iOS 17.1 이상 기기가 없을 때). 마지막까지 남길 것: `native`·`swap`·`hlsjs` 엔진, `custom` 자막, 측정(HUD·비콘·요청 로그).

## 7. 함정과 막는 법

| 함정 | 막는 법 |
|---|---|
| 같은 파일을 두 레인이 고침 | 폴더 소유를 계약에 박는다. `/lab` 조립은 L2만 한다 |
| 계약이 레인 도중 바뀜 | 계약 변경은 감독자만 한다. 바꾸면 `main`에 커밋하고 모든 레인에 `hc send`로 알린 뒤 맞추게 한다 |
| 워커끼리 대화, 폴링 | 메시지는 워커 → 감독자 한 방향, 질문은 두 번까지, `sleep` 금지(docs/03 §5.1) |
| 리뷰 결과를 못 받음 | Codex는 콜백을 못 하므로 감독자가 `hc wait`로 가져온다 |
| 사이드바에 안 보임 | `--label herdr.space`를 빠뜨리지 않는다 |
| 성공을 실패로, 실패를 성공으로 읽음 | 확인은 자기 Bash의 종료 코드와 산출물로 한다. `hc run` 포그라운드 종료 코드는 쓰지 않는다 |
| 끝난 터미널이 쌓임 | 머지마다 정리 블록을 돌리고 `hc ls --all`로 점검한다 |

## 8. 실행 전에 정할 것

- 결정 필요(사람: P0 시작 시각과 승인). 승인하면 감독자가 P0부터 진행한다.
- 결정 필요(사람: iOS 17.1 이상 기기와 iOS 15~17.0 기기를 마련할 수 있는지). 없으면 `hlsjs-mms`나 `swap` 중 하나는 시뮬레이터로 기능만 본다.
- 결정 필요(사람: L4를 hiand-app worktree에서 만들어도 되는지). 커밋은 로컬 spike 브랜치에만 하고 push하지 않는다.

## P0 실행 중 바뀐 것 (2026-11-26)

- L4는 hiand-app worktree가 아니라 **로컬 복제본** `~/Workspace/demos/hiand-video-lab-app`(브랜치 `spike/HIAND-1518-video-lab`)에서 만든다. push URL을 막았다. 설치된 Flutter 3.47.7로 돌리려고 복제본에서만 `pubspec.yaml`의 Flutter 고정(3.47.8)을 풀었다.
- 기기는 시뮬레이터다. iOS는 iOS 27.0 시뮬레이터 하나뿐이다. iOS 15~17.0(MMS 없음)은 알려진 사실로 대신하고, `swap`은 iOS 27에서 시험한다. Android는 연결된 실기기가 없어 에뮬레이터(Pixel_10a)를 쓴다.
- 이 ffmpeg 9.1 빌드에는 `drawtext`가 없다. 렌디션 표시는 색 상자(1080p 빨강, 720p 초록, 480p 파랑, 360p 노랑)로, 시간은 `testsrc` 타임스탬프로 바꿨다.
- L2·L3가 L1을 기다리지 않도록 dev/preview 서버(`vite.config.ts`)가 `/media`, `/api/contents/:id`, `/beacon`을 흉내 내고, 12초 씨앗 미디어(`pnpm seed`)를 각 worktree에 미리 만들어 뒀다.
- **리뷰어를 Codex에서 agy(Antigravity CLI 1.5.17)로 바꿨다(사용자 요청).** `scripts/review-lane.sh`가 diff를 `~/.herdr/worktrees/hiand-video-lab/_reviews/<lane>.diff`로 뽑고, `agy --mode plan --sandbox -p`(읽기 전용, 비대화형)로 리뷰해 `<lane>.review.md`에 남긴다. agy 비대화형은 셸 명령이 자동 거부되므로 diff는 파일로 준다. 모델은 agy 기본 설정(Gemini 4 Neon XHigh)이다. `hc run --bg --name rv-<lane>`으로 **라벨 없이** 띄운다. 라벨을 붙이면 Space에 탭이 생기고, 그 탭을 닫으면 리뷰도 끝난다(2026-11-26 첫 리뷰가 이렇게 끝났다). 끝나면 감독자에게 종료 알림이 온다. `lab-reviewer`(Codex) 템플릿은 지웠다.

## P1·P2 결과 (2026-11-26 15:00 무렵)

- 레인 4개 완료. 리뷰(agy) 4건에서 높음 10, 중간 20여 개를 찾았다. 하나(이미 해결된 profile 전파)를 빼고 모두 고쳤다. 레인 사이에 걸린 것은 계약 7절로 보강했다(`quality`·`cap`, `sid` 쿼리, `aborted`, e2e 씨앗 미디어 고정).
- main `e16c74f`: 타입 검사, 단위 126, e2e 20, origin 시험 70개를 5회 연속 통과했다. 실제 origin을 통한 Chromium 스모크(`scripts/smoke-origin.mjs`)도 8/8 통과했다.
- 통합에서만 드러난 문제 2개를 고쳤다. player의 HUD 시험이 L3가 없다고 가정했고, origin의 413 비콘 시험이 시간 순서에 기대 흔들렸다.
- 정리: 워커 l1-be·l2-player·l3-subs와 리뷰 기록, 레인 worktree 3개, `lane/*` 브랜치, 레인 Space 3개를 지웠다. 남긴 것은 main Space의 `origin` 탭(서버 :8080)과 app-shell Space(앱 워커 t2k, 복제본)다.
