# CLOVA Studio Gov 에이전트 모의 서버

Next.js 서버에서 CLOVA 에이전트 v2에 보낼 텍스트 채팅 요청을 로컬에서 테스트할 수 있습니다. Python 3.10 이상의 표준 라이브러리만 사용합니다.

## 실행

저장소 루트에서 실행합니다.

```bash
./start-test-agent.sh
```

| Next.js 서버 환경변수 예시 | 로컬 값 |
| --- | --- |
| `CLOVA_API_BASE_URL` | `http://127.0.0.1:8001` |
| `CLOVA_API_KEY` | `test-key` |
| `CLOVA_AGENT_SLUG` | `test-agent` |

모의 서버의 포트, 키, 에이전트 ID는 실행 스크립트에 `--port`, `--api-key`, `--agent-slug`를 전달해 지정할 수 있습니다. 테스트에는 로컬 키를 사용합니다.

목록 API는 `GET /api/v2/external/agents`입니다. `--additional-agent-slug test-documents`를 함께 지정하면 두 에이전트를 조회하고 각각 실행할 수 있습니다. 팀 API 키 역할을 하는 모의 키를 Bearer 헤더로 보냅니다.

## 호출 예시

```bash
curl -sSN http://127.0.0.1:8001/api/v1/external/agents/v2/test-agent/a2a \
  -H 'Authorization: Bearer test-key' \
  -H 'Content-Type: application/json' \
  --data '{
    "jsonrpc": "2.0",
    "id": "request-1",
    "method": "SendMessage",
    "params": {
      "message": {
        "messageId": "msg-001",
        "role": "user",
        "parts": [{"text":"안녕하세요"}]
      }
    }
  }'
```

| 테스트 | 요청과 확인할 응답 |
| --- | --- |
| 일반 채팅 | `SendMessage`로 질문을 보내면 `result.task.artifacts`에 입력 텍스트를 포함한 답변이 옵니다. |
| 스트리밍 | 예시의 메서드를 `SendStreamingMessage`로 바꾸면 SSE로 진행 상태와 답변 조각을 받습니다. 마지막 `artifactUpdate`는 전체 답변을 보내며 누적 텍스트를 교체합니다. |
| 출처 확인 | `/sources`를 보내면 검색 안내, 추론, 답변 조각에 이어 최종 `result`에 문서와 법령 예시가 담깁니다. 답변 아래에서 각 항목을 펼치고 로컬 원문·미리보기·다운로드 링크를 확인하세요. 모의 서버가 실행 중인 같은 컴퓨터에서 링크가 열립니다. |
| 대화 이어가기 | 응답의 `contextId`를 다음 메시지에 넣고 새 `messageId`로 전송합니다. 같은 대화의 작업 번호가 증가합니다. |
| 되묻기 | `/ask`를 입력하면 `TASK_STATE_INPUT_REQUIRED`와 질문이 옵니다. 같은 `taskId`, `contextId`로 답하면 그 작업이 완료됩니다. |
| 실행 실패 | `/fail`을 입력하면 HTTP 200으로 `TASK_STATE_FAILED`가 옵니다. |
| 작업 조회 | `GetTask`에 `params.id`, `ListTasks`에 `params.contextId`를 전달합니다. |
| 작업 취소 | 되묻기 중인 작업에 `CancelTask`와 `params.id`를 전달하면 `TASK_STATE_CANCELED`를 반환합니다. |
| 오류 응답 | 다른 키는 HTTP 401, 깨진 JSON은 400, 잘못된 RPC 형식은 422로 응답합니다. 미지원 메서드는 HTTP 200과 JSON-RPC 오류 `-32601`을 반환합니다. |

응답과 토큰 수는 테스트용입니다. 대화와 작업은 메모리에 저장되며 서버를 재시작하면 초기화됩니다. 지원 범위는 에이전트 v2 실행 엔드포인트의 텍스트 입력과 위 시나리오입니다. 파일 첨부, Agent Card와 실제 모델 실행은 구현 범위 밖입니다.

[에이전트 실행 API](https://alpha-docs.clovastudio-gov.com/api-reference/send_agent_message) · [스트리밍](https://alpha-docs.clovastudio-gov.com/api-reference/a2a-streaming)

## 통합 테스트

저장소 루트에서 실행합니다.

```bash
python3 -m unittest discover -s test-agent
```
