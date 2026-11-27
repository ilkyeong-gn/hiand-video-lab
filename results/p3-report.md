# P3 시뮬레이터 결과 (HIAND-1518)

생성: 2026-11-26T08:41:51.880Z · 회차 114개 · 조건 50개 · 제외: E2b-subscustom-sim27ios-

기기: iOS = iPhone 17 시뮬레이터(iOS 27.0, WKWebView, 화면 없음), Android = Pixel_10a 에뮬레이터(API 37, Android System WebView). 서버: 맥 로컬 origin(대역폭 프로필). 결과는 시뮬레이터 기준이며 실기기 성능과 다를 수 있다.

## Q2 수동 화질 고정 (E2a MMS · E2b swap · E3 hls.js)

| 조건 | 플랫폼 | 회차 | 재생 시작 | 전환 반영(성공/요청) | 반영 지연 중앙·최대 ms | 전환당 끊김 중앙·최대 ms | smooth 끊김 중앙 ms | immediate 끊김 중앙 ms | 고정 유지 | 미회복 끊김 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E2a-steady10m-sim27ios | iOS | 3 | 3/3 | 9/9 | 7062 · 9062 | 0 · 0 | 0 | — | 9/9 | 0 |
| E3-steady10m-emu37and | Android | 3 | 3/3 | 12/12 | 6715 · 9317 | 1687 · 7029 | 0 | 5248 | 12/12 | 0 |
| E2a-stepdown-sim27ios | iOS | 3 | 3/3 | 6/9 | 6236 · 9057 | 0 · 3410 | 0 | — | 6/6 | 0 |
| E3-stepdown-emu37and | Android | 3 | 3/3 | 9/12 | 9272 · 11211 | 5637 · 12756 | 4657 | 7357 | 9/9 | 0 |
| E3-steady10m-cap-emu37and | Android | 3 | 3/3 | 9/12 | 4427 · 9128 | 1678 · 7488 | 0 | 5239 | 9/9 | 0 |
| E2b-subsnative-sim27ios | iOS | 3 | 3/3 | 9/9 | 1916 · 3753 | 1992 · 6753 | 1992 | — | 9/9 | 0 |
| E2b-subscustom-sim27ios2 | iOS | 3 | 3/3 | 9/9 | 1914 · 3744 | 1986 · 6744 | 1986 | — | 9/9 | 0 |
| E2a-steady10m-ios16vis | iOS | 1 | 1/1 | 3/3 | 7060 · 9060 | 0 · 0 | 0 | — | 3/3 | 0 |
| E2a-stepdown-ios16vis | iOS | 1 | 1/1 | 2/3 | 6225 · 9053 | 0 · 3393 | 0 | — | 2/2 | 0 |
| E2b-subscustom-ios16vis | iOS | 1 | 1/1 | 3/3 | 1958 · 3773 | 2026 · 6773 | 2026 | — | 3/3 | 0 |
| E2b-subsnative-ios16vis | iOS | 1 | 1/1 | 3/3 | 1946 · 3766 | 2001 · 6766 | 2001 | — | 3/3 | 0 |

## Q1·Q4 자동 화질 (E1 iOS 기본 · E5 사다리 2 vs 4)

| 조건 | 플랫폼 | 회차 | 끊김 비율 중앙 | 끊김 횟수 중앙 | 화질 변경 중앙 | 가장 낮은 화질 | 서버가 준 렌디션 | 미회복 끊김 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E5-hlsjs-ladder2-stepdown-emu37and | Android | 3 | 13.3% | 1 | 2 | 720p | 1080p 720p | 0 |
| E5-hlsjs-ladder4-stepdown-emu37and | Android | 3 | 2.1% | 1 | 4 | 360p | 1080p 360p 480p 720p | 0 |
| E5-hlsjs-ladder2-ltetrace-emu37and | Android | 3 | 0.0% | 0 | 2 | 720p | 1080p 720p | 0 |
| E5-hlsjs-ladder4-ltetrace-emu37and | Android | 3 | 0.0% | 0 | 3 | 480p | 1080p 480p 720p | 0 |
| E1-stepdown-sim27ios | iOS | 3 | 0.0% | 1 | 1 | 480p | 480p 720p | 0 |
| E1-outage-sim27ios | iOS | 3 | 0.0% | 1 | 1 | 480p | 480p 720p | 0 |
| E5-native-ladder2-stepdown-sim27ios | iOS | 3 | 0.0% | 2 | 1 | 720p | 720p | 0 |
| E5-native-ladder4-stepdown-sim27ios | iOS | 3 | 0.0% | 2 | 3 | 360p | 480p 720p | 0 |
| E5-native-ladder2-ltetrace-sim27ios | iOS | 3 | 0.0% | 1 | 0 | 720p | 720p | 0 |
| E5-native-ladder4-ltetrace-sim27ios | iOS | 3 | 0.0% | 1 | 2 | 360p | 360p 480p 720p | 0 |
| E1-stepdown-ios16vis | iOS | 1 | 0.0% | 1 | 1 | 480p | 480p 720p | 0 |
| E1-outage-ios16vis | iOS | 1 | 0.0% | 1 | 1 | 480p | 480p 720p | 0 |

## Q3 자막 싱크 (E4, 화질 30초 720p → 60초 자동)

| 조건 | 플랫폼 | 회차 | 큐 수 | 어긋남 중앙 ms | p95 ms | 최대 |ms| | ±200ms 밖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E4-hlsjs-subsnative-emu37and | Android | 3 | 132 | 2 | 10 | 24 | 0.0% |
| E4-native-subsnative-sim27ios | iOS | 3 | 132 | 119 | 242 | 247 | 16.7% |
| E4-hlsjs-subscustom-emu37and | Android | 3 | 132 | 2 | 12 | 51 | 0.0% |
| E4-native-subscustom-sim27ios | iOS | 3 | 132 | 121 | 239 | 250 | 18.9% |
| E4-hlsjs-subshls-emu37and | Android | 3 | 132 | 2 | 9 | 126 | 0.0% |
| E4-native-subshls-sim27ios | iOS | 3 | 132 | 1 | 2 | 6 | 0.0% |
| E4-swap-subsnative-sim27ios | iOS | 3 | 124 | 153 | 243 | 250 | 20.2% |
| E4-swap-subscustom-sim27ios | iOS | 3 | 123 | 152 | 241 | 248 | 19.5% |
| E4-swap-subshls-sim27ios | iOS | 3 | 84 | 1 | 2 | 2 | 0.0% |
| E4-hlsjs-subscustom-emu37and2 | Android | 3 | 131 | 2 | 14 | 139 | 0.0% |
| E4-hlsjs-subsframe-emu37and2 | Android | 3 | 132 | 0 | 100 | 133 | 0.0% |
| E4-native-subscustom-sim27ios2 | iOS | 3 | 132 | 125 | 243 | 251 | 23.5% |
| E4-native-subsframe-sim27ios2 | iOS | 3 | 132 | 0 | 0 | 0 | 0.0% |
| E4-swap-subscustom-sim27ios2 | iOS | 3 | 123 | 112 | 195 | 248 | 4.9% |
| E4-swap-subsframe-sim27ios2 | iOS | 3 | 42 | 0 | 0 | 0 | 0.0% |
| E4-native-subsnative-ios16vis | iOS | 1 | 44 | 116 | 242 | 247 | 22.7% |
| E4-native-subscustom-ios16vis | iOS | 1 | 44 | 116 | 240 | 247 | 22.7% |
| E4-native-subshls-ios16vis | iOS | 1 | 44 | 1 | 4 | 9 | 0.0% |
| E4-native-subsframe-ios16vis | iOS | 1 | 44 | 0 | 0 | 0 | 0.0% |
| E4-swap-subsnative-ios16vis | iOS | 1 | 41 | 117 | 189 | 249 | 4.9% |
| E4-swap-subscustom-ios16vis | iOS | 1 | 41 | 119 | 243 | 250 | 17.1% |
| E4-swap-subshls-ios16vis | iOS | 1 | 28 | 1 | 2 | 2 | 0.0% |
| E4-swap-subsframe-ios16vis | iOS | 1 | 14 | 0 | 0 | 0 | 0.0% |

## 자막 어긋남 분포 (모든 실험의 shown 큐)

| 플랫폼 | 자막 방식 | 큐 수 | 0–50 | 50–100 | 100–150 | 150–200 | 200–250 | 250+ | 음수 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Android | custom | 1213 | 1210 | 2 | 1 | 0 | 0 | 0 | 0 |
| Android | frame | 132 | 98 | 25 | 9 | 0 | 0 | 0 | 0 |
| Android | hls | 132 | 131 | 0 | 1 | 0 | 0 | 0 | 0 |
| Android | native | 132 | 132 | 0 | 0 | 0 | 0 | 0 | 0 |
| iOS | custom | 2327 | 561 | 417 | 419 | 398 | 513 | 19 | 0 |
| iOS | frame | 232 | 232 | 0 | 0 | 0 | 0 | 0 | 0 |
| iOS | hls | 288 | 288 | 0 | 0 | 0 | 0 | 0 | 0 |
| iOS | native | 491 | 110 | 71 | 93 | 118 | 95 | 4 | 0 |

## 재생이 시작되지 않았거나 오류가 난 회차

- E2a-steady10m-sim27ios-r1: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / networkError/fragLoadError: HTTP Error 0  / networkError/levelLoadError: A network error (status 0) occurred while loading level: 1 id: 0
- E3-steady10m-emu37and-r1: 시작 O, 미회복 0, 오류 mediaError/bufferStalledError: Playback stalling at @0 due to low buffer ({"len":5.999999,"start":0,"end":5.999999,"buffered":[{"start":0,"end":5.999999}],"bufferedIndex":0}) / networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @30.066961 due to low buffer ({"len":0,"start":30.066961,"end":30.066961,"buffered":[{"start":24,"end":29.999999}],"bufferedIndex":-1}) / mediaError/bufferStalledError: Playback stalling at @53.274263 due to low buffer ({"len":0.7257360000000048,"start":48,"end":53.999999,"buffered":[{"start":48,"end":53.999999}],"bufferedIndex":0})
- E2a-steady10m-sim27ios-r2: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / networkError/fragLoadError: HTTP Error 0  / networkError/levelLoadError: A network error (status 0) occurred while loading level: 1 id: 0
- E3-steady10m-emu37and-r2: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @30.066371 due to low buffer ({"len":0,"start":30.066371,"end":30.066371,"buffered":[{"start":24,"end":29.999999}],"bufferedIndex":-1}) / mediaError/bufferStalledError: Playback stalling at @53.274335 due to low buffer ({"len":0.7256640000000019,"start":48,"end":53.999999,"buffered":[{"start":48,"end":53.999999}],"bufferedIndex":0})
- E2a-steady10m-sim27ios-r3: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / networkError/fragLoadError: HTTP Error 0  / networkError/levelLoadError: A network error (status 0) occurred while loading level: 1 id: 0
- E3-steady10m-emu37and-r3: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @30.066124 due to low buffer ({"len":0,"start":30.066124,"end":30.066124,"buffered":[{"start":24,"end":29.999999}],"bufferedIndex":-1}) / mediaError/bufferStalledError: Playback stalling at @53.274368 due to low buffer ({"len":0.7256309999999999,"start":48,"end":53.999999,"buffered":[{"start":48,"end":53.999999}],"bufferedIndex":0})
- E2a-stepdown-sim27ios-r1: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @48 due to low buffer ({"len":0,"start":48,"end":48,"buffered":[{"start":12,"end":48}],"bufferedIndex":0})
- E3-stepdown-emu37and-r1: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @36.197617 due to low buffer ({"len":5.8023820000000015,"start":36,"end":41.999999,"buffered":[{"start":36,"end":41.999999}],"bufferedIndex":0})
- E2a-stepdown-sim27ios-r2: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @48 due to low buffer ({"len":0,"start":48,"end":48,"buffered":[{"start":12,"end":48}],"bufferedIndex":0})
- E3-stepdown-emu37and-r2: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @36.197609 due to low buffer ({"len":5.802390000000003,"start":36,"end":41.999999,"buffered":[{"start":36,"end":41.999999}],"bufferedIndex":0})
- E2a-stepdown-sim27ios-r3: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @48 due to low buffer ({"len":0,"start":48,"end":48,"buffered":[{"start":12,"end":48}],"bufferedIndex":0})
- E3-stepdown-emu37and-r3: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @36.197644 due to low buffer ({"len":5.802355000000006,"start":36,"end":41.999999,"buffered":[{"start":36,"end":41.999999}],"bufferedIndex":0})
- E3-steady10m-cap-emu37and-r1: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @30.065996 due to low buffer ({"len":0,"start":30.065996,"end":30.065996,"buffered":[{"start":24,"end":29.999999}],"bufferedIndex":-1}) / mediaError/bufferStalledError: Playback stalling at @52.820125 due to low buffer ({"len":1.1798740000000052,"start":48,"end":53.999999,"buffered":[{"start":48,"end":53.999999}],"bufferedIndex":0})
- E3-steady10m-cap-emu37and-r2: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @30.066431 due to low buffer ({"len":0,"start":30.066431,"end":30.066431,"buffered":[{"start":24,"end":29.999999}],"bufferedIndex":-1}) / mediaError/bufferStalledError: Playback stalling at @53.274291 due to low buffer ({"len":0.7257080000000045,"start":48,"end":53.999999,"buffered":[{"start":48,"end":53.999999}],"bufferedIndex":0})
- E3-steady10m-cap-emu37and-r3: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @30.065884 due to low buffer ({"len":0,"start":30.065884,"end":30.065884,"buffered":[{"start":24,"end":29.999999}],"bufferedIndex":-1}) / mediaError/bufferStalledError: Playback stalling at @53.092623 due to low buffer ({"len":0.9073759999999993,"start":48,"end":53.999999,"buffered":[{"start":48,"end":53.999999}],"bufferedIndex":0})
- E4-hlsjs-subscustom-emu37and-r2: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @84.253594 due to low buffer ({"len":17.746404999999996,"start":54,"end":101.999999,"buffered":[{"start":54,"end":101.999999}],"bufferedIndex":0})
- E5-hlsjs-ladder2-stepdown-emu37and-r1: 시작 O, 미회복 0, 오류 mediaError/bufferStalledError: Playback stalling at @41.783458 due to low buffer ({"len":0.21654099999999943,"start":0,"end":41.999999,"buffered":[{"start":0,"end":41.999999}],"bufferedIndex":0})
- E5-hlsjs-ladder2-stepdown-emu37and-r2: 시작 O, 미회복 0, 오류 mediaError/bufferStalledError: Playback stalling at @41.787549 due to low buffer ({"len":0.21245000000000402,"start":0,"end":41.999999,"buffered":[{"start":0,"end":41.999999}],"bufferedIndex":0})
- E5-hlsjs-ladder2-stepdown-emu37and-r3: 시작 O, 미회복 0, 오류 mediaError/bufferStalledError: Playback stalling at @41.784768 due to low buffer ({"len":0.21523100000000284,"start":0,"end":41.999999,"buffered":[{"start":0,"end":41.999999}],"bufferedIndex":0})
- E5-hlsjs-ladder4-stepdown-emu37and-r1: 시작 O, 미회복 0, 오류 mediaError/bufferStalledError: Playback stalling at @47.778721 due to low buffer ({"len":0.2212780000000052,"start":0,"end":47.999999,"buffered":[{"start":0,"end":47.999999}],"bufferedIndex":0})
- E5-hlsjs-ladder4-stepdown-emu37and-r2: 시작 O, 미회복 0, 오류 mediaError/bufferStalledError: Playback stalling at @47.778626 due to low buffer ({"len":0.22137299999999982,"start":0,"end":47.999999,"buffered":[{"start":0,"end":47.999999}],"bufferedIndex":0})
- E5-hlsjs-ladder4-stepdown-emu37and-r3: 시작 O, 미회복 0, 오류 mediaError/bufferStalledError: Playback stalling at @47.778419 due to low buffer ({"len":0.221580000000003,"start":0,"end":47.999999,"buffered":[{"start":0,"end":47.999999}],"bufferedIndex":0})
- E4-hlsjs-subscustom-emu37and2-r1: 시작 O, 미회복 0, 오류 mediaError/bufferStalledError: Playback stalling at @10.137365 due to low buffer ({"len":13.862633999999998,"start":0,"end":23.999999,"buffered":[{"start":0,"end":23.999999}],"bufferedIndex":0}) / mediaError/bufferStalledError: Playback stalling at @15.28759 due to low buffer ({"len":20.712409,"start":0,"end":35.999999,"buffered":[{"start":0,"end":35.999999}],"bufferedIndex":0}) / networkError/aborted: Aborted
- E7-swap-ladder2-othervideo-sim27ios-r1: 시작 O, 미회복 1, 오류 없음
- E2a-steady10m-ios16vis-r1: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / networkError/fragLoadError: HTTP Error 0  / networkError/levelLoadError: A network error (status 0) occurred while loading level: 1 id: 0
- E2a-stepdown-ios16vis-r1: 시작 O, 미회복 0, 오류 networkError/aborted: Aborted / mediaError/bufferStalledError: Playback stalling at @48 due to low buffer ({"len":0,"start":48,"end":48,"buffered":[{"start":12,"end":48}],"bufferedIndex":0})
