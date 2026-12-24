# PhoneCam

Use your iPhone as a webcam in OBS on Windows. Free, no account, and the video stays on your own network.

**[Download for Windows](https://github.com/dchosendave/phonecam/releases/latest)**

![PhoneCam on the PC while the phone is live in OBS](docs/desktop.png)

- Up to 1080p at 60 fps, with any front or back lens
- OBS follows when you turn the phone
- Reconnects by itself

Tested on an iPhone 13 and Windows 11. Android isn't supported yet.

## Setup

You only do this once. You need [OBS Studio](https://obsproject.com), and the iPhone and PC on the same network.

### 1. Install PhoneCam

[Download](https://github.com/dchosendave/phonecam/releases/latest) and run `PhoneCam-Setup`.

- **Windows SmartScreen warning?** The installer isn't signed. Choose **More info > Run anyway**.
- **Firewall question?** Allow **Private networks** only.

### 2. Create a certificate

The iPhone needs this to share its camera securely.

1. Open **Terminal** on the PC and run:

   ```powershell
   winget install FiloSottile.mkcert
   ```

2. In PhoneCam, click **Create certificate**, then **Yes**.

### 3. Trust it on the iPhone

1. In PhoneCam, open **First time with this iPhone?** and click **Show rootCA.pem**.
2. Email that file to yourself and open it on the iPhone.
3. Go to **Settings > General > VPN & Device Management**, tap the mkcert profile and install it.
4. Go to **Settings > General > About > Certificate Trust Settings** and turn on mkcert.

> [!WARNING]
> Never share `rootCA-key.pem`, the file next to it. And only trust a certificate you made yourself, not one from someone else.

### 4. Add it to OBS

1. In PhoneCam, copy the **OBS browser source** address.
2. In OBS, add a **Browser** source with that URL, width **1920** and height **1080**.

### 5. Go live

Scan the QR code with the iPhone, open the link in Safari and tap **Start**. Keep the QR code private.

## Tips

- **Open it like an app:** in Safari, choose **Share > Add to Home Screen**. No more QR code.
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
<summary><b>Safari says the connection is not private</b></summary>

Repeat [step 3](#3-trust-it-on-the-iphone). The switch in **Certificate Trust Settings** is easy to miss.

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

- **Sideways:** turn off the iPhone's rotation lock.
- **Locks:** turn off Low Power Mode.

</details>

<details>
<summary><b>OBS doesn't resize the source</b></summary>

PhoneCam's **Settings** page says why. OBS must be open with its WebSocket server on.

</details>

## For developers

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Licensed under [MIT](LICENSE).
