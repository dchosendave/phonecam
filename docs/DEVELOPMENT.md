# Developing PhoneCam

For setting it up as a user, see the [README](../README.md).

```
Phone browser (/camera) --HTTPS + WSS--> Node server <--HTTP + WS (loopback)-- OBS (/view)
         |                                                                     ^
         +---------------------- WebRTC video, direct -------------------------+
```

The server only serves two pages and passes connection messages between them. Video never goes through it.

## Run it from source

You need Node 24.2 or newer. Run these in PowerShell in the project folder:

```powershell
npm install
winget install FiloSottile.mkcert
```

Open a **new** terminal so it finds mkcert, then create the certificate authority and the certificate:

```powershell
mkcert -install
npm run certs
```

Trust `rootCA.pem` on the phone as the README describes. `npm run certs` prints where it is. Then run `npm start`, or `npm run desktop` for the desktop app. Run only one of them at a time: they use the same ports, certificate and pairing token.

With `npm start`, set `$env:OBS_PASSWORD` first if OBS should resize its source.

The installed app keeps its own data in `%APPDATA%\PhoneCam`. The installer isn't code-signed.

## Commands

| Command | What it does |
| --- | --- |
| `npm start` | Build and run |
| `npm run desktop` | Build and run the desktop app |
| `npm run package` | Build the Windows installer |
| `npm run dev` | Watch mode. Also serves the camera page at `http://localhost:8080/camera` |
| `npm run certs` | Create the certificate for localhost, 127.0.0.1 and the LAN address |
| `npm run typecheck` | Check types |
| `npm test` | Unit tests |
| `npm run test:e2e` | Browser tests with a fake camera. Run `npx playwright install chromium` once first |

Environment variables: `HOST_IP`, `HTTPS_PORT` (8443), `HTTP_PORT` (8080), `CERT_DIR` (`certs`), `LOCAL_DIR` (`.local`), `OBS_PASSWORD` and `OBS_URL` (`ws://127.0.0.1:4455`).

To make old camera links stop working, delete `.local/token` and restart.

If the wrong address is in the QR code, set the right one for both the certificate and the server:

```powershell
$env:HOST_IP = "192.168.1.20"; npm run certs; npm start
```

## Design decisions

- **Two listeners.** The LAN listener on port 8443 serves only the camera page and accepts only cameras. The viewer is on loopback, so other devices can't watch and OBS needs no certificate.
- **The token stays in the URL fragment**, which browsers never send to the server. It travels in the first WebSocket message instead.
- **Static files come from a fixed list.** A request path is never turned into a file path, so there is nothing to traverse.
- **Video outlives the server.** If only the server restarts, running connections are kept and the picture doesn't blink. Viewers keep their ID for as long as the page is open, so both sides can match up again.
- **A failed connection is rebuilt, not repaired.** Each attempt has its own ID and late messages from older attempts are dropped. This is simpler than ICE restarts and costs little on a LAN.
- **Taking over needs a tap.** A replaced phone that reconnects by itself can't push out the new one.
- **A refused viewer keeps trying every 5 seconds**, so OBS recovers when a debug tab that took its place is closed.
- **No frozen or black frames.** The viewer hides the video after 1.5 seconds without a new frame. The camera stops sending while iOS has it interrupted, because interrupted cameras can send black.
- **The preview's size decides the orientation**, not the track settings or the screen, because it is what the phone really sends.
- **Orientation, side and mirroring travel as one status message.** The server keeps the latest, so a refreshed OBS source gets it too.
- **OBS is resized through its own WebSocket server** with a small client built on `ws`. It changes only width and height, and only on browser sources that show the viewer.
- **The phone page has no web manifest or service worker.** The Home Screen keeps the exact link it was added from only when no manifest replaces it, and that link holds the pairing code. Serving the code in a manifest would give it to anyone on the network. Offline use makes no sense here.
- **The viewer reloads itself after an update.** OBS keeps its page open for as long as it runs, so the server tells it which version it should be.
- **A pairing code is remembered on the phone** once the server has accepted it, and forgotten when the server refuses it.
- **The look is a studio instrument with an Apple-like finish.** The desktop app has a video monitor and grouped lists, and follows Windows light or dark mode. Its monitor and the phone page stay dark, like real monitors and the iPhone Camera app. Blue is for controls, and red only means live.
- **Electron rather than Tauri**, because the server is already Node and runs inside Electron unchanged.
- **The desktop app encrypts the OBS password** with Windows' own protection for your user account.
- **Node runs the TypeScript directly**, so only the browser code is bundled.
- **`selfsigned` is a test-only dependency.** It creates a throwaway certificate, so the tests don't need mkcert.
