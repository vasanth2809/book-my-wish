import io
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from edge_native_host import serve


class FakeProbe:
    def __init__(self):
        self.calls = []
        self.session = type("Session", (), {"close": lambda self: None})()

    def probe(self, payload):
        self.calls.append(payload)
        return {"ok": True, "status": 200, "reason": "matched"}


def frame(message):
    raw = json.dumps(message).encode()
    return struct.pack("<I", len(raw)) + raw


def test_native_host_framing_and_probe_dispatch():
    inp, out, probe = io.BytesIO(frame({"type": "ping", "requestId": 4}) + frame({
        "type": "probe", "requestId": 5, "url": "https://in.bookmyshow.com/cinemas/a/buytickets/x",
        "markers": {"title": "Film"},
    })), io.BytesIO(), FakeProbe()
    serve(inp, out, probe)
    out.seek(0)
    replies = []
    while header := out.read(4):
        size = struct.unpack("<I", header)[0]
        replies.append(json.loads(out.read(size)))
    assert replies[0] == {"type": "pong", "requestId": 4}
    assert replies[1]["type"] == "probe_result" and replies[1]["requestId"] == 5
    assert replies[1]["result"]["ok"] is True
    assert probe.calls == [{"url": "https://in.bookmyshow.com/cinemas/a/buytickets/x", "markers": {"title": "Film"}}]


if __name__ == "__main__":
    test_native_host_framing_and_probe_dispatch()
    print("Native host framing and probe dispatch passed")


def check_installed_chrome_host():
    """Optional installed-host test. No listing probe or live site traffic."""
    from tempfile import TemporaryDirectory
    from test_extension import build_driver
    with TemporaryDirectory(prefix='bmw-native-') as root:
        browser, extension_id = build_driver(Path(root), False)
        with browser:
            browser.get(f'chrome-extension://{extension_id}/sidepanel/index.html')
            outcome = browser.execute_async_script("""
                const done = arguments[arguments.length - 1];
                (async () => {
                    const st = await chrome.runtime.sendMessage({type:'PANEL_BRIDGE_STATUS'});
                    if (st.connected && !st.http) return done(st);
                    const port = chrome.runtime.connectNative('com.bookmywish.edge_bridge');
                    port.onDisconnect.addListener(() => done({error: chrome.runtime.lastError?.message || 'Host disconnected'}));
                    port.onMessage.addListener(m => done({reply:m.type}));
                    port.postMessage({type:'ping',requestId:1});
                })().catch(e=>done({error:String(e)}));
            """)
            print("Disposable Chrome profile", extension_id, outcome)
            assert outcome.get("connected") and not outcome.get("http"), outcome


if __name__ == '__main__' and '--installed' in sys.argv:
    check_installed_chrome_host()
