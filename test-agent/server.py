"""Local CLOVA Studio Gov Agent v2 mock for text chat integration."""

import argparse
import json
import os
import secrets
import time
from copy import deepcopy
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import uuid4

MAX_BODY = 8 * 1024 * 1024
PREFIX = "/api/v1/external/agents/v2/"
LIST_PATH = "/api/v2/external/agents"
SEND_METHODS = {"SendMessage", "SendStreamingMessage"}
TASK_METHODS = {"GetTask", "ListTasks", "CancelTask"}
INPUT_REQUIRED = "TASK_STATE_INPUT_REQUIRED"
CANCELED = "TASK_STATE_CANCELED"
COMPLETED = "TASK_STATE_COMPLETED"
WORKING = "TASK_STATE_WORKING"


class RpcError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def invalid_params(message):
    return RpcError(-32602, f"InvalidParams: {message}")


def not_found(resource):
    return RpcError(-32001, f"NotFound: {resource} not found")


def status(state, message=None):
    value = {"state": state, "timestamp": datetime.now(timezone.utc).isoformat()}
    if message is not None:
        value["message"] = message
    return value


def agent_message(text, extra_parts=()):
    return {
        "messageId": str(uuid4()),
        "role": "ROLE_AGENT",
        "parts": [{"text": text}, *extra_parts],
    }


def answer_artifact(text):
    return {"artifactId": "result", "name": "result", "parts": [{"text": text}]}


def rpc_response(request_id, **payload):
    return {"jsonrpc": "2.0", "id": request_id, **payload}


def rpc_error(request_id, error):
    return rpc_response(request_id, error={"code": error.code, "message": str(error)})


class MockAgent:
    def __init__(self, slug, name, description, mode):
        timestamp = datetime.now(timezone.utc).isoformat()
        self.info = {
            "agent_slug": slug,
            "name": name,
            "description": description,
            "mode": mode,
            "is_deployed": True,
            "tags": [],
            "example_prompts": [],
            "created_dt": timestamp,
            "updated_dt": timestamp,
        }
        self.contexts = {}
        self.tasks = {}
        self.lock = Lock()

    def prepare_message(self, params, base_url):
        message = params.get("message")
        if not isinstance(message, dict) or message.get("role") != "user":
            raise invalid_params("expected a message with role user")
        message_id = message.get("messageId")
        if not isinstance(message_id, str) or not message_id:
            raise invalid_params("messageId is required")
        parts = message.get("parts")
        if not isinstance(parts, list) or not parts:
            raise invalid_params("at least one text part is required")
        if any(not isinstance(part, dict) or not isinstance(part.get("text"), str) for part in parts):
            raise invalid_params("this mock agent accepts text parts only")
        text = "\n".join(part["text"] for part in parts)
        if not text.strip():
            raise invalid_params("at least one non-empty text part is required")

        context_id = message.get("contextId")
        if "contextId" in message and (
            not isinstance(context_id, str) or context_id not in self.contexts
        ):
            raise invalid_params("use a contextId returned by this agent")
        task_id = message.get("taskId")
        if "taskId" in message and (not isinstance(task_id, str) or not task_id):
            raise invalid_params("taskId must be a non-empty string")
        previous = self.tasks.get(task_id)
        resumed = previous is not None and previous["status"]["state"] == INPUT_REQUIRED
        if resumed and previous["contextId"] != context_id:
            raise invalid_params("contextId must match the task being resumed")

        if context_id is None:
            context_id = str(uuid4())
            self.contexts[context_id] = []
        context_tasks = self.contexts[context_id]
        if not resumed:
            task_id = str(uuid4())
            context_tasks.append(task_id)

        history = [*previous["history"]] if resumed else []
        history.append({"messageId": message_id, "role": "ROLE_USER", "parts": parts})
        initial = {
            "id": task_id,
            "contextId": context_id,
            "status": status(WORKING if resumed else "TASK_STATE_SUBMITTED"),
            "history": history,
        }
        final = deepcopy(initial)
        if text.strip() == "/fail":
            final["status"] = status(
                "TASK_STATE_FAILED", agent_message("The agent run exceeded the time limit.")
            )
        elif text.strip() == "/ask" and not resumed:
            question = "어느 지역을 기준으로 안내해 드릴까요?"
            final["status"] = status(
                INPUT_REQUIRED,
                agent_message(question, [{
                    "data": {"ask_user": {"question": question}},
                    "mediaType": "application/json",
                }]),
            )
        else:
            turn = len(context_tasks)
            answer = f"모의 에이전트 응답 ({turn}번째 작업)\n\n{text}"
            if text.strip() == "/sources":
                answer = "신청서와 구비 서류를 함께 제출하세요. 접수 후 처리 상황을 확인할 수 있습니다."
            final["status"] = status(COMPLETED)
            final["artifacts"] = [answer_artifact(answer)]
            if text.strip() == "/sources":
                final["artifacts"][0]["parts"].append({"mediaType": "application/json", "data": [
                    {"ref": 1, "document_title": "민원 신청 안내서.txt", "document_id": "doc-1",
                     "collection_id": "collection-1", "chunk_id": "chunk-3", "score": 0.93,
                     "metadata": {"year": 2026}, "collection_name": "모의 민원 자료",
                     "start_page": "3", "end_page": "4", "snippet": "신청서와 구비 서류를 함께 제출합니다.",
                     "url": base_url + "/sample/original", "preview_url": base_url + "/sample/preview",
                     "download_url": base_url + "/sample/download"},
                    {"ref": 2, "label": "민원 처리 절차 안내", "snippet": "접수 후 처리 상황을 확인할 수 있습니다."},
                ]})
            final["history"].append(agent_message(answer))

        # Usage is deterministic fixture data, not tokenizer output.
        usage = {"input_tokens": 12, "output_tokens": 20, "total_tokens": 32}
        return initial, final, usage

    def list_tasks(self, params):
        context_id = params.get("contextId")
        if not isinstance(context_id, str) or not context_id:
            raise invalid_params("contextId is required")
        ids = self.contexts.get(context_id, [])
        size = params.get("pageSize", 20)
        if type(size) is not int or not 1 <= size <= 100:
            raise invalid_params("pageSize must be between 1 and 100")
        token = params.get("pageToken")
        offset = 0
        if "pageToken" in params:
            if not isinstance(token, str) or not token.startswith(f"{context_id}:"):
                raise invalid_params("invalid pageToken")
            offset = parse_number(token.rsplit(":", 1)[-1])
            if not 0 < offset < len(ids):
                raise invalid_params("invalid pageToken")
        end = offset + size
        result = {"tasks": [self.tasks[task_id] for task_id in ids[offset:end]], "totalSize": len(ids)}
        if end < len(ids):
            result["nextPageToken"] = f"{context_id}:{end}"
        return result

    def task_method(self, method, params):
        with self.lock:
            if method == "ListTasks":
                return self.list_tasks(params)
            task_id = params.get("id")
            if not isinstance(task_id, str) or not task_id:
                raise invalid_params("id is required")
            task = self.tasks.get(task_id)
            if task is None:
                raise not_found("task")
            if method == "CancelTask":
                state = task["status"]["state"]
                if state == INPUT_REQUIRED:
                    task = {**task, "status": status(CANCELED)}
                    self.tasks[task_id] = task
                elif state != CANCELED:
                    raise RpcError(-32002, "InvalidState: task cannot be canceled")
            return task


def parse_number(value):
    try:
        return int(value)
    except (ValueError, TypeError):
        return -1


class MockServer(ThreadingHTTPServer):
    def __init__(self, address, api_key, agent_slug, stream_delay=0.12, additional_agent_slug=None):
        super().__init__(address, Handler)
        self.api_key = api_key.encode()
        self.stream_delay = stream_delay
        self.agents = {
            agent_slug: MockAgent(agent_slug, "일반 안내", "민원과 공공 서비스 안내용 모의 에이전트", "workflow"),
        }
        if additional_agent_slug:
            self.agents[additional_agent_slug] = MockAgent(
                additional_agent_slug, "문서 안내", "문서 관련 질문용 모의 에이전트", "harness"
            )


class Handler(BaseHTTPRequestHandler):
    def send_json(self, code, body):
        content = json.dumps(body, ensure_ascii=False).encode("utf-8", errors="backslashreplace")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def send_empty(self, code):
        self.send_response(code)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def check_api_key(self):
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        if scheme.lower() == "bearer" and secrets.compare_digest(token.encode(), self.server.api_key):
            return True
        self.send_json(401, {"error": {"message": "Invalid API key", "type": "invalid_api_key"}})
        return False

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path in {"/sample/original", "/sample/preview", "/sample/download"}:
            body = "민원 신청 안내서 (모의 자료)\n3–4쪽 신청서와 구비 서류를 함께 제출합니다.".encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            if url.path == "/sample/download":
                self.send_header("Content-Disposition", 'attachment; filename="guide.txt"')
            self.end_headers()
            self.wfile.write(body)
            return
        if url.path != LIST_PATH:
            self.send_empty(404)
            return
        if not self.check_api_key():
            return

        query = parse_qs(url.query, keep_blank_values=True)
        mode = query.get("mode", [None])[0]
        search = query.get("search", [""])[0].casefold()
        try:
            skip = max(0, int(query.get("skip", ["0"])[0]))
            limit = int(query.get("limit", ["100"])[0])
        except ValueError:
            self.send_json(422, {"error": "invalid_params"})
            return
        if mode not in (None, "workflow", "harness"):
            self.send_json(422, {"error": "invalid_params"})
            return
        limit = min(limit, 1000) if limit > 0 else 100
        agents = [
            agent.info for agent in self.server.agents.values()
            if search in agent.info["name"].casefold() and (mode is None or mode == agent.info["mode"])
        ]
        agents.sort(key=lambda item: item["updated_dt"], reverse=True)
        self.send_json(200, {"agents": agents[skip:skip + limit], "total": len(agents)})

    def do_POST(self):
        path = urlsplit(self.path).path
        if not path.startswith(PREFIX) or not path.endswith("/a2a"):
            self.send_empty(404)
            return
        slug = unquote(path[len(PREFIX):-len("/a2a")])
        if not slug or "/" in slug:
            self.send_empty(404)
            return
        if not self.check_api_key():
            return
        size = parse_number(self.headers.get("Content-Length"))
        if size > MAX_BODY:
            error = RpcError(-32600, "InvalidRequest: request body exceeds 8 MB")
            self.send_json(413, rpc_error(None, error))
            return
        if size < 0:
            self.send_empty(400)
            return
        try:
            request = json.loads(self.rfile.read(size))
        except (ValueError, RecursionError):
            self.send_empty(400)
            return
        if (
            not isinstance(request, dict)
            or request.get("jsonrpc") != "2.0"
            or type(request.get("id")) not in (str, int)
            or not isinstance(request.get("method"), str)
            or not isinstance(request.get("params"), dict)
        ):
            self.send_json(422, {"error": "invalid_params"})
            return

        request_id = request["id"]
        method = request["method"]
        params = request["params"]
        try:
            agent = self.server.agents.get(slug)
            if agent is None:
                raise not_found("agent")
            if method in TASK_METHODS:
                self.send_json(200, rpc_response(
                    request_id, result=agent.task_method(method, params)
                ))
            elif method in SEND_METHODS:
                self.send_message(agent, request_id, method, params)
            else:
                raise RpcError(-32601, "MethodNotFound: unsupported method")
        except RpcError as error:
            self.send_json(200, rpc_error(request_id, error))

    def send_message(self, agent, request_id, method, params):
        streaming = method == "SendStreamingMessage"
        with agent.lock:
            initial, final, usage = agent.prepare_message(params, f"http://127.0.0.1:{self.server.server_port}")
            agent.tasks[final["id"]] = (
                {**initial, "status": status(WORKING)} if streaming else final
            )
        if streaming:
            try:
                self.send_stream(agent, request_id, initial, final, usage)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        task = {**final, "metadata": {"usage": usage}}
        self.send_json(200, rpc_response(request_id, result={"task": task}))

    def send_stream(self, agent, request_id, initial, final, usage):
        ids = {"taskId": final["id"], "contextId": final["contextId"]}

        def emit(event):
            data = json.dumps(rpc_response(request_id, result=event), ensure_ascii=False)
            self.wfile.write(f"data: {data}\n\n".encode("utf-8", errors="backslashreplace"))
            self.wfile.flush()

        def update_status(value, **fields):
            emit({"statusUpdate": {**ids, "status": value, **fields}})

        def update_artifact(text, **flags):
            artifact = final["artifacts"][0] if flags.get("lastChunk") else answer_artifact(text)
            emit({"artifactUpdate": {**ids, "artifact": artifact, **flags}})

        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            emit({"task": initial})
            update_status(status(WORKING, agent_message("Working on the request.")))
            if final["status"]["state"] == COMPLETED:
                answer = final["artifacts"][0]["parts"][0]["text"]
                if len(final["artifacts"][0]["parts"]) > 1:
                    update_artifact("검색 중입니다.")
                    emit({"artifactUpdate": {**ids, "artifact": {
                        "artifactId": "reasoning", "parts": [{"text": "내부 추론 테스트"}],
                    }}})
                    time.sleep(self.server.stream_delay)
                split = len(answer) // 2
                update_artifact(answer[:split])
                time.sleep(self.server.stream_delay)
                update_artifact(answer[split:], append=True)
                time.sleep(self.server.stream_delay)
                update_artifact(answer, lastChunk=True)
        finally:
            with agent.lock:
                agent.tasks[final["id"]] = final
        update_status(final["status"], metadata={"usage": usage})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--api-key", default=os.getenv("CLOVA_API_KEY", "test-key"))
    parser.add_argument("--agent-slug", default=os.getenv("CLOVA_AGENT_SLUG", "test-agent"))
    parser.add_argument("--additional-agent-slug", help="add a second mock agent for discovery and selection")
    parser.add_argument("--stream-delay", type=float, default=0.12, help="seconds between answer chunks")
    args = parser.parse_args()
    if not args.api_key or not args.agent_slug or "/" in args.agent_slug:
        parser.error("provide a non-empty API key and a single-segment agent slug")
    if args.additional_agent_slug is not None and (
        not args.additional_agent_slug or "/" in args.additional_agent_slug or args.additional_agent_slug == args.agent_slug
    ):
        parser.error("provide a distinct single-segment additional agent slug")
    if not 0 <= args.stream_delay < float("inf"):
        parser.error("--stream-delay must be finite and non-negative")
    with MockServer(
        (args.host, args.port), args.api_key, args.agent_slug, args.stream_delay, args.additional_agent_slug
    ) as server:
        print(f"Mock agent {args.agent_slug} listening on http://{args.host}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
