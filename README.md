# Gov Agent UI

CLOVA Studio Gov 에이전트용 Next.js 앱입니다. UI 개발에는 SQLite 모듈이 내장된 Node.js 22.13 이상과 npm이 필요합니다. 로컬 모의 에이전트를 실행할 때는 Python 3.10 이상도 필요합니다.

## 대화 기록 테스트

[테스트 화면](tc/index.html)을 내려받아 Chrome에서 엽니다. 수동 탭은 기본 18건과 추가 18건의 판정 및 메모를 저장합니다. 자동화 탭에는 별도로 36건의 실행 결과가 들어 있습니다. 수동 테스트 시 폐기 가능한 프로필과 DB를 사용하세요.

자동 검증에는 로컬 Chrome과 개발 의존성(`npm ci`)이 필요합니다. 다른 Chromium 실행 파일은 `CHROME_PATH`로 지정합니다.

```sh
npm run build
npm run test:qa
```

테스트는 임시 SQLite와 로컬 모의 에이전트를 사용합니다. 24시간 만료는 DB 시각을 조정하고 새벽 3시 정리는 자식 서버의 시계만 이동해 확인합니다. 실패가 있으면 종료 코드 1을 반환합니다. 완료 후 자동화 탭에서 `tc/results.json`을 불러오세요. 실제 에이전트 응답과 HTTPS 환경의 Secure 속성은 배포 환경에서 별도로 확인하세요.

## 폐쇄망에서 개발

인터넷에 연결된 환경의 저장소 루트에서 npm 의존성 캐시를 준비합니다.

```bash
node scripts/prepare-offline.mjs
```

`package/npm-cache/`에는 `package-lock.json`에 고정된 패키지와 플랫폼별 선택 의존성이 들어갑니다. `package/`는 Git에서 제외되므로 소스 및 잠금 파일과 함께 폴더 전체를 별도로 반입합니다. 대상 장비에는 Node.js와 npm을 미리 설치합니다. 모의 서버를 이용한 테스트에는 Python 표준 라이브러리를 사용합니다.

내부망 에이전트에 연결할 때는 아래의 연결 설정을 적용하고 `./start-ui.sh`를 실행합니다. 모의 에이전트와 함께 테스트할 때는 `./start-local.sh`를 실행합니다. `node_modules`가 없으면 실행기가 번들 캐시로 오프라인 설치합니다. 의존성을 다시 설치하려면 아래 명령을 실행합니다.

```bash
npm ci --offline --cache ./package/npm-cache --no-audit --no-fund
```

잠금 파일을 변경했다면 인터넷이 되는 환경에서 캐시를 다시 준비합니다. 프로덕션 빌드는 `NEXT_TELEMETRY_DISABLED=1 npm run build`로 확인할 수 있습니다.

## 로컬에서 실행

```bash
./start-local.sh
```

`http://localhost:3000`을 엽니다. 다른 UI 포트가 필요하면 `./start-local.sh --port 3001`을 사용합니다. 스크립트가 모의 서버용 포트를 자동으로 선택하고, 필요한 경우 Next.js 의존성을 설치합니다. Ctrl+C로 두 서버를 함께 종료할 수 있습니다.

채팅 화면은 `/api/conversations`에서 대화 이력을 조회하고 `/api/chat`으로 메시지를 전송합니다. 통합 실행은 별도 DB `data/chat-local.sqlite3`를 사용합니다. 통합 실행은 모의 서버 연결 설정을 전달하므로 `.env.local`을 만들 필요가 없습니다. 선택 메뉴에 **일반 안내**와 **문서 안내**가 나타납니다. 채팅창에 `/sources`를 보내면 답변 아래에서 모의 출처와 발췌문을 확인할 수 있습니다. `/ask`를 보내면 되묻기를, `/fail`을 보내면 작업 실패를 확인할 수 있습니다.

## 사용자 의견 확인

채팅 사이드바의 **의견 제출** 또는 `/feedback`에서 접수한 의견은 채팅과 같은 SQLite DB에 저장됩니다. `/admin/feedback`에서 최근 의견부터 20건씩 확인하고 **접수**, **처리 중**, **완료** 중 하나를 선택해 저장할 수 있습니다. 새로 접수한 의견의 초기 상태는 접수입니다.

### 관리자 로그인

관리자는 개별 계정 없이 공용 비밀번호 하나로 로그인합니다. 프로젝트 루트의 `.env`에서 `FEEDBACK_ADMIN_PASSWORD=` 뒤에 비밀번호를 입력한 뒤 서버를 재시작합니다. 값을 비워 두면 관리자 기능이 꺼집니다. 새 변수가 없는 환경에서만 기존 `REQUEST_ADMIN_PASSWORD` 값을 사용합니다. 셸 환경 변수나 `.env.development.local`, `.env.local`에 같은 변수가 있으면 해당 값이 우선합니다.

로그인은 1시간 동안 유지되며 비밀번호를 변경하면 기존 세션은 다음 서버 요청부터 무효가 됩니다. 공용 비밀번호 방식이므로 관리자별 변경 이력은 제공하지 않습니다. 운영 환경에는 개발 환경과 다른 비밀번호를 설정하고 HTTPS를 사용합니다. 다음 명령으로 무작위 비밀번호를 생성할 수 있습니다.

```bash
node -p "require('node:crypto').randomBytes(32).toString('base64url')"
```

### 횟수 제한

신규 의견 접수는 DB 전체에서 최근 60초간 최대 60건이며 아래 프록시 설정을 사용하면 IP별 5건으로도 제한됩니다. 같은 제출 키와 동일한 본문·유형으로 재시도하면 횟수를 차감하지 않고 기존 접수 번호를 반환합니다.

관리자 로그인 시도는 성공 여부와 관계없이 DB 전체에서 최근 60초간 최대 10회입니다. 신뢰하는 프록시가 `X-Real-IP`를 실제 접속 IP 하나로 덮어쓰고 서버에 직접 접속할 수 없는 경우 `FEEDBACK_TRUST_PROXY=1`로 IP별 5회 제한도 적용할 수 있습니다. 이때 제한용 테이블에는 IP 해시가 기록되며 60초가 지난 기록은 다음 시도 때 정리됩니다.

### 서버에서 조회하기

서버의 프로젝트 루트에서 아래 명령으로 최근 50건을 읽기 전용으로 조회할 수도 있습니다. 접수 시각은 한국 시간으로 표시합니다.

```bash
# start-local.sh로 실행한 개발 DB
npm run feedback:list -- data/chat-local.sqlite3

# 현재 셸의 CHAT_DB_PATH 또는 기본 data/chat.sqlite3
npm run feedback:list
```

서버에만 설정한 경로(예: `.env.local`)는 명령의 `--` 뒤에 직접 지정합니다. SQLite에서 직접 조회할 때 접수 시각은 UTC입니다. 상태 코드는 `received`(접수), `processing`(처리 중), `completed`(완료)입니다.

```sql
SELECT id, created_at, category, content, status, status_changed_at FROM feedback ORDER BY id DESC LIMIT 50;
```

### 완료 의견 보관 기간

기본적으로 자동 삭제하지 않습니다. 보관 기간은 운영 정책에 따라 일수로 지정합니다. 예를 들어 완료 후 180일이 지난 의견의 건수를 확인하려면 다음 명령을 실행합니다.

```bash
npm run feedback:retention -- --db data/chat-local.sqlite3 --days 180
```

같은 명령 끝에 `--apply`를 추가하면 실행 시점에 조건을 충족하는 의견이 영구 삭제됩니다. 대상은 마지막 상태 변경 시각이 기록된 완료 의견뿐입니다. 접수·처리 중인 의견과 완료 시각을 모르는 이전 의견은 보존됩니다.

### 기존 데이터 이전

기존 주소 `/requests`와 `/admin/requests`는 새 주소로 이동합니다. 업데이트 후 서버가 DB를 처음 열 때 `user_requests` 테이블을 `feedback`으로 변경합니다. 기존 접수 번호, 내용, 시각과 처리 상태는 유지됩니다. 관리자 로그인 쿠키 경로가 변경되어 처음 한 번은 다시 로그인해야 합니다.

의견 스키마 변경은 `feedback_migrations`에 버전별로 기록합니다. 구버전으로 되돌린 후 두 테이블이 공존하면 접수 번호 충돌을 피하기 위해 `feedback`만 사용하고 `user_requests`는 원본 그대로 보존합니다. 이 경우 이전 테이블에 별도로 접수된 의견이 있는지 확인합니다.

### 코드 구성과 테스트

사용자 화면과 관리자 화면은 각각 `app/feedback/`, `app/admin/feedback/`에 있습니다. 두 화면이 공유하는 입력 규칙과 상태명은 `lib/feedback/contract.ts`에서 관리합니다.

서버 코드는 `lib/feedback/server/`에 모았습니다. `admin.ts`는 로그인과 세션, `client-id.ts`와 `rate-limit.ts`는 접속자 식별과 횟수 제한을 담당합니다. 의견 조회와 저장 쿼리는 `repository.ts`, 스키마 변경은 `schema.ts`에 있습니다. 공통 SQLite 연결과 트랜잭션은 `lib/server/database.ts`에서 관리합니다.

운영 명령과 테스트는 `scripts/feedback/`에 있습니다. `npm test`에 의견 단위 테스트가 포함됩니다. 의견 접수와 관리자 기능을 검증할 때는 `npm run build` 후 `npm run test:feedback`을 실행합니다. Chrome 또는 `CHROME_PATH`에 지정된 브라우저와 임시 DB, 테스트 전용 비밀번호를 사용합니다.

## agent-work ReAct 질문과 검색

`agent-work`의 기본 ReAct 서버를 실행합니다. 로컬 구성은 해당 저장소의 `LOCAL.md`를 따릅니다. UI의 `.env.local`에 다음 값을 넣고 UI를 시작하면 새 대화에서 **CLABI Agent**가 기본으로 선택됩니다.

```dotenv
REACT_AGENT_ENABLED=true
REACT_AGENT_URL=http://127.0.0.1:8180/
REACT_AGENT_TENANT=local
REACT_AGENT_MODEL_ID=2
```

모델 2는 로컬 Gemma 설정입니다. 모델 ID를 생략하면 agent-work 기본 모델을 사용합니다. Next.js가 A2A `message/stream`을 호출하고 답변을 받는 즉시 화면에 표시합니다. 후속 처리가 끝나면 전체 답변을 저장하고 같은 대화에서 다음 메시지를 보낼 수 있습니다. CLABI Agent가 보내는 Markdown 문서는 미리보기 패널에 표시합니다.

- 법령 검색은 agent-work의 RAG42 컬렉션·검색 API와 재정렬 서비스가 필요합니다. 로컬 LM Studio만으로는 법령 자료를 조회할 수 없습니다.
- 업무공간 검색은 `REACT_AGENT_INDEX`에 OpenSearch 인덱스 이름, `REACT_AGENT_ASMT_IDS`에 쉼표로 구분한 과제 ID를 모두 지정하면 추가됩니다. 현재 UI에는 사용자별 접근 제어가 없으므로 모든 UI 사용자가 열람해도 되는 자료만 지정하세요.
- 일반 웹 검색과 드라이브 검색은 포함하지 않습니다. `REACT_AGENT_ENABLED`를 생략하거나 false로 지정하면 목록에서 숨겨집니다.

## 내부망 에이전트 연결

`.env.example`을 참고해 `.env.local`에 내부망 에이전트의 `CLOVA_API_BASE_URL`, `CLOVA_API_KEY`, `CLOVA_AGENT_SLUG`를 설정하고 `./start-ui.sh`를 실행합니다.

Next.js 서버는 [에이전트 목록 조회 API](https://alpha-docs.clovastudio-gov.com/api-reference/list_agents)에서 배포된 에이전트의 `name`과 `agent_slug`를 가져옵니다. 목록은 최대 30초 동안 캐시됩니다. CLABI Agent가 비활성화되어 있으면 `CLOVA_AGENT_SLUG`에 지정한 에이전트를 우선 선택합니다. 첫 메시지를 보내면 선택한 에이전트를 대화에 저장합니다.

목록 API 요청이 실패하면 설정 파일의 기본 에이전트와 `CLOVA_AGENTS`가 예비 목록으로 사용됩니다.

```dotenv
CLOVA_AGENT_SLUG=general
CLOVA_AGENTS='[{"slug":"general","label":"일반 안내"},{"slug":"documents","label":"문서 안내"}]'
```

대화 목록과 메시지는 Next.js 서버의 SQLite 파일 `data/chat.sqlite3`에 저장됩니다. `CHAT_DB_PATH`로 경로를 바꿀 수 있으며, 배포 시 쓰기 가능한 영구 저장소를 지정합니다.

로그인 없이 대화 기록을 이어서 볼 수 있습니다. 처음 접속할 때 **동의하고 저장**을 선택하면 브라우저에 1년짜리 쿠키를 발급합니다. 쿠키가 있는 동안 같은 브라우저에서 새로고침하거나 UI 서버를 재시작한 뒤에도 기록을 열 수 있습니다.

**이번 방문만 이용**을 선택하면 페이지 메모리의 임시 ID로 채팅합니다. 새로고침하거나 페이지를 닫으면 해당 목록을 다시 열 수 없습니다. 마지막 목록 조회 또는 세션 확인에 성공한 대화·문서 요청 후 24시간이 지나면 임시 세션이 만료됩니다. 서버는 매일 한국 시간 새벽 3시에 만료된 세션의 대화, 메시지, 문서 버전을 함께 삭제합니다. 서버가 중단된 경우 SQLite를 다시 열 때 직전 새벽 3시 기준으로 정리합니다. 만료된 세션으로 요청하면 해당 세션은 즉시 삭제합니다. 에이전트 세션의 유효 기간은 내부망 에이전트가 관리합니다.

SQLite의 `users.owner_id`는 기존 대화의 `owner_id`와 같습니다. `type`은 쿠키에 동의한 `guest` 또는 `temporary`이며, 생성·최근 활동·만료 시각은 Unix 밀리초로 저장합니다. 게스트의 대화 목록 조회, 메시지 전송, 문서 조회·저장 등 요청이 성공하면 쿠키와 DB 만료일을 그 시점부터 365일 뒤로 갱신합니다. 쿠키가 만료되거나 삭제되면 다시 동의를 요청합니다.

매일 한국 시간 새벽 3시에 만료된 게스트의 사용자 정보, 대화, 메시지, 문서 버전을 함께 삭제합니다. 서버 중단 후 DB를 열 때도 직전 새벽 3시 기준으로 정리합니다.

사이드바에서 대화 옆 **⋯ → 삭제**를 누르거나, **선택**을 눌러 여러 대화를 체크합니다. **전체 선택**으로 목록 전체를 선택할 수 있습니다. 삭제를 확인하면 선택한 대화, 메시지, 문서 버전이 SQLite에서 함께 삭제됩니다. 사용자와 쿠키 동의는 유지됩니다.

사이드바 하단의 **쿠키 저장 동의 철회**를 확인하면 연결된 게스트 정보, 모든 대화, 메시지, 문서 버전을 SQLite에서 즉시 삭제합니다. 이 앱의 대화 쿠키를 삭제하고 동의 화면으로 돌아갑니다. 임시 이용 중에는 철회 버튼이 표시되지 않습니다.

대화·문서 POST 및 DELETE 요청에는 목록 조회 시 받은 `sessionKey`를 `X-Chat-Session` 헤더로 전송합니다. `DELETE /api/conversations`에 `conversationIds` 배열을 보내면 새 세션 키를 반환합니다. 쿠키 변경, 임시 세션 만료, 대화 삭제 후에는 기존 키로 보낸 요청이 412로 거절되며 화면을 다시 불러옵니다.

모의 에이전트만 개별 실행할 때는 `./start-test-agent.sh`를 사용합니다.

## 화면 이름과 로고 바꾸기

`.env.local`의 `APP_NAME`은 첫 화면 제목과 브라우저 탭 이름에 사용됩니다. 로고는 `public/`에 넣고, `APP_LOGO_PATH`에 `/`로 시작하는 경로를 지정합니다. 예를 들어 `public/logo.png`는 `/logo.png`입니다. 기본 로고는 [홍성군 공식 누리집의 심벌마크](https://www.hongseong.go.kr/kor/sub04_010701.do)입니다. 설정을 바꾼 뒤 UI 서버를 재시작하면 적용됩니다.

## Markdown 문서 작성과 편집

문서 작성은 **CLABI Agent**에서만 지원합니다. 위의 ReAct 설정으로 연결한 뒤 “문서 생성 도구로 주간보고 초안 작성해줘.”를 보내세요. CLOVA Studio 에이전트와 로컬 모의 서버의 **일반 안내**, **문서 안내**는 `SendStreamingMessage`의 결과를 채팅 답변으로만 표시합니다.

첫 문서가 도착하면 데스크톱은 오른쪽 패널, 모바일은 채팅을 덮는 미리보기를 엽니다. 새로고침 후에는 대화 목록에서 기존 대화를 선택하고 **문서 보기**를 누릅니다.

- **편집**에서 Markdown 원문을 고친 뒤 **저장** 또는 Ctrl/Cmd + S로 새 버전을 저장합니다. 저장 전에는 채팅 전송이 잠시 중지됩니다.
- 문서가 열려 있으면 입력창 위에 **현재 문서**와 버전이 표시됩니다. 메시지를 보내면 UI 서버가 SQLite에서 해당 버전이 최신인지 확인하고 원문을 함께 전달합니다. 일반 채팅을 하려면 **문서 닫기**를 누르세요. 모바일은 **채팅으로**를 눌러 문서를 연결한 상태로 입력창에 돌아갑니다.
- 이전 버전을 보는 중에는 전송할 수 없습니다. 최신 버전을 선택하거나 이전 버전을 복원한 후 전송하세요.
- **버전 기록**에서 이전 내용을 확인하고 **이 버전 복원**으로 새 버전을 만들 수 있습니다. 이전 버전은 그대로 보존됩니다.
- **복사**와 **다운로드**는 화면에서 선택한 Markdown 원문을 사용합니다. 다운로드 파일의 확장자는 `.md`입니다.
- 데스크톱에서는 문서 왼쪽 경계선을 드래그하거나 경계선에 포커스를 두고 좌우 방향키를 눌러 너비를 조절합니다. 더블클릭하면 기본 너비로 돌아갑니다.

문서와 버전은 기존 SQLite 파일의 `document_versions`에 대화별로 저장합니다. 작업이나 대화 저장이 실패하면 임시 미리보기를 닫고 직전 버전을 유지합니다. 다른 탭에서 먼저 저장한 경우에는 덮어쓰지 않습니다. 기존에 메모리에만 존재했던 문서는 소급 복원되지 않습니다.

대화 목록에는 문서 유무만 표시하고 **문서 보기**를 누르면 해당 대화의 버전들을 조회합니다. CLABI 요청 형식은 `lib/current-document.ts`에 분리했습니다. 현재는 기존 메시지에 문서 원문을 덧붙입니다. 응답의 `artifact.metadata.document_action`이 `create`이면 새 문서로 저장하고 `revise`이면 요청 시 선택한 문서에 반영합니다. 구분값이 없으면 Artifact ID로 문서를 구분합니다.

## 대화 스트리밍

브라우저가 `POST /api/chat`에 `Accept: text/event-stream`을 보내면 CLOVA 에이전트는 [SendStreamingMessage](https://alpha-docs.clovastudio-gov.com/api-reference/a2a-streaming)로 호출합니다. `result`만 채팅에 표시하고 `append: true`가 아닌 조각은 기존 답변을 교체합니다. 마지막 작업 상태가 완료일 때만 답변을 확정합니다.

CLABI Agent는 ReAct의 `message/stream`을 호출합니다. 서버는 SSE의 개별 문서 이벤트와 완료 Task의 문서 목록, 단일 JSON Task 응답을 처리합니다. SSE의 각 `data`는 JSON 객체입니다.

- `statusUpdate`는 작업 상태와 메시지 조각을 전달합니다. `replace: true`이면 기존 답변을 교체합니다. 진행 설명이 있으면 `label`에 담습니다.
- `artifactUpdate`는 `artifactId`별 Markdown 원문을 `text`에 담습니다. `append`가 참이면 이어 붙이고, 그 외에는 교체합니다. `lastChunk`는 해당 문서의 마지막 조각을 표시합니다.
- `done`은 SQLite에 저장한 `conversation`을 전달합니다. 에이전트 오류도 기존 방식대로 대화에 기록합니다. 저장 실패 시에는 `error` 이벤트를 보냅니다.

완료된 요청을 재전송하거나 스트리밍을 요청하지 않으면 기존 JSON 응답을 반환합니다. CLABI 스트리밍 요청에서는 문서와 별도인 채팅 답변을 이력에 저장합니다. 답변이 없거나 문서와 같으면 완료 문구만 저장합니다. 문서는 완료된 답변과 같은 트랜잭션에서 저장합니다.

채팅 수식, 스트림 파서, 문서 병합 테스트는 `npm test`로 실행합니다. `npm run build` 후 `npm run test:documents`를 실행하면 임시 SQLite DB와 모의 CLABI 및 CLOVA 서버로 문서 저장, 버전 충돌, 재전송 및 만료 처리를 검증합니다.

## 채팅 API

`GET /api/conversations`에서 받은 `sessionKey`를 `X-Chat-Session`에 넣고, 같은 브라우저의 동의 쿠키 또는 임시 사용자의 `X-Temporary-Chat` 헤더를 함께 전송합니다. 다음은 CLABI Agent가 활성화된 경우의 요청 예시입니다.

```http
POST /api/chat
Content-Type: application/json
X-Chat-Session: <sessionKey>
X-Temporary-Chat: <목록 조회에 사용한 임시 토큰>

{"conversationId":"demo","turnId":"1-2-3-4","agentId":"agent-work:react","message":"안녕하세요"}
```

- CLOVA Studio를 사용할 때는 목록에서 선택한 에이전트의 ID를 `agentId`로 보냅니다.
- 같은 대화는 `conversationId`를 유지합니다. 새 질문마다 숫자 네 묶음을 하이픈으로 연결한 `turnId`를 생성하고 동일한 요청을 재시도할 때만 재사용합니다. 서버가 SQLite에서 이전 대화의 컨텍스트와 진행 중인 작업 ID를 조회합니다.
- 문서에 이어 질문할 때는 `artifactId`와 `version`을 함께 보냅니다.
- JSON 응답의 `conversation`에는 저장된 질문과 답변이 포함됩니다. 에이전트 오류는 `entries`에 기록되며, 요청 검증 또는 저장 실패 시 응답에 `error`가 포함됩니다.

Next.js 서버는 CLOVA 요청을 최대 570초 기다립니다. 배포 환경에서 프록시나 서버의 요청 제한이 더 짧으면 그 제한이 먼저 적용됩니다.

## 확인 명령

```bash
npm run lint
npm run typecheck
npm run build
python3 -m unittest discover -s test-agent
```
