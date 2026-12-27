"""Test-only loopback Chat Completions fixture. No external configuration is loaded."""
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import uvicorn
from server import provider

agent_calls = []
agent_responses = []
model = 'fixture-model'


class Fixture(BaseHTTPRequestHandler):
    seen = set()

    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != '/v1/chat/completions' or self.headers.get("Authorization") != "Bearer local-fixture":
            self.send_error(401)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        content = body["messages"][1]["content"]
        row = json.loads(content[0]["text"] if isinstance(content, list) else content)
        if row.get("mode") == "chat" or "pendingIds" in row or ("items" in row and "tone" in row["items"][0]):
            agent_calls.append(body)
            reply = agent_responses.pop(0) if agent_responses else {"status": 500}
            time.sleep(reply.get("delay", 0))
            if reply.get("status"):
                self.send_error(reply["status"])
                return
            self.reply(reply["content"])
            return
        pair = row.get("items")
        target = pair[0] if pair else row
        i, zh = target["id"], target["zh"]
        if "慢" in zh:
            time.sleep(1.35)
        if "错号" in zh and zh not in self.seen:
            self.seen.add(zh)
            i += 1
        answer = {"id":i, "ja":"テスト用の候補です。"}
        if pair:
            answer = {"items":[{"id":i,"ja":"学校で"},{"id":pair[1]["id"],"ja":"タイ語を教えています。"}]}
        self.reply(json.dumps(answer))

    def reply(self, content):
        data = {"choices":[{"message":{"content":content}, "finish_reason":"stop"}],
                "usage":{"prompt_tokens":120, "completion_tokens":15}}
        payload = json.dumps(data).encode()
        try:
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


if __name__ == "__main__":
    if not os.getenv("FRAMELINGO_DATA","").startswith("tmp/translation-tests/"):
        raise SystemExit("Isolated test directory required.")
    with ThreadingHTTPServer(("127.0.0.1",0), Fixture) as mock:
        threading.Thread(target=mock.serve_forever, daemon=True).start()
        from fastapi.responses import JSONResponse
        from server.app import app

        @app.middleware("http")
        async def fixtures(request, call_next):
            global model
            if request.url.path == "/fixture" and not request.headers.get("origin"):
                if request.method == "POST":
                    body = await request.json()
                    if "responses" in body:
                        agent_calls.clear()
                        agent_responses[:] = body["responses"]
                    model = body.get("model", "fixture-model")
                return JSONResponse(agent_calls)
            return await call_next(request)

        provider.settings = lambda: provider.Settings(f"http://127.0.0.1:{mock.server_port}/v1",
            model, "local-fixture", 6, 1.0, 2.0)
        uvicorn.run(app, host="127.0.0.1",port=18766,access_log=False,
                    loop="asyncio:SelectorEventLoop",log_level="warning")
