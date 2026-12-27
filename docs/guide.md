# How to use Claudia

[Back to the start page](../README.md)

**On this page:** [Get the app on your phone](#get-the-app-on-your-phone) · [Find a chat](#find-a-chat) · [Talk to Claude](#talk-to-claude) · [Allow or refuse](#allow-or-refuse) · [Answer questions](#answer-questions) · [Photos and files](#photos-and-files) · [Look inside a project](#look-inside-a-project) · [Keep things tidy](#keep-things-tidy) · [Switch accounts](#switch-accounts) · [Settings](#settings)

## Get the app on your phone

Claudia isn't in the App Store or on Google Play. You add it from your phone's browser, once the phone is [connected to your PC](../README.md#3-connect-your-phone). That needs Tailscale on the phone: [iPhone](https://apps.apple.com/app/tailscale/id1470499037) or [Android](https://play.google.com/store/apps/details?id=com.tailscale.ipn).

| | iPhone, in **Safari** | Android, in **Chrome** |
|---|---|---|
| 1 | Tap **Share**. If you don't see it, tap the three dots first | Tap **Install** at the top of the list |
| 2 | Scroll down and tap **Add to Home Screen** | Confirm with **Install** |
| 3 | Tap **Add** | Open Claudia from your Home Screen |
| 4 | Open Claudia from your Home Screen. If it asks for a code, press **P** in the window on your PC | |

**Closed the Install card?** Tap the **person button** at the top right, then **Install the app**.

**Still no way to install it?** The page is probably open inside another app, such as a QR scanner. Open it in Safari or Chrome instead.

## Find a chat

Every project is a folder with its chats inside. Tap a chat to open it.

- **Needs your answer** means that Claude is waiting for you.
- **Working** means that Claude is busy right now. You can watch it live.
- **A dot** beside a chat means there is something new you haven't opened yet. A closed project shows how many, such as **2 new**.
- **Search** at the bottom also finds chats you archived in the Claude app.
- Chats that Claude started from another chat are listed below it.

**Start a new chat:** tap **+** beside a project, or the round **+** button at the bottom.

## Talk to Claude

> **You need to be signed in to Claude Code in the terminal on your PC.** Being signed in to the Claude app isn't enough. To sign in, open a terminal, type `claude` and follow the steps.

Type in the box at the bottom and tap the arrow.

**The chat is open on your PC?** You can read it, but only one place can write at a time. Tap **Continue here** to move it to your phone. This closes it on the PC first.

**Claude is still working?** Your message waits its turn. Below it you can choose:

- **Send now** stops what Claude is doing and sends it right away.
- **Don't send** puts it back into the box.

**Model:** tap its name in the box to choose another model, or how hard Claude thinks. It counts for this chat.

**Copy:** tap **Copy** below a message or on a block of code. Press and hold a message for more, such as sharing it, or editing and sending one of yours again.

## Allow or refuse

Claude asks before it runs a command or changes a file, and shows you exactly what it wants to do.

| Button | What it does |
|---|---|
| **Allow once** | Yes, this one time |
| **Allow for this run** | Yes, and the same kind again until Claude is finished |
| **Don't allow** | No |
| **Tell Claude what to do instead** | No, with an explanation |

**Too many questions?** Tap the shield in the message box:

| Setting | What Claude may do |
|---|---|
| **Ask** | Asks before every change and command. Best to begin with |
| **Edits** | Creates, changes and deletes files in the project. Still asks before commands |
| **Auto** | Works by itself. Claude Code blocks what looks unsafe, and asks you if it can't check |

The setting counts for everything you send from your phone. Whatever your Claude Code settings already allow runs without asking.

## Answer questions

When Claude offers a choice, tap the answer you want, or write your own. With several questions, you move on by yourself after each tap. You can go back, skip one, and check everything before you tap **Send all**.

## Photos and files

**Send:** tap **+** beside the message box and choose **Camera**, **Photos** or **Files**. Up to 10 per message, 25 MB each.

**Open:** pictures and files that Claude names in an answer are right below it. Tap one to look at it or save it.

## Look inside a project

Tap the **three dots** at the top of a chat:

| | |
|---|---|
| **Changes** | What is new, edited or deleted in the project |
| **Files** | The project's folder |
| **Terminal** | PowerShell on your PC. What you type here runs right away, without asking |
| **Side chat** | Ask something on the side. The chat itself stays as it is |
| **Background tasks** | What is still running |

Up to four terminals can be open. They keep running when you leave them, until you tap **Close terminal**. Programs that fill the whole screen, such as `vim`, don't work there.

## Keep things tidy

**Press and hold** a chat or a project to pin it, rename it or change the order. New names show on your PC too. Pins and order stay on this phone.

## Switch accounts

Do you have more than one Claude account, such as one for work and one of your own? Then you can change between them from your phone. With only one, you don't need this.

**Once, on your PC:** save your logins.

1. Download `ClaudeAccountSwitcher.exe` from [Claude Account Switcher](https://github.com/Aethervox11945/claude-account-switcher/releases) and open it. Windows may show a warning, because the file isn't signed. If you got it from this page, choose **More info**, then **Run anyway**.
2. Choose **Add account** for the **CLI**, which is Claude Code in the terminal, and sign in with the other account. The login you had is saved first.
3. Do the same for any further account.

**Then, on your phone:**

1. Tap the **person button** at the top right.
2. Under **Claude accounts**, tap **Switch** beside the account you want. **In use** shows the current one.

**Good to know**

- It changes the account for Claude Code everywhere on the PC. The Claude app keeps its own.
- An account in several organizations has a login for each. They are listed apart, with the organization's name.
- Your chats stay. If you go on with one, it uses the new account.
- You can't switch while a message from your phone is still running.

| You see | Do this |
|---|---|
| **No saved logins** | Save them on your PC first, as above. |
| **Expired. Sign in again on your PC.** | Add that account again in Claude Account Switcher. |
| **Saved for the Claude app only** | Add the account for the CLI too. |

## Settings

Tap the **person button** at the top right.

- **Claude accounts:** see [Switch accounts](#switch-accounts).
- **Plan and limits:** how much you've used and when it resets.
- **Appearance:** Light, Dark, Aethervox Plum, OLED or Auto, plus font and text size.
- **Notifications** and **vibration**.
- **Home screen:** install the app. You only see this until it's installed.
- **Paired devices:** add one, or remove one.
