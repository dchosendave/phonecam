# PhoneCam

Use your phone as a webcam in OBS on Windows. Free, no account, and the video stays on your own network.

**[Download for Windows](https://github.com/dchosendave/phonecam/releases/latest)**

![PhoneCam on the PC while the phone is live in OBS](docs/desktop.png)

- Up to 1080p at 60 fps, with any front or back lens
- OBS follows when you turn the phone
- Reconnects by itself

Works with iPhone (Safari) and Android (Chrome). Tested on an iPhone 13, one Android phone and Windows 11.

## Setup

You only do this once. You need [OBS Studio](https://obsproject.com), and the phone and PC on the same network.

### 1. Install PhoneCam

[Download](https://github.com/dchosendave/phonecam/releases/latest) and run `PhoneCam-Setup`.

- **Windows SmartScreen warning?** The installer isn't signed. Choose **More info > Run anyway**.
- **Firewall question?** Allow **Private networks** only.

### 2. Create a certificate

The phone needs this to share its camera securely.

1. Open **Terminal** on the PC and run:

   ```powershell
   winget install FiloSottile.mkcert
   ```

2. In PhoneCam, click **Create certificate**, then **Yes**.

### 3. Prepare the phone

**Android:** nothing to do. Chrome shows a "not private" warning the first time you open the link. On your own home network, tap **Advanced > Proceed**.

**iPhone:**

1. In PhoneCam, open **First time with this phone?** and click **Show rootCA.pem**.
2. Email that file to yourself and open it on the iPhone.
3. Go to **Settings > General > VPN & Device Management**, tap the mkcert profile and install it.
4. Go to **Settings > General > About > Certificate Trust Settings** and turn on mkcert.

<details>
<summary><b>Get rid of the warning on Android</b></summary>

Chrome warns because it can't confirm that it's talking to your PC. Installing the certificate fixes that. Do this if you use PhoneCam often, or on a network you share with others.

1. Send `rootCA.pem` to the phone and save it.
2. In **Settings**, search for **CA certificate**.
3. Choose **Install anyway** and pick the file. If you can't pick it, rename it to `rootCA.crt` first.

Android may ask for a screen lock and warn that your network can be monitored. It shows that for every certificate added this way.

</details>

> [!WARNING]
> Never share `rootCA-key.pem`, the file next to it. And only trust a certificate you made yourself, not one from someone else.

### 4. Add it to OBS

1. In PhoneCam, copy the **OBS browser source** address.
2. In OBS, add a **Browser** source with that URL, width **1920** and height **1080**.

### 5. Go live

Scan the QR code, open the link in Safari (iPhone) or Chrome (Android) and tap **Start**. Keep the QR code private.

## Tips

- **Open it like an app:** choose **Share > Add to Home Screen** in Safari, or **Add to Home screen** in Chrome's menu. No more QR code.
- **Use it in Discord, Zoom or Teams:** click **Start Virtual Camera** in OBS, then pick **OBS Virtual Camera** in the other app.
- **Closed the window?** PhoneCam keeps running in the tray, next to the clock.

<details>
<summary><b>Make OBS resize when you turn the phone</b></summary>

1. In OBS, open **Tools > WebSocket Server Settings**, turn on the server and copy the password from **Show Connect Info**.
2. In PhoneCam's **Settings**, turn on **Resize the OBS source when the phone turns** and save the password.
3. In OBS, right-click the source and choose **Transform > Fit to screen**.

</details>

<details>
<summary><b>Options for the OBS address</b></summary>

Add one to the end of the address, or join several with `&`, like `?fit=cover&debug=1`.

| Option | What it does |
| --- | --- |
| `?fit=contain` | Always shows the whole picture |
| `?fit=cover` | Always fills the source |
| `?debug=1` | Shows resolution, fps and delay |

</details>

## Something not working?

<details>
<summary><b>The browser says the connection is not private</b></summary>

See [step 3](#3-prepare-the-phone).

- **iPhone:** the switch in **Certificate Trust Settings** is easy to miss.
- **Android:** tap **Advanced > Proceed**, or install the certificate as a **CA certificate**, not a VPN, app or Wi-Fi one.

</details>

<details>
<summary><b>The page doesn't load on the phone</b></summary>

- Use the same Wi-Fi as the PC, not mobile data or a guest network, and turn off any VPN.
- In Windows, set your network to **Private**.
- In PhoneCam, check **Settings > This PC's address** if it's shown.
- In your router, turn off client isolation (also called AP isolation).
- If you blocked PhoneCam in the firewall before, remove its entries under **Windows Defender Firewall > Allow an app**. Then run this in Terminal as administrator:

  ```powershell
  New-NetFirewallRule -DisplayName "PhoneCam" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8443 -Profile Private
  ```

</details>

<details>
<summary><b>It worked before, but not anymore</b></summary>

The PC's address probably changed. Click **Create certificate** in PhoneCam and scan the new QR code. If you use the Home Screen icon, delete it and add it again. To stop this happening, reserve an address for the PC in your router.

</details>

<details>
<summary><b>The Home Screen app says it isn't paired</b></summary>

Open the QR link in Safari, copy its address and paste it into the app.

</details>

<details>
<summary><b>The phone stays on "Waiting for OBS"</b></summary>

Check that the OBS source is visible and uses the exact address from PhoneCam. If it is, look for a VPN or router isolation.

</details>

<details>
<summary><b>The video stutters or the phone gets hot</b></summary>

- **Stutter:** use 5 GHz Wi-Fi, connect the PC by cable, or pick 720p.
- **Heat:** avoid 1080p 60, take the case off and lower the brightness.

</details>

<details>
<summary><b>The picture stays sideways, or the screen locks</b></summary>

- **Sideways:** turn off the phone's rotation lock.
- **Locks:** turn off Low Power Mode or Battery Saver.

</details>

<details>
<summary><b>OBS doesn't resize the source</b></summary>

PhoneCam's **Settings** page says why. OBS must be open with its WebSocket server on.

</details>

## For developers

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Licensed under [MIT](LICENSE).
