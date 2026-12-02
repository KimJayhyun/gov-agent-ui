# Gov Agent UI

CLOVA Studio Gov 에이전트용 Next.js 앱입니다. 로컬 개발에는 Node.js 20.9 이상, npm, uv가 필요합니다.

## 로컬에서 실행

```bash
./start-local.sh
```

`http://localhost:3000`을 엽니다. 다른 UI 포트가 필요하면 `./start-local.sh --port 3001`을 사용합니다. 스크립트가 모의 서버용 포트를 자동으로 선택하고, 필요한 경우 Next.js 의존성을 설치합니다. Ctrl+C로 두 서버를 함께 종료할 수 있습니다.

채팅 화면은 Next.js의 `/api/chat`을 호출합니다. 통합 실행은 해당 프로세스에 모의 서버 연결 설정을 전달하므로 `.env.local`을 만들 필요가 없습니다. 채팅창에 `/ask`를 보내면 되묻기를, `/fail`을 보내면 작업 실패를 확인할 수 있습니다.

개별 실행은 `./start-test-agent.sh`와 `./start-ui.sh`를 사용합니다. UI 서버를 개별 실행할 때는 `.env.example`을 참고해 `.env.local`에 연결할 에이전트 설정을 지정합니다.

## 서버 API 직접 호출

두 서버가 실행 중이면 다음 요청으로 연동을 확인할 수 있습니다. CLOVA API 키는 서버 환경변수로만 읽습니다.

```bash
curl -sS http://localhost:3000/api/chat \
  -H 'Content-Type: application/json' \
  --data '{"message":"안녕하세요"}'
```

## 채팅 API 계약

`POST /api/chat`은 JSON 요청을 CLOVA A2A의 `SendMessage`로 전달합니다. 공통 타입은 [chat-contract.ts](lib/chat-contract.ts), 요청·응답 예제는 [chat-fixtures.ts](lib/chat-fixtures.ts)에 있습니다.

- 첫 메시지와 새 대화는 `message`만 보냅니다. 같은 대화를 이어갈 때는 응답의 `contextId`도 보냅니다.
- `input_required` 응답의 `text`는 사용자에게 보여줄 질문입니다. 그 질문에 답할 때만 `contextId`와 `taskId`를 함께 보냅니다.
- `completed` 응답의 `text`는 최종 답변입니다. 실패 응답의 `text`는 화면에 표시할 오류 메시지입니다.

| HTTP | `status` | 오류 `code` | 의미 |
| --- | --- | --- | --- |
| 200 | `completed` | — | 최종 답변 |
| 200 | `input_required` | — | 에이전트가 추가 답변을 요청함 |
| 200 | `error` | `task_failed` | 에이전트 작업 실패. 대화와 작업 ID가 포함됨 |
| 400 | `error` | `invalid_request` | 잘못된 채팅 요청 |
| 500 | `error` | `server_error` | Next.js 서버 설정 또는 처리 오류 |
| 502 | `error` | `upstream_error` | CLOVA 호출 또는 응답 처리 실패 |
| 504 | `error` | `timeout` | 연동 요청 시간 초과 |

응답 본문의 `status`로 채팅 결과를 판단합니다. 에이전트 작업 실패는 HTTP 200에서도 발생합니다.

Next.js 서버는 CLOVA 요청을 최대 570초 기다립니다. 배포 환경에서 프록시나 서버의 요청 제한이 더 짧으면 그 제한이 먼저 적용됩니다.

## 확인 명령

```bash
npm run lint
npm run typecheck
npm run build
```
