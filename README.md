<div align="center">

<img src="docs/images/logo.svg" width="96" alt="">

# Claudia

**Your PC's Claude Code, on your phone.**

Read every chat, send messages, approve commands and start new work from anywhere.<br>
Everything runs on your own PC. Your phone needs no Claude login.

[Get started](#get-started) · [How to use it](docs/guide.md) · [Help](docs/help.md) · [Security](SECURITY.md)

<img src="docs/images/phones.png" width="820" alt="Three phones: the list of projects and chats, an answer from Claude, and Claude asking before it runs a command">

</div>

## What you can do

- **Pick up any chat.** All Claude Code chats on your PC are there, sorted by project. Watch them live or write in them.
- **Stay in charge.** Claude asks before it runs a command or changes a file. You see exactly what it wants to do.
- **Get told when it matters.** A notification arrives when Claude is finished or needs your answer.
- **Send photos and files,** and open the ones Claude makes.
- **Look around your project:** changes, files and a real terminal.
- **Switch Claude accounts,** if you have more than one. [Here's how](docs/guide.md#switch-accounts).

## What you need

| | Where to get it |
|---|---|
| A **Windows** PC that stays on while you use Claudia | |
| An **iPhone or Android phone** | |
| **Node.js**, version 20 or newer | [nodejs.org](https://nodejs.org): download the LTS version and click through the installer |
| **Claude Code**, signed in | [How to install it](https://code.claude.com/docs/en/setup). Then open a terminal, type `claude` and sign in |
| **Tailscale**, free for personal use | On the PC **and** on the phone: [Windows](https://tailscale.com/download/windows), [iPhone](https://apps.apple.com/app/tailscale/id1470499037), [Android](https://play.google.com/store/apps/details?id=com.tailscale.ipn) |

> **You need to be signed in to Claude Code in the terminal.** Being signed in to the Claude app isn't enough: you could read your chats on the phone, but not send messages.

Tailscale is a private connection between your own devices. It lets your phone reach your PC from anywhere, without opening your PC to the internet. Sign in with **the same account** on both.

## Get started

> **Claudia isn't in the App Store or on Google Play.** You start it on your PC, open it in your phone's browser and add it to the Home Screen from there. The steps below take you through it.

### 1. Download Claudia

**[Download the ZIP file](https://github.com/Aethervox11945/claudia/archive/refs/heads/main.zip)**, then right-click it and choose **Extract All**. Put the folder somewhere it can stay, such as Documents.

> Don't start Claudia from inside the ZIP file. Extract it first.

### 2. Start it

Open the folder and double-click **`start.cmd`**.

- Windows may show a warning, because the file was downloaded. If you got it from this page, choose **More info**, then **Run anyway**.
- The first start downloads about 430 MB, so give it a few minutes. After that, it starts quickly.
- If a Tailscale link appears, open it and agree. You only do this once.

When it's ready, you see this:

<img src="docs/images/window.png" width="560" alt="The Claudia window on the PC with a QR code, and the text Ready for your phone">

### 3. Connect your phone

1. Install Tailscale on the phone ([iPhone](https://apps.apple.com/app/tailscale/id1470499037) or [Android](https://play.google.com/store/apps/details?id=com.tailscale.ipn)), sign in with the same account as on the PC and turn it on.
2. Scan the QR code with the phone's camera and open the link.

Your chats appear. That's it, your phone is paired and stays paired.

### 4. Get the app on your phone

This puts Claudia on your Home Screen. It then opens like any other app, and can send you notifications.

**iPhone**

1. Open the page in **Safari**.
2. Tap **Share**. If you don't see it, tap the three dots first.
3. Scroll down and tap **Add to Home Screen**.
4. Tap **Add**.
5. Open Claudia from your Home Screen. If it asks for a code, press **P** in the window on your PC and type the code you see.

**Android**

1. Open the page in **Chrome**.
2. Tap **Install** at the top of the list.
3. Confirm with **Install**. If you see steps instead, follow them.
4. Open Claudia from your Home Screen.

**No Install at the top?** Tap the **person button** at the top right, then **Install the app**.

### 5. Turn on notifications

Open Claudia from your Home Screen, tap the **person button** at the top right, then **Turn on notifications**.

**All set.** Keep the window on your PC open, and the PC awake, while you use Claudia.

## Every day

- **Start:** double-click `start.cmd`. There is nothing to scan again.
- **Stop:** press **Q** in the window.
- **Add another phone:** press **P** in the window and scan the new code.

Next, see [how to use Claudia](docs/guide.md), with every feature explained. If something doesn't work, [Help](docs/help.md) has the answers.

## Is it safe?

A paired phone can run commands on your PC, so treat it like a key: **use a screen lock, and only pair your own phones.** Claudia can't be reached from the public internet, and your Claude login never leaves your PC. If you lose a phone, [remove it](SECURITY.md#if-you-lose-a-phone).

## Credits

- **Claudia** is made by [Aethervox](https://github.com/Aethervox11945).
- **[Claude Account Switcher](https://github.com/Aethervox11945/claude-account-switcher)** is the component behind switching accounts: Claudia uses the logins it saves, in the same format.
  - The original is by [Kajcsi](https://github.com/Kajcsi), who created the mod and the way logins are saved and switched.
  - The Windows app and the chat carry-over are by [Aethervox](https://github.com/Aethervox11945).
- **Also built with** the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), [Preact](https://preactjs.com), [Marked](https://marked.js.org), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) and [Zod](https://zod.dev).

Claudia is an independent project. It is not made or endorsed by Anthropic.

## License

Claudia is free and open source under the [MIT License](LICENSE). Claude Code and the Claude Agent SDK, which it installs, belong to Anthropic and have their own terms: see [NOTICE.md](NOTICE.md).

Want to change something? See [For developers](docs/development.md).
