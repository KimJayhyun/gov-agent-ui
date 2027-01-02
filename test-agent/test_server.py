import json
import unittest
from contextlib import closing
from http.client import HTTPConnection
from threading import Thread
from urllib.request import urlopen
from uuid import uuid4

from server import LIST_PATH, PREFIX, MockServer

PATH = f"{PREFIX}test-agent/a2a"


class AgentHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = MockServer(
            ("127.0.0.1", 0), "test-key", "test-agent", stream_delay=0, additional_agent_slug="test-documents"
        )
        cls.thread = Thread(target=cls.server.serve_forever)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def request(self, method, path, payload=None, key="test-key"):
        with closing(HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)) as connection:
            body = payload if payload is None or isinstance(payload, bytes) else json.dumps(payload)
            connection.request(method, path, body, {
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            })
            response = connection.getresponse()
            return response.status, response.getheader("Content-Type"), response.read()

    def rpc(self, method, params):
        return self.request("POST", PATH, {"jsonrpc": "2.0", "id": 42, "method": method, "params": params})

    def message(self, text, method="SendMessage", **ids):
        return self.rpc(method, {"message": {
            "messageId": str(uuid4()),
            "role": "user",
            "parts": [{"text": text}],
            **ids,
        }})

    def test_agent_catalog_and_context_isolation(self):
        self.assertEqual(self.request("GET", LIST_PATH, key="wrong")[0], 401)
        code, _, body = self.request("GET", LIST_PATH + "?limit=1")
        self.assertEqual(code, 200)
        first = json.loads(body)
        self.assertEqual(first["total"], 2)
        self.assertEqual(len(first["agents"]), 1)
        _, _, body = self.request("GET", LIST_PATH + "?limit=1&skip=1")
        second = json.loads(body)
        self.assertEqual(
            {row["agent_slug"] for row in first["agents"] + second["agents"]},
            {"test-agent", "test-documents"},
        )
        _, _, body = self.request("GET", LIST_PATH + "?mode=harness")
        self.assertEqual(json.loads(body)["agents"][0]["agent_slug"], "test-documents")

        _, _, body = self.message("/ask")
        context_id = json.loads(body)["result"]["task"]["contextId"]
        path = f"{PREFIX}test-documents/a2a"
        request = {
            "jsonrpc": "2.0", "id": 42, "method": "SendMessage",
            "params": {"message": {"messageId": str(uuid4()), "role": "user", "parts": [{"text": "서울"}]}},
        }
        _, _, body = self.request("POST", path, request)
        self.assertEqual(json.loads(body)["result"]["task"]["status"]["state"], "TASK_STATE_COMPLETED")
        request["params"]["message"]["contextId"] = context_id
        _, _, body = self.request("POST", path, request)
        self.assertEqual(json.loads(body)["error"]["code"], -32602)

    def test_resume_and_paginate(self):
        code, _, body = self.message("/ask")
        self.assertEqual(code, 200)
        task = json.loads(body)["result"]["task"]
        self.assertEqual(task["status"]["state"], "TASK_STATE_INPUT_REQUIRED")
        self.assertIn("ask_user", task["status"]["message"]["parts"][1]["data"])

        context = task["contextId"]
        _, _, body = self.message("서울", contextId=context, taskId=task["id"])
        completed = json.loads(body)["result"]["task"]
        self.assertEqual(completed["id"], task["id"])
        self.assertEqual(completed["status"]["state"], "TASK_STATE_COMPLETED")
        self.assertIn("서울", completed["artifacts"][0]["parts"][0]["text"])

        _, _, body = self.message("다음 질문", contextId=context)
        second = json.loads(body)["result"]["task"]
        _, _, body = self.rpc("ListTasks", {"contextId": context, "pageSize": 1})
        page = json.loads(body)["result"]
        self.assertEqual(page["totalSize"], 2)
        self.assertEqual(page["tasks"][0]["id"], task["id"])
        _, _, body = self.rpc("ListTasks", {"contextId": context, "pageToken": page["nextPageToken"]})
        self.assertEqual(json.loads(body)["result"]["tasks"][0]["id"], second["id"])

    def test_stream_replaces_accumulated_answer(self):
        code, content_type, body = self.message("안녕하세요", "SendStreamingMessage")
        self.assertEqual((code, content_type), (200, "text/event-stream"))
        frames = body.decode().strip().split("\n\n")
        events = [json.loads(frame.removeprefix("data: "))["result"] for frame in frames]
        task = events[0]["task"]
        self.assertEqual(task["status"]["state"], "TASK_STATE_SUBMITTED")
        updates = [event["artifactUpdate"] for event in events if "artifactUpdate" in event]
        self.assertEqual(len(updates), 3)
        self.assertTrue(updates[1]["append"])
        self.assertTrue(updates[-1]["lastChunk"])
        self.assertNotIn("append", updates[-1])
        parts = [update["artifact"]["parts"][0]["text"] for update in updates]
        self.assertEqual(parts[0] + parts[1], parts[2])
        self.assertIn("안녕하세요", parts[2])
        self.assertEqual(events[-1]["statusUpdate"]["status"]["state"], "TASK_STATE_COMPLETED")
        _, _, body = self.rpc("GetTask", {"id": task["id"]})
        self.assertEqual(json.loads(body)["result"]["status"]["state"], "TASK_STATE_COMPLETED")

    def test_source_snapshot_and_links(self):
        code, mime, body = self.message("/sources", "SendStreamingMessage")
        self.assertEqual((code, mime), (200, "text/event-stream"))
        events = [json.loads(frame.removeprefix("data: "))["result"]
                  for frame in body.decode().strip().split("\n\n")]
        self.assertEqual(events[-1]["statusUpdate"]["status"]["state"], "TASK_STATE_COMPLETED")
        updates = [e["artifactUpdate"] for e in events if "artifactUpdate" in e]
        self.assertEqual([u["artifact"]["artifactId"] for u in updates],
                         ["result", "reasoning", "result", "result", "result"])
        self.assertEqual([u.get("append", False) for u in updates], [False, False, False, True, False])
        self.assertTrue(updates[-1]["lastChunk"])
        for update in updates[:-1]:
            self.assertEqual(len(update["artifact"]["parts"]), 1)
        text, citations = updates[-1]["artifact"]["parts"]
        self.assertEqual(text["text"], "".join(u["artifact"]["parts"][0]["text"] for u in updates[2:4]))
        self.assertEqual(citations["mediaType"], "application/json")
        document, law = citations["data"]
        self.assertEqual((document["start_page"], document["end_page"]), ("3", "4"))
        self.assertIn("label", law)
        self.assertNotIn("download_url", law)
        for field in ("url", "preview_url", "download_url"):
            with urlopen(document[field], timeout=3) as response:
                self.assertEqual(response.status, 200)
                self.assertIn(document["snippet"], response.read().decode())
                self.assertEqual(response.headers.get_content_disposition(),
                                 "attachment" if field == "download_url" else None)
        _, _, body = self.message("/sources")
        self.assertEqual(json.loads(body)["result"]["task"]["artifacts"][0], updates[-1]["artifact"])

    def test_failed_work_and_cancel(self):
        code, _, body = self.message("/fail")
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)["result"]["task"]["status"]["state"], "TASK_STATE_FAILED")
        _, _, body = self.message("/ask")
        task = json.loads(body)["result"]["task"]
        for _ in range(2):
            _, _, body = self.rpc("CancelTask", {"id": task["id"]})
            self.assertEqual(json.loads(body)["result"]["status"]["state"], "TASK_STATE_CANCELED")

    def test_error_response_formats(self):
        self.assertEqual(self.request("POST", PATH, {}, key="wrong")[0], 401)
        code, _, body = self.request("POST", PATH, b"{")
        self.assertEqual((code, body), (400, b""))
        self.assertEqual(self.request("POST", PATH, {"jsonrpc": "1.0"})[0], 422)
        code, content_type, body = self.rpc("SendStreamingMessage", {"message": {}})
        self.assertEqual((code, content_type), (200, "application/json"))
        self.assertEqual(json.loads(body)["error"]["code"], -32602)
        _, _, body = self.rpc("message/send", {})
        self.assertEqual(json.loads(body)["error"]["code"], -32601)
