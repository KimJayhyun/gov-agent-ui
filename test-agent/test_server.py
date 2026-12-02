import json
import unittest
from contextlib import closing
from http.client import HTTPConnection
from threading import Thread
from uuid import uuid4

from server import PREFIX, MockServer

PATH = f"{PREFIX}test-agent/a2a"


class AgentHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = MockServer(("127.0.0.1", 0), "test-key", "test-agent", stream_delay=0)
        cls.thread = Thread(target=cls.server.serve_forever)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def post(self, payload, key="test-key"):
        with closing(HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)) as connection:
            body = payload if isinstance(payload, bytes) else json.dumps(payload)
            connection.request("POST", PATH, body, {
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            })
            response = connection.getresponse()
            return response.status, response.getheader("Content-Type"), response.read()

    def rpc(self, method, params):
        return self.post({"jsonrpc": "2.0", "id": 42, "method": method, "params": params})

    def message(self, text, method="SendMessage", **ids):
        return self.rpc(method, {"message": {
            "messageId": str(uuid4()),
            "role": "user",
            "parts": [{"text": text}],
            **ids,
        }})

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
        self.assertEqual(self.post({}, key="wrong")[0], 401)
        code, _, body = self.post(b"{")
        self.assertEqual((code, body), (400, b""))
        self.assertEqual(self.post({"jsonrpc": "1.0"})[0], 422)
        code, content_type, body = self.rpc("SendStreamingMessage", {"message": {}})
        self.assertEqual((code, content_type), (200, "application/json"))
        self.assertEqual(json.loads(body)["error"]["code"], -32602)
        _, _, body = self.rpc("message/send", {})
        self.assertEqual(json.loads(body)["error"]["code"], -32601)
