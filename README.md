# Gov Agent UI

CLOVA Studio Gov 에이전트용 Next.js 앱입니다. 로컬 개발에 Node.js 20.9 이상과 npm을 사용합니다.

## Next.js 실행

```bash
npm ci
npm run dev
```

기본 화면은 `http://localhost:3000`에서 열립니다. 모의 서버는 `./start-test-agent.sh`로 별도 실행할 수 있습니다. 연동 단계에서 `.env.example`을 `.env.local`로 복사해 Next.js 서버 설정에 사용합니다. CLOVA API 키는 서버 환경변수로만 읽습니다.

## 채팅 API 계약

`POST /api/chat`의 첫 버전은 JSON을 주고받습니다. 공통 타입은 [chat-contract.ts](lib/chat-contract.ts), 요청·응답 예제는 [chat-fixtures.ts](lib/chat-fixtures.ts)에 있습니다. 이 단계에서는 기본 페이지와 API 계약을 제공합니다. Route Handler와 채팅 화면은 다음 단계에서 이 계약에 맞춰 구현합니다.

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

## 확인 명령

```bash
npm run lint
npm run typecheck
npm run build
```
