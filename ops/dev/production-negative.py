"""Run after an untagged backend-go build. CT193 dev state only; no credentials printed."""
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import time

root = Path(__file__).resolve().parents[2]
with socket.socket() as reservation:
    reservation.bind(("127.0.0.1", 0))
    port = reservation.getsockname()[1]
env = dict(os.environ, HOME="/var/lib/dev-previews/kiss",
           DASH_DEV_PREVIEW="1", DASH_DEV_AUTOAUTH="1",
           DASH_DATA_DIR="/var/lib/dev-previews/kiss/data",
           DASH_PRIVATE_ICONS_DIR="/var/lib/dev-previews/kiss/private-icons",
           DASH_APP_ROOT=str(root), DASH_BIND="127.0.0.1", DASH_PORT=str(port))
process = subprocess.Popen([str(root / "backend-go/kissdash-go")], env=env,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for attempt in range(50):
        if process.poll() is not None:
            raise RuntimeError("Production test process failed to start")
        try:
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
            headers = {"Host": "dev-kiss.3ld.nl", "X-Forwarded-Proto": "https",
                       "X-KISS-Dev-Proxy-Peer": "192.168.68.86"}
            connection.request("GET", "/api/auth/status", headers=headers)
            response = connection.getresponse()
            assert response.status == 200
            assert response.getheader("Set-Cookie") is None
            assert json.loads(response.read())["authenticated"] is False
            connection.close()
            break
        except ConnectionRefusedError:
            time.sleep(0.1)
    else:
        raise RuntimeError("Production test process did not become ready")
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    connection.request("GET", "/api/config", headers=headers)
    response = connection.getresponse()
    assert response.status == 200
    assert response.getheader("Set-Cookie") is None
    assert "config" in json.loads(response.read())
    connection.close()
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    connection.request("POST", "/api/config", body="{}", headers=dict(headers, Origin="https://dev-kiss.3ld.nl", **{"Content-Type": "application/json"}))
    response = connection.getresponse()
    assert response.status == 401
    assert response.getheader("Set-Cookie") is None
    response.read()
    connection.close()
    print("KISS production binary: canonical dev state and all dev flags cannot autoauthenticate or authorize an unauthenticated mutation.")
finally:
    process.terminate()
    process.wait(timeout=5)
