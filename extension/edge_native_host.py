"""Chrome Native Messaging host for Book My Wish's optional listing preflight."""
import json
import struct
import sys

from edge_bridge import EdgeProbe


def read_message(stream):
    header = stream.read(4)
    if not header:
        return None
    if len(header) != 4:
        raise EOFError("short native message header")
    size = struct.unpack("<I", header)[0]
    if size > 1024 * 1024:
        raise ValueError("native message too large")
    data = stream.read(size)
    if len(data) != size:
        raise EOFError("short native message")
    return json.loads(data.decode("utf-8"))


def write_message(stream, message):
    data = json.dumps(message, separators=(",", ":")).encode("utf-8")
    stream.write(struct.pack("<I", len(data)))
    stream.write(data)
    stream.flush()


def serve(stdin=None, stdout=None, probe=None):
    stdin, stdout = stdin or sys.stdin.buffer, stdout or sys.stdout.buffer
    probe = probe or EdgeProbe("http://127.0.0.1:4177")
    try:
        while True:
            message = read_message(stdin)
            if message is None:
                break
            request_id = message.get("requestId") if isinstance(message, dict) else None
            if isinstance(message, dict) and message.get("type") == "ping":
                write_message(stdout, {"type": "pong", "requestId": request_id})
                continue
            if not isinstance(message, dict) or message.get("type") != "probe":
                result = {"ok": False, "reason": "Unsupported native bridge request."}
            else:
                result = probe.probe({"url": message.get("url", ""), "markers": message.get("markers", {})})
            write_message(stdout, {"type": "probe_result", "requestId": request_id, "result": result})
    finally:
        probe.session.close()


if __name__ == "__main__":
    serve()
