# Claudia

See and continue all your PC's Claude Code chats from your phone. The work always runs on your PC, and the phone needs no Claude login.

- **Every chat, no setup:** all Claude Code chats on the PC are listed, whichever account started them. Watch them live, or start a new one in any project folder you've used before.
- **Sorted by project:** each project is a folder with its chats inside. Tap **+** beside one to start a chat there. Worktrees Claude Code makes for a task are listed under their project, and chats of the Claude app without a project under **No project**. What you archived in the Claude app is hidden, but the search finds it.
- **Pin, reorder and rename:** press and hold a chat or a project. **Change the order** lets you drag them; new ones still appear on top, and so do chats that need your answer. A new name shows on the PC too; pins and order are kept on this phone.
- **Sessions Claude starts:** when Claude starts another session from a chat, it is listed under that chat, also when the Claude app started it. The last used is first. In a chat, the line under its title says where it belongs; tap it to see them all and switch. From the phone, Claude can start up to 5 at a time, and asks first unless you chose **Auto**.
- **You stay in charge:** Claude asks before it runs a command or edits a file. The exact command or change is on the screen, with **Allow once**, **Allow for this run** and **Don't allow**, and a line to tell Claude what to do instead. What your Claude Code settings already allow runs without asking.
- **Fewer questions:** tap the shield in the message box. **Ask** asks before every edit and command, **Edits** lets Claude create, change and delete files in the project, and **Auto** lets it work while Claude Code checks each action for risks. The choice is for everything you send from your phone, until you change it.
- **One writer at a time:** a chat that is open on the PC can be read. To write in it, tap **Continue here**, which closes it on the PC first.
- **Send now:** a message you send while Claude works waits its turn. **Send now** under it stops what Claude is doing and sends it right away. **Don't send** puts it back into the message box.
- **Photos and files:** tap **+** beside the message box and choose **Camera**, **Photos** or **Files**. Up to 10 per message, 25 MB each.
- **See what Claude made:** pictures and files that Claude names in an answer are right below it. Tap to look at them, or save them on your phone. Code files open from links and from **Open file** under an edit.
- **See how far Claude is:** its steps are ticked off in the chat as it goes, and a line below tells what it is doing right now, also for work on the PC. Tap the steps to fold them.
- **Beside a chat:** the three dots at the top of a chat open:
  - **Changes:** what git says is new, edited or deleted, not committed yet or on the whole branch.
  - **Files:** the project folder, to look at or save files.
  - **Terminal:** PowerShell on your PC in the project folder. Commands run right away, output arrives as it is written, and you can type when a program asks for something. Up to four at once; they go on when you leave them, until you tap **Close terminal** or Claudia ends. The folder is kept between commands, variables are not. Programs that draw the whole screen, such as `vim` or `claude`, don't work in it.
  - **Side chat:** a copy of the chat to ask something on the side. The chat itself stays as it is.
  - **Background tasks:** commands and agents Claude left running, sessions started from the chat, and what runs in the terminal.
- **Tap to answer:** when Claude ends with choices like A, B, C or 1, 2, 3, they appear as buttons. A tap sends that answer. You can still type your own.
- **Copy:** tap **Copy** on code, commands and Claude's messages. Tap a short snippet inside a sentence to copy just that. After copying a message, **Select a part** lets you pick just some of it.
- **Press and hold a message** to copy it, select text or share it, or to edit and send one of yours again.
- **Feels like an app:** popups can be dragged down to close, pictures zoom with two fingers, and light ticks answer your taps, with a rhythm of their own when Claude needs you or finishes. Turn them off under **Settings**.
- **Questions:** when Claude offers choices, tap one or write your own answer.
- **Model and effort:** tap the model name in the message box. Your choice holds for that chat.
- **Accounts:** switch between the CLI logins saved by the account switcher. This changes the account for every Claude Code on the PC, but not for the Claude app.
- **Plan and usage:** **Settings** shows your plan, how much of each limit is used and when it resets, and the tokens Claude Code used on this PC in the last 30 days.
- **Appearance:** light, dark, Aethervox Plum, OLED (true black, for OLED screens), or **Auto** to follow the phone. You can also pick the font of Claude's answers and the text size. It counts for this phone only.
- **Notifications:** when Claude needs your answer or finishes, with the chat's name and the start of its answer.

## You need

- Windows with [Node.js](https://nodejs.org) 20 or newer
- Claude Code signed in on the PC (in Claude Account Switcher: **Add account**, for the CLI)
- [Tailscale](https://tailscale.com/download) on the PC and the phone, signed in to the same account

## Start

1. Double-click `start.cmd`. The first time, it installs about 430 MB inside this folder, mostly Claude Code itself.
2. If it shows a Tailscale link, open it and agree. This is needed once.
3. Scan the QR code with your phone.
4. Tap **Install** at the top of the list and open the app from your Home Screen. If your QR scanner shows the page inside itself, open it in Chrome or Safari first. On iPhone, notifications only work in the installed app, and it may ask for a code again: press **P** on the PC and type the new one.
5. Tap the person button, then **Turn on notifications**.

Keep the window open while you use your phone, and the PC awake. It says which phones are paired and which has the app open. Once your phone is paired there is nothing to scan any more: **P** shows a code for another phone, **H** hides it, **Q** quits.

You can pair as many devices as you like. From one that is paired already, use **Pair another device** under **Settings**.

Only one runs at a time: starting `start.cmd` again closes the older one and its window. If Claude is just answering your phone, the new one waits for that, or press Enter in it to stop the answer and go on.

To restart, for example after an update, run `restart.cmd`. It also works from a chat on your phone: ask Claude to run it. It first checks that the new version starts, waits until all running answers are finished, and then opens a new window on the PC. Your phone stays paired.

## Security

Anyone with a paired phone can run commands on your PC, so keep it locked. If you lose it, remove it under **Paired devices** from another paired device, along with any device there you don't know: a paired phone can pair others. The window on the PC says when one does. With no other device, quit Claudia, delete `devices.json` (see below) and pair again.

- The helper listens on this PC only. Tailscale brings your phone to it over HTTPS, and requests from the public internet are refused.
- A pairing code works once, for 10 minutes, and stops after 5 wrong tries. Only a hash of each device's key is stored.
- Login tokens are never sent to the phone or written to a log.
- Notifications are encrypted for your phone. They show the chat's name and the start of Claude's answer or question, also on the lock screen, but never a command.

Claudia keeps its own files in `claudia` inside your Claude folder, usually `C:\Users\<you>\.claude\claudia`: `devices.json` holds the paired devices, `push.json` the key for notifications, `uploads` the files you sent, `started.json` which session was started from which chat. To nest sessions of the Claude app, it reads that app's own records: which one started which, their titles, and what is archived. It never changes them.

## Good to know

- A message sent from the phone doesn't appear in a Claude app window that already shows that chat. Open the chat again to see it.
- Photos are shrunk on the phone and go to Claude inside the message. Other files are saved in `uploads` (see above), and Claude may read them there without asking. Those you sent stay until you delete them.
- A phone can open files that Claude names in a chat, and those in the chat's project folder. Logins, keys, `.env` files, Claude's own folder and other computers on the network are refused, whatever a chat says.
- **The terminal has none of these limits.** A paired phone can run any command there as you, without being asked. Pair only your own phones, and remove one you lose under the person icon.
- The phone keeps the app itself, so that it opens at once, but never your chats. After an update it may open the older version one more time; the new one comes in when you leave the app.
- What the terminal shows is kept in memory until Claudia closes, and never saved or logged.
- New chats use your default model unless you choose one.

## If something is wrong

| You see | Do this |
|---|---|
| Tailscale isn't installed, running or connected | Open Tailscale on the PC and sign in. Claudia connects by itself. |
| On iPhone, the bar behind the clock has another color than the app | Remove Claudia from the Home Screen and add it again. iOS reads this only then, and may ask for a new code. |
| Port 4517 is taken | Another program uses it, or a Claudia that was started from a command prompt: close that one. Or start it with `start.cmd --port 4600`. |
| Claude Code isn't signed in | Add a CLI account in Claude Account Switcher. |
| The phone can't reach the PC | Check that the PC is awake, and that Tailscale is on, on both. |

## For developers

```
npm test        # type check, then all tests: real Claude Code, a mock API, temporary folders
npm run demo    # made-up chats on http://localhost:4518
```

`start.cmd --local` leaves Tailscale alone. `start.cmd --url https://...` is for an HTTPS proxy of your own.

Made by [Aethervox](https://github.com/Aethervox11945).
