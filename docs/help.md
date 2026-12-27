# Help

[Back to the start page](../README.md)

## Starting

| You see | Do this |
|---|---|
| **Claudia needs Node.js 20 or newer** | Install the LTS version from [nodejs.org](https://nodejs.org), then double-click `start.cmd` again. |
| **The installation did not work** | Check your internet connection and that you extracted the ZIP file. Then start it again. |
| **Tailscale isn't installed, running or connected** | Open Tailscale on the PC and sign in. Claudia connects by itself. |
| **Claudia is already running in another window** | Press **Q** in that window, then start it again. If there is no such window, another program uses the same port: open a terminal in the folder and type `.\start.cmd --port 4600`. |
| The window closes at once | Extract the ZIP file first. Don't start Claudia from inside it. |

## Connecting the phone

| You see | Do this |
|---|---|
| The page doesn't open | Tailscale must be on, on the PC **and** the phone, with the same account. The PC must be awake. Tailscale for the phone: [iPhone](https://apps.apple.com/app/tailscale/id1470499037) or [Android](https://play.google.com/store/apps/details?id=com.tailscale.ipn). |
| The code doesn't work | A code works once, for 10 minutes. Press **P** in the window for a new one. |
| No way to install the app | The page is probably open inside another app, such as a QR scanner. Open it in Safari on iPhone, or in Chrome on Android. |
| The iPhone app asks for a code again | That's normal once after adding it. Press **P** and type the code. |

## Using it

| You see | Do this |
|---|---|
| **Claude Code isn't signed in on your PC** | Open a terminal on the PC, type `claude` and sign in. A login in the Claude app alone isn't enough. |
| **This chat is open on your PC** | Tap **Continue here** to move it to the phone. |
| A message from the phone is missing on the PC | The Claude app doesn't refresh a chat that is already open. Open the chat again. |
| No notifications | On iPhone they only work in the app on your Home Screen. Turn them on there, under the person button. |
| It still looks old after an update | Open Claudia, wait a moment, close it fully and open it again. |

## Questions

**Does my PC have to stay on?**
Yes, and awake. Claude works on your PC, and your phone is the remote control. You can change when Windows sleeps under **Settings > System > Power**.

**Does it cost anything?**
Claudia is free. Claude uses your own plan, just as on the PC.

**How do I update?**
Your phones stay paired in both cases.
- *Downloaded as a ZIP:* press **Q** in the window, download and extract the new ZIP file, and start `start.cmd` in the new folder. You can then delete the old folder.
- *With Git:* run `git pull`, then `restart.cmd`. It waits for running answers.

**How do I remove it?**
Press **Q**, then delete the folder. To forget the paired phones too, delete `C:\Users\<you>\.claude\claudia`. Your chats aren't touched.

**Mac or Linux?**
Not yet. Claudia is made for Windows.

**Something else?**
[Open an issue](https://github.com/Aethervox11945/claudia/issues) and say what you did and what you saw. Please leave out codes, addresses and private chats.
