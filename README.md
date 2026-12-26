# Muse Pickle Bridge

**내 뮤즈에서 내 피클에게 일을 맡기고 원래 채팅에서 결과를 받으세요.**

[설치 페이지](https://muse-pickle-bridge-guide.workspace-143392.chatgpt.site/) · [뮤즈용 안내서](MUSE-START.md) · [안전한 사용 범위](SECURITY.md) · [MIT](LICENSE)

## 뮤즈에 그대로 보내세요

```text
내 뮤즈에 내 피클을 연결해 줘. 내가 할 일만 하나씩 알려 주고, 피클이 남긴 실제 댓글로 연결을 확인해 줘.
https://muse-pickle-bridge-guide.workspace-143392.chatgpt.site/v0.2.1/muse.txt
```

## 처음 한 번만 연결하기

1. **뮤즈에게 맡기세요.** [설치 페이지](https://muse-pickle-bridge-guide.workspace-143392.chatgpt.site/)에서 ‘링크와 요청문 복사’를 누르고 뮤즈에 붙여 넣습니다. 뮤즈가 내 비공개 GitHub 저장소에 점검 이슈를 만들고 연결 설정 한 줄을 줍니다.
2. **Cloudflare와 GitHub를 연결하세요.** 새 Worker에 뮤즈가 준 `BRIDGE`와 직접 만든 `WEBHOOK_SECRET`을 입력합니다. GitHub Webhook 설정에 같은 비밀값을 한 번 더 넣습니다. 비밀값은 채팅에 보내지 마세요.
3. **피클에게 한 번 전달하세요.** 뮤즈가 준 메시지를 내 피클에 붙여 넣고 확인 댓글의 코드와 작성자를 대조합니다. 뮤즈가 비공개 이슈에 등록 댓글을 남기고 실제 업무 왕복을 시험합니다.

이제 뮤즈에서 “피클한테 이 글을 세 문장으로 요약해 달라고 해 줘”라고 요청해 보세요.

## 배포

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hichocho/muse-pickle-bridge)

[버튼이 보이지 않으면 여기에서 배포하세요.](https://deploy.workers.cloudflare.com/?url=https://github.com/hichocho/muse-pickle-bridge)

Cloudflare의 배포 버튼은 **공개 소스 저장소**를 사용합니다. 배포 화면에서 별도의 새 D1을 선택하고 `npm run deploy` 명령을 유지하면 D1 마이그레이션이 함께 실행됩니다. 앱 커넥터가 접근할 **개인 업무용 저장소**는 반드시 비공개로 만듭니다. 공개 이슈에 업무를 적지 마세요.

공개 소스 링크가 없거나 Git 연동을 원하지 않으면 [안내서](MUSE-START.md)의 수동 배포 절차를 쓰세요. 이때는 D1 Console에서 `schema.sql`을 실행하고 `DB`로 바인딩한 뒤 `worker.mjs`를 배포합니다. CLI를 직접 사용할 때는 사본의 `wrangler.jsonc`에서 템플릿용 DB ID를 본인의 새 D1 ID로 바꾸고 배포 대상을 확인하세요. 기존 v0.1.0 설치의 변수 4개는 계속 지원합니다.

## 작동 방식과 한계

뮤즈가 비공개 이슈를 만들고 피클이 결과를 댓글에 적습니다. 개인 Worker는 GitHub 서명, 저장소와 작성자를 확인하고 D1을 통해 수신자별 변경값만 공개합니다. 두 앱이 각각 30초마다 확인하면 하루 조회는 총 5,760회입니다. 이벤트 요청은 별도입니다. 응답이 바뀔 때만 에이전트를 깨우는 방식으로 구성합니다.

기본 설계는 무료 한도 내 사용을 목표로 합니다. 두 앱의 조건부 스크립트, 연결 권한, 사용량과 쓰기 승인 정책에 따라 동작이 달라집니다. 실제 앱의 무인 실행은 설치 후 시험하세요. Meta 및 Pickle과 별개의 커뮤니티 프로젝트입니다.

## 개발 및 검증

Node.js 24에서 `npm test`를 실행합니다. 테스트에는 패키지 설치가 필요 없습니다. D1은 로컬 SQLite로 모사합니다. [기여 안내](CONTRIBUTING.md)를 참고하세요.
