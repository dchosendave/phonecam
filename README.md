# PhoneCam

Use your phone as a webcam in OBS on a Windows PC. It's free, needs no app from an app store, and the video never leaves your own network.

![PhoneCam on the PC while the phone is live in OBS](docs/desktop.png)

- 720p, 1080p or 1080p at 60 fps, from any lens on the back or the front
- Turn the phone and the picture in OBS follows
- Reconnects by itself after the phone locks, the Wi-Fi drops or the PC app restarts

Tested on an iPhone 13 with OBS 32 on Windows 11. **Android is experimental:** it has only been tested with a simulated camera, not on a real phone yet.

## Set it up

You do this once and it takes a few steps, because phones share their camera only over a connection they trust. You need a Windows 11 PC with [OBS Studio](https://obsproject.com), and the phone on the same Wi-Fi or router as the PC.

### 1. Install PhoneCam on the PC

Download `PhoneCam-Setup` from the [latest release](https://github.com/dchosendave/phonecam/releases/latest) and run it. The installer isn't signed, so Windows may show a blue SmartScreen warning. If you downloaded it from that page, choose **More info > Run anyway**.

If Windows Firewall asks about PhoneCam, allow **Private networks** only.

### 2. Create your certificate

PhoneCam shows these two steps when you open it:

1. Open **Terminal** from the Start menu, paste this and press Enter:

   ```powershell
   winget install FiloSottile.mkcert
   ```

2. Go back to PhoneCam and click **Create certificate**. Choose **Yes** when Windows asks.

### 3. Trust it on the phone

In PhoneCam, open **First time with this phone?** and click **Show rootCA.pem**. Send that file to the phone, for example by emailing it to yourself.

**iPhone**

1. Open the file. Then go to **Settings > General > VPN & Device Management**, tap the mkcert profile and tap **Install**.
2. Go to **Settings > General > About > Certificate Trust Settings** and turn on mkcert.

**Android** (the names differ between brands)

1. Save the file to the phone.
2. Open **Settings** and search for **CA certificate**. On a Pixel it's under **Security & privacy > More security & privacy > Encryption & credentials > Install a certificate**.
3. Choose **CA certificate > Install anyway** and pick the file. If you can't pick it, rename it to `rootCA.crt` and try again.

Android may ask you to set a screen lock, and may warn that your network can be monitored. The warning appears for every certificate installed this way. You can remove it later under **User credentials** or **Trusted credentials > User**.

> **Never send anyone `rootCA-key.pem`**, the file next to it. Whoever has it can impersonate websites to your devices. For the same reason, don't install a `rootCA.pem` that someone else gives you. Everyone creates their own.

### 4. Add it to OBS

1. In PhoneCam, copy the **OBS browser source** address.
2. In OBS, add a **Browser** source and paste the address as its URL. Set the width to 1920 and the height to 1080.
3. Leave **Shutdown source when not visible** off.

### 5. Go live

Scan the QR code with the phone's camera, open the link in Safari on iPhone or Chrome on Android, tap **Start** and allow the camera. Keep the QR code private: it lets a phone connect as your camera.

## Every day

Open PhoneCam and OBS on the PC, then open the link on the phone and tap **Start**. Closing PhoneCam's window keeps it running in the tray, next to the clock.

**Skip the QR code on Android:** open Chrome's menu and choose **Add to Home screen**.

**Skip the QR code on iPhone:** with the link open in Safari, choose **Share > Add to Home Screen**, and leave **Open as Web App** on if it's offered. PhoneCam then opens from its own icon, full screen. If it says it isn't paired, open the QR link in Safari, copy its address and paste it into the app once.

**On the phone:** pick the quality and lens, **Flip** to the other side, or **Mirror** the picture on the phone and in OBS. If the camera can't restart by itself, tap **Resume**.

**Use it in Discord, Zoom or Teams:** click **Start Virtual Camera** in OBS, then choose **OBS Virtual Camera** in the other app.

### Let OBS resize when you turn the phone

Without this, a turned phone shows in the middle of the source. To have the source change shape too:

1. In OBS, open **Tools > WebSocket Server Settings**, turn on the server and copy the password from **Show Connect Info**.
2. In PhoneCam, open **Settings**, turn on **Resize the OBS source when the phone turns** and save the password.
3. In OBS, right-click the source and choose **Transform > Fit to screen** once.

### Options for the OBS address

Add these to the end of the address. Join several with `&`.

| Option | Effect |
| --- | --- |
| `?fit=contain` | Always show the whole picture |
| `?fit=cover` | Always fill the source, even if that crops a turned phone |
| `?debug=1` | Show resolution, fps, bitrate, packet loss and delay |

## Troubleshooting

**Safari says the connection is not private.** The certificate isn't trusted. Repeat [step 3](#3-trust-it-on-the-phone). Installing the profile alone is not enough: the switch in Certificate Trust Settings must be on too.

**The page doesn't load at all.**
- Check that the phone is on the same Wi-Fi as the PC, not on mobile data or a guest network. Turn off any VPN on either device.
- Check that the PC's network is set to **Private** in Windows.
- Check the firewall. If PhoneCam was blocked earlier, Windows won't ask again: remove its blocked entries under **Windows Defender Firewall > Allow an app**, then run this in a terminal opened as administrator:

  ```powershell
  New-NetFirewallRule -DisplayName "PhoneCam" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8443 -Profile Private
  ```

- The router may keep Wi-Fi devices apart. Turn off the setting called client isolation, AP isolation or similar.

**It stopped working after the PC's address changed.** Open PhoneCam, click **Create certificate** and scan the new QR code. The phone doesn't need the profile again, but a Home Screen icon has to be deleted and added again. Reserving an address for the PC in the router prevents this.

**The wrong address is in the QR code.** If the PC has several network connections, pick the right one under **Settings > This PC's address**.

**The phone stays on "Waiting for OBS".** Check the URL of the OBS source, and that the source is active. If the page loads but video never connects, router isolation or a VPN is the usual cause.

**A new feature works on the phone but not in OBS.** OBS may still show the page from before an update. Select the source and click **Refresh**. From 1.1.1 on, this happens by itself.

**Chrome on Android says the connection is not private.** The certificate has to be installed as a **CA certificate**, not as a VPN, app or Wi-Fi certificate.

**The picture stays sideways when the phone turns.** Turn off the phone's rotation lock.

**OBS doesn't resize the source.** The desktop app says why under **Settings**. The source must use the viewer URL exactly as shown on the main screen, and OBS must be open with its WebSocket server on.

**The video stutters or lags.** Open the viewer with `?debug=1`. Packet loss or a high round trip points to Wi-Fi: use 5 GHz, move closer to the router, or connect the PC by cable. If those look fine, try 720p 30.

**The phone gets hot.** Use 720p 30 or 1080p 30, take the case off, keep it out of the sun, lower the brightness, and charge slowly or not at all. A hot iPhone lowers its frame rate by itself.

**The screen still locks.** Low Power Mode can block the wake lock. Turn it off, or set Auto-Lock to Never while streaming.

## Privacy

There is no account, cloud service or tracking. Video goes straight from the phone to OBS over your network, and only a phone with your pairing code can connect.

## For developers

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). PhoneCam is under the [MIT license](LICENSE).
