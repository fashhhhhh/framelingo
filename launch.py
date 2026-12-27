"""Start a single local FrameLingo service and optionally open the default browser."""
import argparse
import json
import os
import socket
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path


ROOT = Path(__file__).resolve().parent
local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
PORT_FILE = ROOT / "data" / ".workbench-port"
DEFAULT_PORTS = (8765, 18768, 18769, 18770)


def running(url):
    try:
        with local.open(url + "/api/health", timeout=0.6) as response:
            return json.load(response).get("app") == "FrameLingo"
    except (OSError, ValueError, AttributeError):
        return False


def local_port():
    # Hyper-V may reserve an entire range including 8765. Keep the selected
    # port for the next double-click and for the existing stop script.
    try:
        last = int(PORT_FILE.read_text(encoding="ascii"))
    except (ValueError, OSError):
        last = 8765
    if last in DEFAULT_PORTS and running(f"http://127.0.0.1:{last}"):
        return last
    # Browser storage belongs to an origin, including the port. Prefer the last
    # successful port even after restarting the service.
    ports = sorted(DEFAULT_PORTS, key=lambda port: port != last)
    for port in ports:
        try:
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", port))
            return port
        except OSError:
            if running(f"http://127.0.0.1:{port}"):
                return port
    raise SystemExit("No available loopback port. Specify --port explicitly.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--stop", action="store_true")
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    automatic = args.port is None
    if automatic:
        args.port = local_port()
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
        if automatic:
            PORT_FILE.parent.mkdir(parents=True, exist_ok=True)
            PORT_FILE.write_text(str(args.port), encoding="ascii")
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
