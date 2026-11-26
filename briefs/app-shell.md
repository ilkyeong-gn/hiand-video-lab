# L4 app-shell 브리프

**목표:** hiand-app 복제본에 시험용 진입점 하나를 만든다. 실제 `AppWebView`(운영과 같은 웹뷰 설정)로 데모 페이지를 열고, 가로 모드 브리지를 붙인다.

작업 위치: `~/Workspace/demos/hiand-video-lab-app` (hiand-app의 로컬 복제본, 브랜치 `spike/HIAND-1518-video-lab`). 원본 hiand-app은 건드리지 않는다. push하지 않는다.

먼저 읽을 것: 이 폴더의 `video-lab/CONTRACT.md`(데모 계약 사본), `video-lab/demo-design.md` 4.4절, `lib/core/webview/app_web_view.dart`, `lib/core/widgets/full_screen_video_player.dart`, 복제본의 `CLAUDE.md`·`AGENTS.md` 규칙.

## 만들 것

1. `lib/main_video_lab.dart`
   - `LAB_URL`(`String.fromEnvironment`, 기본 `http://127.0.0.1:8080/`)을 `AppWebView`로 연다. 로그인·DI·라우터 없이 최소로
   - `javaScriptChannels: {'VideoLab': …}`
     - `{type:"orientation", value:"landscape"|"portrait"|"auto"}` → `SystemChrome.setPreferredOrientations`, 가로일 때 몰입 모드(`SystemUiMode.immersiveSticky`), 세로·auto면 되돌린다
     - `{type:"nativePlayer", url}` → 기존 `full_screen_video_player.dart`로 같은 HLS를 연다(P2 기준선)
       - 기존 위젯을 그대로 쓸 수 없으면 이 기능만 빼고 done 메시지에 적는다
   - 알 수 없는 메시지는 무시하고 debugPrint만 한다
2. `video-lab/RUN.md`: 실행 명령
   - iOS 시뮬레이터: `flutter run -t lib/main_video_lab.dart -d <iOS 27 시뮬레이터> --dart-define=LAB_URL=http://127.0.0.1:8080/`. 시뮬레이터는 맥 네트워크를 같이 쓴다
   - Android 에뮬레이터(Pixel_10a): `adb reverse tcp:8080 tcp:8080` 후 같은 URL. `network_security_config.xml`이 `127.0.0.1` 평문만 허용한다

## 확인과 끝내기

- `flutter analyze lib/main_video_lab.dart` 통과. 빌드·실행은 사람이 한다. 시뮬레이터를 직접 띄우지 않는다
- 이 복제본의 브랜치에 커밋하고 `hc send t1h "[app-shell] done: …"` (계약 5절 형식)
