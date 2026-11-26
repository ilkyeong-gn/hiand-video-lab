# hiand-video-lab

[HIAND-1518](https://genesisnest.atlassian.net/browse/HIAND-1518) 영상 화질 선택·자동 번역 자막을 웹뷰에서 검증하는 데모다. **버리는 코드**이고 hiand-fe·hiand-app에 커밋하지 않는다.

- 무엇을 왜: `docs/demo-design.md`
- 어떻게 나눠 만드나: `docs/parallel-plan.md`
- 레인 사이 약속: `CONTRACT.md`, `web/shared/contract.ts`

## 준비

```bash
pnpm install
pnpm seed            # 12초 씨앗 미디어(.seed-media) — L1 미디어가 나오기 전 시험용
pnpm dev             # http://localhost:5173/lab.html (dev 서버가 /media, /api, /beacon 을 흉내 낸다)
```

## 실험 (P3)

```bash
pnpm fixtures && pnpm build && pnpm serve     # origin :8080
pnpm summarize                                # results/ 표
```

앱 셸 실행은 `~/Workspace/demos/hiand-video-lab-app/video-lab/RUN.md`를 본다.
