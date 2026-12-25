"""Start a single local FrameLingo service and optionally open the default browser."""
import argparse
import json
import os
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path


ROOT = Path(__file__).resolve().parent
local = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def running(url):
    try:
        with local.open(url + "/api/health", timeout=0.6) as response:
            return json.load(response).get("app") == "FrameLingo"
    except (OSError, ValueError, AttributeError):
        return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--stop", action="store_true")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}"
    stop = ROOT / "data" / f".stop-{args.port}"
    if args.stop:
        if running(url):
            stop.parent.mkdir(exist_ok=True)
            stop.touch()
            for _ in range(50):
                if not running(url):
                    break
                time.sleep(0.1)
            else:
                raise SystemExit("Could not stop FrameLingo. Close the original console with Ctrl+C.")
        return
    if running(url):
        if not args.no_browser:
            webbrowser.open(url)
        return
    if not (Path(os.environ.get("FRAMELINGO_DIST", ROOT / "dist")) / "index.html").is_file():
        raise SystemExit("Run npm.cmd run build in the project directory first.")

    import uvicorn

    os.chdir(ROOT)
    stop.unlink(missing_ok=True)
    # Windows browser seeks can reset an unfinished MP4 range request.
    server = uvicorn.Server(uvicorn.Config("server.app:app", host="127.0.0.1", port=args.port,
                            loop="asyncio:SelectorEventLoop", log_level="warning", access_log=False))

    def monitor():
        while not server.started:
            time.sleep(0.1)
        if not args.no_browser:
            webbrowser.open(url)
        while not server.should_exit:
            if stop.exists():
                stop.unlink(missing_ok=True)
                server.should_exit = True
                break
            time.sleep(0.4)

    threading.Thread(target=monitor, daemon=True).start()
    print(f"FrameLingo    {url}\nPress Ctrl+C to stop.", flush=True)
    server.run()


if __name__ == "__main__":
    main()
