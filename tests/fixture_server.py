"""Test-only loopback Chat Completions fixture. No external configuration is loaded."""
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import uvicorn
from server import provider


class Fixture(BaseHTTPRequestHandler):
    seen = set()

    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != '/v1/chat/completions' or self.headers.get("Authorization") != "Bearer local-fixture":
            self.send_error(401)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        row = json.loads(body["messages"][1]["content"])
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
        data = {"choices":[{"message":{"content":json.dumps(answer)}, "finish_reason":"stop"}],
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
        provider.settings = lambda: provider.Settings(f"http://127.0.0.1:{mock.server_port}/v1",
            "fixture-model", "local-fixture", 6, 1.0, 2.0)
        uvicorn.run("server.app:app", host="127.0.0.1",port=18766,access_log=False,
                    loop="asyncio:SelectorEventLoop",log_level="warning")
