# L1 be-stub 브리프

**목표:** BE 인코딩과 CDN·라운지 API를 흉내 내는 최소 대역을 만든다. 실험에 쓸 HLS 미디어와, 실기기가 붙을 origin 서버를 만든다.

먼저 읽을 것: `CONTRACT.md`(전부), `docs/demo-design.md` 4.1·4.2절, `scripts/make-seed.sh`(인코딩 예시, 출력 규칙이 같다).

## 만들 것

1. `fixtures/make-sources.sh` → `media/_sources/pattern.mp4` (3분)
   - `testsrc` 1920x1080 30fps. 1초마다 100ms 1kHz 비프(aevalsrc). 5초마다 0.1초 흰 화면(drawbox `enable`).
   - Tears of Steel(`tos`)은 P1이다. 지금은 만들지 않는다(네트워크 다운로드 금지).
2. `fixtures/make-ladder.sh` → 계약 3절 구조
   - `pattern` × `ladder-2`·`ladder-4` × `fmp4`·`ts`
   - 화질별 단일 마스터(`master-<h>p.m3u8`)
   - `master-subs.m3u8` + `subs/<lang>/`(HLS 자막 렌디션, 세그먼트별 VTT, `X-TIMESTAMP-MAP`)
   - 렌디션 색 상자, 인코딩 규칙(GOP 2초, CBR, 6초 세그먼트)은 계약 3절대로
3. `fixtures/subtitles/*.vtt` 6개 언어 → `make-ladder.sh`가 `media/subtitles/`로 복사
   - 2초마다 큐, ID `cNN`, 문장 앞 `[SS.s]`
   - 언어마다 두 줄 큐, 긴 CJK 문장, 0.8초 짧은 큐를 한 번씩 넣는다
   - 번역 품질은 상관없다(시각 측정용)
4. `origin/server.mjs`: 의존성 없는 Node `http`. 기본 포트 8080(`LAB_PORT`)
   - 계약 4절의 경로 전부
   - `dist/web` 정적 서빙, MIME, Range 206, CORS
   - 대역폭 프로필: 미디어 응답만 토큰 버킷으로 속도 제한, `origin/profiles.json`
   - 요청 로그 `results/requests.jsonl`, CMCD 풀기, `/api/contents/:id`, `/beacon`, `/admin/profile`
   - 시작하면 `Listening on http://0.0.0.0:<port>`를 출력한다(감독자가 `hc wait --output`으로 기다린다)
5. `origin/*.test.mjs` (`node:test`): 임의 포트로 서버를 띄우고 끝낸다
   - MIME, Range 206
   - `step-down` 첫 구간(10 Mbps)과 둘째 구간(2 Mbps)의 실측 속도가 ±20% 안. 시험에서는 구간 길이를 짧게 줄여도 된다
   - API·비콘·요청 로그 한 줄의 모양
6. `results/summarize.mjs`: `requests.jsonl`·`beacons.jsonl`을 `run`별로 묶어 표(markdown)로 출력
   - 첫 프레임 시간, 끊김 횟수·비율, 화질 변경 횟수, 자막 어긋남 중앙값·최대, 1분당 받은 바이트
   - `results/README.md`에 쓰는 법 한 단락

## 끝나면

계약 6절 L1 기준을 확인하고 커밋한 뒤 계약 5절 형식으로 `hc send t1h`.
인코딩 시간이 길면 `ladder-4/fmp4`를 먼저 끝내고 나머지를 이어서 한다.
