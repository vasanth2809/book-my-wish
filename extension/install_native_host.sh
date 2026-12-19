#!/bin/bash
set -euo pipefail

if [[ $# -ne 1 || ! "$1" =~ ^[a-p]{32}$ ]]; then
  echo "Usage: $0 EXTENSION_ID (32 lowercase a-p characters from chrome://extensions)" >&2
  exit 2
fi
extension_id="$1"
extension_dir="$(cd "$(dirname "$0")" && pwd)"
python="${BMW_PYTHON:-$extension_dir/../frontend/.venv-demo/bin/python}"
if [[ ! -x "$python" ]]; then python="$(command -v python3 || true)"; fi
if [[ -z "$python" || ! -x "$python" ]]; then echo "python3 not found" >&2; exit 1; fi
umask 077
"$python" -c 'import curl_cffi.requests'
host_dir="$HOME/Library/Application Support/Book My Wish/native-host"
manifest_dir="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
mkdir -p "$host_dir" "$manifest_dir"
launcher="$host_dir/edge-native-host"
manifest="$manifest_dir/com.bookmywish.edge_bridge.json"
printf '#!/bin/bash\nexec %q %q\n' "$python" "$extension_dir/edge_native_host.py" > "$launcher"
chmod 700 "$launcher"
python3 - "$manifest" "$launcher" "$extension_id" <<'PY'
import json, sys
with open(sys.argv[1], "w", encoding="utf-8") as f:
    json.dump({"name":"com.bookmywish.edge_bridge", "description":"Book My Wish local public listing preflight", "path":sys.argv[2], "type":"stdio", "allowed_origins":["chrome-extension://"+sys.argv[3]+"/"]}, f, indent=2)
    f.write("\n")
PY
chmod 600 "$manifest"
echo "Installed Book My Wish native host for extension $extension_id"
echo "Uninstall: rm '$launcher' '$manifest'"
