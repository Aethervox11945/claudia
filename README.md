# Claude Phone

See and continue all your PC's Claude Code chats from your phone. The work always runs on your PC, and the phone needs no Claude login.

- **Every chat, no setup:** all Claude Code chats on the PC are listed, whichever account started them. Watch them live, or start a new one in any project folder you've used before.
- **Sorted by project:** each project is a folder with its chats inside. Tap **+** beside one to start a chat there. Worktrees Claude Code makes for a task are listed under their project.
- **Pin and rename:** press and hold a chat, or tap **⋯** at its top. A new name shows on the PC too; pins are kept on this phone.
- **You stay in charge:** Claude asks before it runs a command or edits a file. The exact command or change is on the screen, with **Allow once**, **Allow for this run** and **Don't allow**, and a line to tell Claude what to do instead. What your Claude Code settings already allow runs without asking.
- **Fewer questions:** tap the shield in the message box. **Ask** asks before every edit and command, **Edits** lets Claude create, change and delete files in the project, and **Auto** lets it work while Claude Code checks each action for risks. The choice is for everything you send from your phone, until you change it.
- **One writer at a time:** a chat that is open on the PC can be read. To write in it, tap **Continue here**, which closes it on the PC first.
- **Send now:** a message you send while Claude works waits its turn. **Send now** under it stops what Claude is doing and sends it right away.
- **Photos and files:** tap **+** beside the message box. Up to 10 per message, 25 MB each.
- **Copy:** tap **Copy** on code, commands and Claude's messages. Tap a short snippet inside a sentence to copy just that. After copying a message, **Select a part** lets you pick just some of it.
- **Press and hold a message** to copy it, select text or share it, or to edit and send one of yours again.
- **Feels like an app:** popups can be dragged down to close, pictures zoom with two fingers, and the phone ticks when you tap, when Claude needs you and when it finishes. Turn the ticks off under **Settings**.
- **Questions:** when Claude offers choices, tap one or write your own answer.
- **Model and effort:** tap the model name in the message box. Your choice holds for that chat.
- **Accounts:** switch between the CLI logins saved by the account switcher. This changes the account for every Claude Code on the PC, but not for the Claude app.
- **Notifications:** when Claude needs your answer or finishes.

## You need

- Windows with [Node.js](https://nodejs.org) 20 or newer
- Claude Code signed in on the PC (in Claude Account Switcher: **Add account**, for the CLI)
- [Tailscale](https://tailscale.com/download) on the PC and the phone, signed in to the same account

## Start

1. Double-click `start.cmd`. The first time, it installs about 430 MB inside this folder, mostly Claude Code itself.
2. If it shows a Tailscale link, open it and agree. This is needed once.
3. Scan the QR code with your phone.
4. Add the page to your Home Screen and open it from there. On iPhone, notifications only work this way, and the app may ask for a code again: press **P** on the PC and type the new one.
5. Tap the person button, then **Turn on notifications**.

Keep the window open while you use your phone, and the PC awake. **P** shows a new pairing code, **Q** quits.

To restart, for example after an update, run `restart.cmd`. It also works from a chat on your phone: ask Claude to run it. It first checks that the new version starts, waits until all running answers are finished, and then opens a new window on the PC. Your phone stays paired.

## Security

Anyone with a paired phone can run commands on your PC, so keep it locked. If you lose it, remove it under **Paired devices** from another paired device. With no other device, quit Claude Phone, delete `devices.json` (see below) and pair again.

- The helper listens on this PC only. Tailscale brings your phone to it over HTTPS, and requests from the public internet are refused.
- A pairing code works once, for 10 minutes, and stops after 5 wrong tries. Only a hash of each device's key is stored.
- Login tokens are never sent to the phone or written to a log.
- Notifications are encrypted for your phone. They show the chat's title and folder, never the command.

Claude Phone keeps its own files in `claude-phone` inside your Claude folder, usually `C:\Users\<you>\.claude\claude-phone`: `devices.json` holds the paired devices, `push.json` the key for notifications, `uploads` the files you sent.

## Good to know

- A message sent from the phone doesn't appear in a Claude app window that already shows that chat. Open the chat again to see it.
- Photos are shrunk on the phone and go to Claude inside the message. Other files are saved in `uploads` (see above), and Claude may read them there without asking. Those you sent stay until you delete them.
- New chats use your default model unless you choose one.

## If something is wrong

| You see | Do this |
|---|---|
| Tailscale isn't installed, running or connected | Open Tailscale on the PC and sign in. Claude Phone connects by itself. |
| Port 4517 is taken | Claude Phone is already running in another window. Or start it with `start.cmd --port 4600`. |
| Claude Code isn't signed in | Add a CLI account in Claude Account Switcher. |
| The phone can't reach the PC | Check that the PC is awake, and that Tailscale is on, on both. |

## For developers

```
npm test        # type check, then all tests: real Claude Code, a mock API, temporary folders
npm run demo    # made-up chats on http://localhost:4518
```

`start.cmd --local` leaves Tailscale alone. `start.cmd --url https://...` is for an HTTPS proxy of your own.
