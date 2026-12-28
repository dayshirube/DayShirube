# Mobile

Use today’s schedule, tasks, notes, documents and chat while you’re out. Your data stays on your PC, so this works only while DayShirube is running there.

```scene
{"title": "What you can do on your phone", "steps": [
  {"label": "Check on the go", "text": "See what’s happening now and what to do next",
   "shot": "images/mobile.png", "phone": true, "at": [8.2, 22, 82.8, 21]},
  {"label": "Wrap up the day", "text": "In One-minute review, press Done for what you finished",
   "shot": "images/quick-review.png", "phone": true, "at": [47, 17, 46.5, 40]},
  {"label": "Ask AI on your PC", "text": "Close the screen after asking. The work goes on at your PC",
   "chat": [["me", "Make a preparation list from the meeting note"], ["ai", "Started on your PC. You can close this screen."], ["card", ["○  Book a room for now", "○  Check how many are coming"]]]},
  {"label": "Use the result", "text": "Turn the reply into tasks, or keep it in your notes",
   "chat": [["ai", "The preparation list is ready."], ["card", ["Ask for more", "Make tasks", "Save to notes", "Share"]]]}
]}
```

## Connect your phone

Scan the QR code on your PC with your phone.

Opening your PC through Cloud requires a plan that includes Cloud or an invitation. **Compare plans** shows your options. If you have an invitation and see **Use Cloud with an invitation**, expand it.

1. On your PC, open Mobile in [Settings](#/settings?tab=remote) and turn on **Enable remote access**. To use Cloud, also turn on **Connect through DayShirube Cloud**. If the PC key has expired or is invalid, select **Open account** to reconnect the PC.
2. Press **Add device** and scan the QR code with your phone’s camera. If there’s no QR code, type the 8-digit code.
3. On your phone, press **Register**.

- **With the app**: connect to DayShirube on your PC and ask to register. If the number on your PC matches the one on your phone, press **Allow**.
- **On your home screen**: add it from Safari’s share menu on iPhone, or the browser menu on Android. You may be asked to register again.
- **If you lose your phone**: remove that device on the same screen on your PC.

> Cloud needs a plan that includes it, or an invitation. The code works for 10 minutes. Don’t give it to anyone else.

## The tabs at the bottom

The screens you use most are at the bottom. Choose up to five in More → **Edit bottom tabs**. Drag the dots on the left or use the arrows on the right to reorder tabs, then tap **Save**.

| Tab | What you can do |
|---|---|
| Today | Waiting on you (approvals and AI replies you haven’t read), the current and next blocks, today’s tasks and the schedule. Record finished tasks with **One-minute review** |
| Tasks | Press the circle to finish a task, or the row for details. Add one with **+** at the top right |
| Notes | Write and save. It goes into Notes on your PC |
| Documents | Read documents in your registered folders (edit them on your PC) |
| Chat | Talk to AI, or continue a chat you started on your PC |

- On a workday afternoon with no plan, choose **Plan the rest of today** in Today. Review the draft in Chat before sending it to AI.
- In task details, press **Undo** right after changing the status or next action. If a new task cannot be added, you can read the error and retry without losing your entries.
- Ask AI about the screen you’re viewing with the glowing orb at the bottom right. On devices that support drag and drop, drop text or files onto the orb to prepare a draft. Review it before sending.
- Press and hold the orb for voice input, questions about this screen, or recent conversations. If your browser doesn’t support voice input, use keyboard dictation.
- Choose **Select part of the screen** and tap a button or heading to draft a question without activating the item. Inside a pack, the draft includes the screen name and position. Review it before sending.
- The orb picks up your skin or accent color and moves up to make room for buttons.
- The orb shows new reply alerts and the start time of meetings announced on your computer.
- Cards in the AI’s replies work on the phone too: ask another AI, choose tasks to add or due dates to change, read the original record behind a decision, try out a block running over, and view maps. Saving the schedule and lighting up places on the screen are done on the PC.
- In a chat, press the speaker under the latest reply to get a two or three sentence summary so far, shown and read aloud. If your phone has no suitable voice, only the text appears. Each summary uses a little of your AI allowance.
- Press the pencil on an attached photo to hide parts of it or draw on it.

![The Today tab on a phone](images/mobile.png)

![Menu shown when you press and hold the orb](images/mobile-orb-actions.png)

![Reviewing today’s tasks on a phone](images/quick-review.png)

![Choosing a project and adding a task on a phone](images/mobile-task-add.png)

## Ask AI on your PC from your phone

The work goes on at your PC even after you close the screen. Connect both your PC and phone to Cloud with the same account.

1. In DayShirube AI on your phone, open … → **Ask AI on your PC** → **New request** and choose an AI.
2. Write what you want. **Add to the request…** puts in tasks and notes.
3. Press **Send to PC**. AI can edit files in the workspace on your PC.

- **Check on it**: the last 30 requests are in **AI requests** on the Today tab.
- **Approve**: when a request needs approval, read the summary and press **Allow** or **Deny**. It’s valid once. If unsure, read the full text on your PC.
- **Get notified**: before writing a request, open **Notify about approvals and completion** and register. Notifications never include your request or the reply.

> After restarting your PC, check the chat history there before asking again.

### Use the reply

In **AI requests**, press the title of a finished request.

| Button | What it does |
|---|---|
| **Follow up** | Continue in the same chat |
| **Make tasks** | Sends the reply to DayShirube AI, and you choose from suggested tasks |
| **Save as note** | Keeps it in the notes on your phone |
| **Share** | Sends it to another app |

With a long reply, the last 20,000 characters are used.

### Save files AI made

Press a file name under the reply and choose **Download**. Open it while your phone is connected to your PC.

Each request can have up to 8 files of up to 8 MB each. If a file is missing, use **Follow up** to ask for a smaller version for your phone.

## Copy items from your phone to your PC

Tasks and notes made only on your phone can be copied to your PC.

1. In DayShirube AI on your phone, open … → **Copy to PC**.
2. Choose tasks and notes. For tasks, also choose the project.
3. Press **Copy to PC**.

The originals stay on your phone. Later changes to one copy don’t reach the other.

## Get notifications

Open More → Settings → Notifications and press **Send notifications to this phone**. Notifications arrive even with the screen closed.

| What | When |
|---|---|
| The AI needs approval | For chats started on the PC or the phone. While you’re using the PC, only if you don’t answer for 20 seconds |
| The AI failed | Always |
| The AI finished | When you’re not using the PC. Always for chats you sent from the phone |
| The end of a focus timer and similar | At the set time |

Tap one to open that chat. If it needs approval, choose **Allow** or **Deny** there. Notifications never show the chat’s title or text. If you miss one, it stays under **Waiting on you** on Today.

- **iPhone**: works in the app, or when you open DayShirube from your home screen.
- **App**: connect your PC to DayShirube Cloud and press **Agree and turn on notifications**. **See details** shows what is given to Apple.
- Nothing arrives while your PC is asleep.
- The delivery servers and Cloud never receive the text in a readable form.

## Settings and account

When connected to your PC, open More → Settings. In the phone-only version, open … at the top right → **Settings**.

- **Can’t connect**: press the refresh icon under Connection.
- **See your plan**: it opens in a browser. You can’t view or buy plans in the iPhone app.
- **Export or delete data** (phone-only version): choose from **Data on this phone**.
- **See what is sent to AI** (phone-only version): **How AI handles data** shows where it goes and how long it’s kept.
- **Sign out or close your account**: check the signed-in email under **Manage account**. Before closing your account, check what is deleted and what stays.

![Settings on a phone](images/mobile-settings.png)

## Manage account

On your PC, open [Settings → Account](#/settings?tab=account) to see **Linked PCs**. Unlinking this PC keeps your subscription active. Confirm the target in your browser before unlinking another PC or closing your account. Closing your account ends your subscription immediately.

Open [Settings → Plan and usage](#/settings?tab=usage) to compare prices and check your subscription and remaining allowance. Complete payment or cancellation in your browser. If changes are still pending when you return, wait a moment and select **Check again**. Select **Stop checking** if you abandoned the process.

On your phone, open **Manage account** in Settings. Signing out keeps your PC linked.

What you publish as a pack author is set separately, under **Developer profile** in [Settings → Developer](#/settings?tab=developer) on your PC.

## Add notes from other apps

Send something to Notes without opening the app.

- **Share menu** (iPhone app): choose DayShirube when sharing from Safari and other apps. It’s added the next time you open the app.
- **Google Calendar**: when connected, make an event that starts with 「メモ」 (the Japanese word for “note”), such as 「メモ buy milk」.
