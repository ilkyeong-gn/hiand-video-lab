# results

실험 중 origin(`pnpm serve`, 포트 8080)이 미디어 요청을 `requests.jsonl`에, 기기에서 온 측정 비콘을 `beacons.jsonl`에 한 줄씩 덧붙인다(둘 다 git에 넣지 않는다). 회차가 끝나면 `pnpm summarize`를 돌리면 두 파일을 `run`별로 묶어 첫 프레임 시간, 끊김 횟수·비율, 화질 변경 횟수(비콘)와 렌디션 변경 횟수(서버), 자막 어긋남 중앙값·최대, 1분당 받은 MB를 markdown 표로 출력한다. 요청은 `sid`(hls.js CMCD 세션 = 비콘 `session`)로 run에 붙이고, sid가 없는 요청(iOS 기본 플레이어)은 시각이 한 run의 세션 구간에 들어갈 때만 붙인다. 합성 트레이스 프로필은 이름 옆에 `(synthetic)`이 붙는다. 다른 파일을 보려면 `node results/summarize.mjs --beacons results/beacons-dev.jsonl --requests <파일>`처럼 넘긴다.
