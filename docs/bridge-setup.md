# Optional macOS Chrome native bridge

The extension works in browser-only mode when this optional host is absent. The host performs the same one-time public listing preflight as `edge_bridge.py`, through the existing `EdgeProbe` URL allowlist and response checks. It does not access cookies, credentials, seat inventory, or checkout. Its stdio connection remains open while Chrome's service worker is alive; Chrome can restart it after a worker/browser restart.

## Install

1. Load the unpacked extension from `extension/dist` in Chrome at `chrome://extensions` (or use the ID of the installed extension).
2. Copy its 32-character ID, then run from the repository root:

   ```sh
   ./extension/install_native_host.sh EXTENSION_ID
   ```

The command registers a Chrome Native Messaging manifest under `~/Library/Application Support/Google/Chrome/NativeMessagingHosts` and a small launcher under `~/Library/Application Support/Book My Wish/native-host`. It grants access only to the exact supplied Chrome extension ID. By default it uses this checkout's `frontend/.venv-demo/bin/python`; set `BMW_PYTHON` to another Python with `curl_cffi` installed if needed. Re-run after changing the extension ID or moving the checkout.

For BookMyShow, the extension pings this native host when native mode is enabled and uses it for preflight if available. An existing token provides an HTTP fallback. With neither bridge configured the extension runs in browser-only mode. The local simulator uses the HTTP bridge when configured.

## Remove

```sh
rm "$HOME/Library/Application Support/Book My Wish/native-host/edge-native-host" \
  "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.bookmywish.edge_bridge.json"
```

Reload Book My Wish after an update. Chrome reads the manifest when it starts the host.
