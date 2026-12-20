# PhoneCam

Shows an iPhone's camera in OBS on a Windows PC. Everything stays on the local network.

```
iPhone Safari (/camera) --HTTPS + WSS--> Node server <--HTTP + WS (loopback)-- OBS (/view)
         |                                                                     ^
         +---------------------- WebRTC video, direct -------------------------+
```

The server only serves two pages and passes connection messages between them. Video never goes through it.

**Status**

- Confirmed on a real iPhone with OBS: live video, lens and front camera switching, quality choices, turning the phone, resizing the OBS source and every reconnection case.
- Verified with a fake camera only: mirroring in OBS and the Home Screen app.
- Not done yet: the 30 minute gaming session.

## First-time setup

You need Node 24.2 or newer, OBS Studio, and the iPhone on the same network as the PC. Run the commands in PowerShell in this folder.

1. Install the packages, then mkcert:

   ```powershell
   npm install
   winget install FiloSottile.mkcert
   ```

2. Open a **new** terminal so it finds mkcert. Create the local certificate authority and accept the Windows prompt:

   ```powershell
   mkcert -install
   ```

3. Create the certificate:

   ```powershell
   npm run certs
   ```

4. Send **only `rootCA.pem`** to the iPhone, for example by emailing it to yourself. `npm run certs` prints where it is, and `mkcert -CAROOT` prints its folder. Never send `rootCA-key.pem`: anyone who has it can impersonate any website to your devices.
5. On the iPhone, open the file, then go to **Settings > General > VPN & Device Management**, tap the mkcert profile and tap **Install**.
6. Go to **Settings > General > About > Certificate Trust Settings** and turn on the mkcert certificate.
7. Run `npm start`. If Windows Firewall asks about Node, allow **Private networks** only.
8. In OBS, add a **Browser** source with the URL `http://127.0.0.1:8080/view`, width 1920 and height 1080. Leave **Shutdown source when not visible** off.

## Desktop app

The desktop app runs the same server in a normal window, so you don't need a terminal. It shows the QR code until the phone connects, then whether you are live. The server, network address, OBS password and certificate are under **Settings**. It keeps running in the tray when you close its window.

- Run it from this folder with `npm run desktop`. It shares the certificate and pairing token with `npm start`.
- Or build an installer with `npm run package`. The result is `release/PhoneCam-Setup-1.2.0.exe`. It isn't code-signed, so Windows SmartScreen warns about it.

The installed app keeps its own data in `%APPDATA%\PhoneCam`. The first time, click **Create certificate** and scan its new QR code. The iPhone doesn't need a new profile. If Windows Firewall asks about PhoneCam, allow **Private networks** only.

Run either the app or `npm start`, not both. They use the same ports.

## Install it on the iPhone

1. Scan the QR code and open the link in Safari.
2. Open the Share menu and choose **Add to Home Screen**. If it offers **Open as Web App**, leave that on.
3. From then on, open PhoneCam from its icon and tap **Start**. It runs full screen, without Safari's bars, and needs no QR code.

iOS may ask for the camera each time you open it. If the app says it isn't paired, open the QR link in Safari, copy its address and paste it into the app once. If the PC's address changes, delete the icon and add it again. Reserving an address for the PC in the router prevents this.

The PC still has to be running PhoneCam, and a new iPhone still needs the certificate.

## Daily use

1. Run `npm start`.
2. Scan the QR code with the iPhone and open the link in Safari.
3. Tap **Start** and hold the phone either way.

The page shows the settings the camera really delivers, which can differ from the ones you picked. If the camera can't restart by itself after the phone was locked, the page shows one large **Resume** button.

**Use front camera** switches sides, and the lens list then shows that side. **Mirror** flips the picture on the phone and in OBS.

### Turning the phone

The viewer adjusts by itself. When the phone is held the same way round as the OBS source, the picture fills it. When it is turned, the whole picture is shown in the middle.

To have OBS change the source to 1080x1920 or 1920x1080 as well:

1. In OBS, open **Tools > WebSocket Server Settings**, turn on the server and copy the password with **Show Connect Info**.
2. In the desktop app, open **Settings**, turn on **Resize the OBS source when the phone turns** and save the password. With `npm start`, set `$env:OBS_PASSWORD` first.
3. In OBS, right-click the source and choose **Transform > Fit to screen** once. It then stays inside the canvas at either size.

Options for the OBS URL, joined with `&`:

| Option | Effect |
| --- | --- |
| `?fit=contain` | Always show the whole picture |
| `?fit=cover` | Always fill the source, even if that crops a turned phone |
| `?debug=1` | Show resolution, fps, bitrate, codec, packet loss and round-trip time |

You can open a second viewer in a browser on the PC while OBS is running. A third is refused.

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

## Troubleshooting

**Safari says the connection is not private.** The certificate isn't trusted. Repeat steps 5 and 6. Installing the profile alone is not enough.

**The page doesn't load at all.**
- Check that the phone is on the same Wi-Fi as the PC, not on mobile data or a guest network. Turn off any VPN on either device.
- Check that the PC's network is set to **Private** in Windows.
- Check the firewall. If Node was blocked earlier, Windows won't ask again: remove the blocked Node entries under **Windows Defender Firewall > Allow an app**, then run this as administrator:

  ```powershell
  New-NetFirewallRule -DisplayName "PhoneCam" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8443 -Profile Private
  ```

- The router may keep Wi-Fi devices apart. Turn off the setting called client isolation, AP isolation or similar.

**It stopped working after the PC's address changed.** Run `npm run certs`, restart, and scan the new QR code. The phone doesn't need the profile again. Reserving an address for the PC in the router prevents this.

**The wrong address is in the QR code.** The server lists every address it found. Set the right one for both the certificate and the server:

```powershell
$env:HOST_IP = "192.168.1.20"; npm run certs; npm start
```

**The phone stays on "Waiting for OBS".** Check the URL of the OBS source, and that the source is active. If the page loads but video never connects, router isolation or a VPN is the usual cause.

**A new feature works on the phone but not in OBS.** OBS may still show the page from before an update. Select the source and click **Refresh**. From 1.1.1 on, this happens by itself.

**The picture stays sideways when the phone turns.** Turn off the iPhone's rotation lock.

**OBS doesn't resize the source.** The desktop app says why under **Settings**. The source must use the viewer URL exactly as shown on the main screen, and OBS must be open with its WebSocket server on.

**The video stutters or lags.** Open the viewer with `?debug=1`. Packet loss or a high round trip points to Wi-Fi: use 5 GHz, move closer to the router, or connect the PC by cable. If those look fine, try 720p 30.

**The phone gets hot.** Use 720p 30 or 1080p 30, take the case off, keep it out of the sun, lower the brightness, and charge slowly or not at all. A hot iPhone lowers its frame rate by itself.

**The screen still locks.** Low Power Mode can block the wake lock. Turn it off, or set Auto-Lock to Never while streaming.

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
