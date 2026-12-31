# Screens

Move the pointer to the left edge for the sidebar, or to the top edge for search and settings. Rest it on the right edge to see what the AI is running and which conversations finished today; press one to open it. Tasks and plans changed on screen stay under "Recent changes" for 7 days, and Undo takes them back one at a time. Changes the AI made by operating the screen are marked "By AI". Similar screens share one place, and you switch between them at the top (for example Week / Month / Long term).

Choose a project from the folder icon in the top bar to keep the same filter as you move between screens. When you filter to one project, new tasks default to it unless a project is already specified. Select **×** to show everything again.

In full screen on Mac, hover over the short line at the top center to show the search bar. In split view, the column controls stay above the search bar.

If you can’t find a screen, turn it on with the slider icon at the bottom of the sidebar, or add it from [Packs](#/packs).

```scene
{"title": "Screens you’ll use most", "steps": [
  {"label": "Not sure what to do", "text": "What should I do now? picks the one thing to start", "go": "#/today",
   "shot": "images/today.png", "at": [81.8, 59.9, 14.2, 4.3]},
  {"label": "Past the due date", "text": "Triage suggests new dates, so you can choose them all at once", "go": "#/today",
   "shot": "images/today.png", "at": [85.1, 46.8, 6.4, 4.2]},
  {"label": "See everything", "text": "Drag a card on the Board to change its status", "go": "#/board",
   "shot": "images/board.png", "at": [27.2, 15.4, 21.6, 25]},
  {"label": "Write it down", "text": "After writing a note, Suggest tasks picks out the to-dos", "go": "#/memo",
   "shot": "images/memo.png", "at": [82.4, 10.1, 10.6, 4.5]}
]}
```

## Add a project

In [Settings → Project](#/settings?tab=projects), enter a name and register it. Use the pencil icon to change its name or color later. To use an existing folder for documents and chats, register it under **Work folders** for that project.

Registered folders appear in the conversation folder picker and the launcher. On desktop, open [Categories](#/projects) or a task’s details. Select a folder name to open it, or the speech bubble beside it to start a conversation there.

![Project settings](images/settings-projects.png)

## Home

Chat and this guide. Packs is under Extensions at the bottom.

| Screen | What you can do |
|---|---|
| [Chat](#/chat) | Talk to AI. Run several chats side by side |
| [Packs](#/packs) | Add and remove sets of features |
| How to use the app | This guide. Switch to Make a pack at the top |

## Plan

Today’s schedule and what’s coming up.

| Screen | What you can do |
|---|---|
| [Today](#/today) | The current block, the schedule and today’s tasks. Switch between work and personal time at the top |
| Calendar (pack) | Meetings, due dates and workload by week, month or long term |

**Today**

- On desktop, a long-term goal with no time this week may have a suggested slot. Select the time to review it and choose **Apply to schedule** to add it.
- Under Workload, open **Schedule-based forecast** to see if tasks fit by each deadline. Simulations require ten completed tasks with estimates and scheduled time per project. For missing estimates, check how much more work would exceed available time.

- Press an empty slot to add an event. Press an event to edit it.
- When a block begins, press **Start work**. A chat opens in the task’s work folder.
- On PC, automatic drafts wait until connected Google and ICS calendars have been checked. Free time is recalculated after the calendars refresh.
- When starting a task would leave too little time for another commitment, you can see what to finish first. Cancel to keep the current status.
- Look for **Suggested work for AI** in workload warnings or task details. Select **Review request** to edit the draft. The AI only starts when you send it.
- On a PC, turn on editing in the work schedule. On a day with a plan, choose **Replan afternoon** from **…** beside the current block. Mark only what changed as done, waiting, or minutes left. Review the shortfalls and carryovers before applying. **Undo** restores the schedule and task statuses together.
- Interruption minutes go in the log. Reserve a new time range or set an earlier cutoff for this proposal. Move existing meetings on the timeline first.
- Focus blocks show the start of your resume note. During gaps, a suggestion can take you up to five minutes before the next event. A stop time indicates partial work. In a new chat, choose 5, 15, or 30 minutes for more suggestions.
- **One-minute review** records what you finished: press **Done** for each task. If tomorrow has no plan, it can draft one too. On a PC with editing on, it is under **…** beside the current block, and moves out next to it near the end of the day.
- You can also add events by telling the chat the date, time and title. Events outside working hours go to personal time.
- Press the activity beside an event to open the AI chats from that time.

![Personal time. A morning walk, with working hours as one block](images/today-personal.png)

![Choosing one of the chats from a period of activity](images/today-activity-details.png)

**Calendar**

- Weeks start on Sunday. Week shows Monday to Friday; **Show weekends** adds Sunday and Saturday. Saturdays are blue; Sundays and your days off are red.
- In Week, drag a task onto a day to make a work block (with editing on).
- Add events from other calendars with **ICS subscriptions** in Week or Month.

![The calendar by week, with each day’s work blocks and meetings](images/week.png)

![Managing ICS subscriptions](images/ics-subscriptions.png)

## Work

How tasks are going, and the people you work with.

| Screen | What you can do |
|---|---|
| [Board](#/board) | Four columns: Up next, In progress, Waiting and Achievements. Tasks you have not started wait in the backlog below; the arrow button adds one to Up next (five at most). For tasks left untouched, the button in the backlog heading has AI suggest whether to do, split, drop or keep each one, and you choose in one go. Finished work adds up by week. With automatic work logs on, work you never registered is added too, marked Unplanned. Cards show their AI chats (Working, Approval needed, Awaiting review); press one to open it. Tasks in progress show which day they are on; one that takes longer than usual turns yellow, and a press asks AI how to move it on. With editing on, drag to change the state. By category groups them by project |
| [People](#/people) | Who you meet next, what you said last time, and what to talk about. Record your talks here too |

When adding or editing a task, select **Deadline** to pick a date. Choose **Today** for the current date or **No deadline** to clear it. Select the month and year at the top to jump to another month. Saturdays are blue; Sundays and holidays are red. On a computer, other date fields open the same calendar. Time fields open a list: select the hour, then the minute. For a minute between the five-minute steps, type it in the field. The − and + buttons adjust the estimate in 15-minute steps.

When the estimate is blank, suggestions use the scheduled time of completed tasks in the same project, preferring similar titles. With at least two records, you can see the count and range and select the median.

![A suggested estimate based on finished tasks](images/estimate-suggestion.png)

![People. Who you meet next, when you last talked, and who you’re waiting for](images/people.png)

## Notes

What you wrote, and where your time went.

| Screen | What you can do |
|---|---|
| [Notes](#/memo) | Jot things down. Turn meeting notes into minutes and other notes into tasks |
| [Retrospective](#/retro) | How you spent your time, estimates against actual time, and weekly reports |

**Notes** (saved automatically)

| To do this | Do this |
|---|---|
| Pick out to-dos | **Suggest tasks** |
| Have gaps and contradictions checked | … → **Add feedback on this note** |
| Comment on one part | Select the text, then **Comment** |
| Use a password or key | **🔒 Add a secret**. The value goes into the vault and only its name stays in the note. Add an expiry date to see it in the week and month calendars; Today also reminds you from 14 days before. Select **Enter a new value** to renew it; the `.env` files it was written to are updated too |
| Record sound or the screen | **Record audio** or **Record screen**. When you stop, it plays inside the note |
| Write a formula | `$x^2$` in a sentence, or lines between two `$$` lines. A finished formula is shown drawn; put the cursor on it to see what you wrote |
| Highlight text | Select text, press the [Highlight] button at the top and pick a color (yellow, green, blue, pink, violet). You can also write `==the key point==` (yellow) or `=={green}the key point==`, or use "/" → [Highlight]. Inside a highlight, pick another color to change it, or [Remove] to take it off |
| Add a footnote | `[^1]` in the text and `[^1]: note` on another line. Notes are listed at the end, numbered |
| Link to a heading | Write `[to the summary](#summary)`. Clicking it scrolls to that heading, in the chat, in memos (also while writing) and on the phone. On a computer, hover a heading and press the link button that appears to copy such a link |
| Turn a recording into text | **Transcribe** on the recording. The text goes at the end of the note with times. The sound stays on your computer |
| Tell the speakers apart | Choose **Tell apart** when asked the first time you select **Transcribe**. Lines are marked Speaker 1, Speaker 2. You can ask the AI to put in the names |
| Listen again at a timestamp | Select a time in the transcript in the visual editor or preview |
| Keep the current version | … → **Save current version**, or Ctrl+S |
| Add a page under a page | … in the list on the left → **Create child page** |
| Edit as Markdown | **View mode** at the top |
| Check audio while recording | Look at the mic and system audio meters in the bottom right. If system audio is unavailable from screen sharing, its label says **Not shared** |

**Retrospective**

Time you spent working with AI outside the schedule also counts as focus time. Press **Show weekends** at the top right to include Saturday and Sunday.

What you did in the week is summarized automatically. Press **Review with AI** in the weekly report to look back on how you acted and decided that week, in a small chat on the same screen. AI picks moments from what you wrote in your chats and asks one question. Your answer becomes what to keep, what was a problem, and what to try next.

![Retrospective. Focus, communication and meeting time by day, and work time by project](images/retro.png)

## Resources

Documents, apps and how your PC is doing.

| Screen | What you can do |
|---|---|
| [Document library](#/docs) (pack: Document creation) | Read and edit documents in your registered folders. Export to HTML, PDF or Word. On your PC, documents mentioned in a chat also open read-only when their folder is not registered |
| [Launcher](#/launcher) (pack: PC and integrations) | Open the apps and sites you use. Sets open several at once |
| [PC](#/pc) | How busy your PC is, what’s running, updates for installed apps, and what fills the disk |

On Mac, on Linux and in the Windows app, press **Monitoring off** on the PC screen to turn monitoring on. DayShirube records load while it runs. Windows and Linux show CPU and physical memory usage. When load stays high, you receive a notification. Open it to see the graph and the processes at that time. On Mac, **Usage by app** below the graph lists memory and CPU per app at the selected time. On Linux, the PC screen also shows services and pending updates.

![Document library, showing a document in a registered folder](images/docs.png)

When the disk is running low, open **Disk** in PC and press **Measure**. The largest places are listed in order, and you can go into folders to find the cause. **Ask how to free space** hands that list to the AI, which looks into it and suggests what to clear. Only what you choose is deleted. Press the pin, **Keep**, on a place you never want to clear and it is left out.

After the first scan, **Monitor storage** checks free space hourly while DayShirube is running and alerts you below 50 GB. The chart covers up to 30 days. The breakdown updates weekly. Expand the video, AI model or temporary file totals to see the folders included. Cleanup estimates are approximate. Nothing is deleted automatically.

![Launcher, with buttons for often-used apps and sites](images/launcher.png)

Paste text or a URL into **Actions**, or drop images and files. Choose an action and review the material and reusable instructions separately. **Create draft** saves attachments on this PC and prepares a chat request. You decide when to send it.

Choose **Design with AI** in the editor to prepare a chat request. Select **Reuse next time** on the reply to review the proposed procedure before saving it.

Use **Reuse next time** to name a procedure. The current material stays out of the template. Pin, edit, copy or remove it in **My actions**. **Preview** shows an example request. If you selected a follow-up, review the answer in **History** and choose what to pass to the next request.

**More actions → Draft a weekly report** runs locally without AI. Choose a day and time under **Settings → Automatic**. Reports summarize seven days of work logs and remain in **History** for 30 days.

Use **Work sets** to group apps, sites, registered files and folders, screens and chats. Select **Load skills** to include instructions you can read. Drag selected items or use the arrows to change their order.

Choose a task and a set, add any extra materials and a note, then select **Pause and save**. Use **Resume work** to review what to open. Returning to a chat sends no message. **Suggest or organize with AI** drafts a request. Use **Review work set** in the reply to check the suggestion and save a new set.

![Load history on a Mac. An example of the graph and the processes when the alert came](images/pc-load-history.png)

## AI

How much AI you’ve used, and the work you hand over automatically.

| Screen | What you can do |
|---|---|
| [AI Agents](#/claude) | Usage by AI and by project, skills (instructions for AI) and rules |
| [AI bot](#/bots) (pack) | Give AI a job at a set time |

Usage appears just below the remaining quota in the overview, and at the top of Usage details. Under **AI quota left** in the overview, select **Allowance usage over time** to jump to the chart. Your current plan is shown under **Plan & reporting scope** in Usage details.

![Usage details in AI Agents. Plan usage and daily amounts](images/agent.png)

## What works on every screen

Search, shortcuts and edit mode are available everywhere.

To work from the keyboard alone, **the arrow keys, `Enter` and `Esc` are enough**. The arrows move a blue frame, `Enter` presses what is in it and `Esc` goes back. `←` at the left edge opens the sidebar, and `↑` at the top opens the search bar. In a text field, `Enter` starts typing and `Esc` leaves it.

The table lists shortcuts. You do not need to learn them.

| Control | What it does |
|---|---|
| `f` | Show letters on the buttons and cards, then type them to press one. While typing: `Ctrl+;` (`⌘+;` on a Mac) |
| `Ctrl+K` (`⌘+K` on a Mac) | Find a screen, action, task or chat by name and open it |
| `/` | Search tasks, chats, notes and documents together |
| `?` | Show the shortcuts for this screen |
| Number keys `1` to `0` | Switch screens. Press `?` outside a text field to see the current key for each screen |
| `n` | Add a task (in edit mode) |
| `m` | Start or stop voice input |
| `Shift+←` / `Shift+→` | Previous or next day, or the tab to the left or right |
| `Shift+J` / `Shift+K` | Scroll down / up |
| `Shift+D` | Complete the task selected with the arrow keys (in edit mode) |
| `Shift+I` | Go to the text field. `Esc` leaves it |
| `Alt+N` (`⌥+N` on a Mac) | Start a new chat |
| `Alt+↑` / `Alt+↓` (`⌥` on a Mac) | Previous / next chat |
| The pen at the top right | **Edit mode**. Turn it on to edit tasks on screen |
| The gear at the top right | Open [Settings](#/settings). Choose light, dark, or system under [Appearance](#/settings?tab=look) |
| **Arrange screens** at the top | Put Chat, Calendar and others side by side. **1 column** puts it back |

**To reorder columns**, drag the six dots beside a screen name to another column. The thick line shows where the column will land. Press `Esc` to cancel, or focus the handle and use `←` and `→` to move it. Each screen keeps its width, and the order is saved for next time.

## When you’re not sure what to do

Take the tour, or ask AI right there.

- **Take the tour**: press `?` → **Tour this screen** for a walk through each part. It starts by itself the first time you open a screen.
- **Ask AI**: use the glowing orb at the bottom right. AI knows which screen you’re looking at.
- **Press and hold the orb** for voice input, questions about this screen, or recent conversations. You can also right-click or focus the orb and press ↓.
- **Ask about an item** with **Select part of the screen**. Choose a button or heading to draft a question without activating the item. Inside a pack, the draft includes the screen name and position. Review the draft before sending. Choose Cancel or press Esc to stop selecting.
- The orb picks up your skin or accent color and moves up to make room for buttons.
- **Add text or files** by dragging them onto the orb. The chat opens with the selection appended to your draft or the files attached. Review the draft before sending.
- **Reminders** appear beside the orb when a reply arrives while you’re on another screen or a meeting reminder is due.
- **Ask from a screen**. On desktop, request buttons open a small chat at the bottom right. Read replies and ask follow-up questions while you work. Select × to collapse the chat.
- **Return to an earlier chat**: press the icon on the same screen to continue a chat from the past day. Pick older ones from the clock icon, or press + to start a new one.
- **Read on in a larger view**: press **Open in chat**.

![Asking what to do if a meeting runs over while looking at today’s schedule](images/screen-ai.png)

![Menu shown when you press and hold the orb](images/orb-actions.png)

## Tidy the sidebar

Hide screens you don’t use, and group the ones you open now and then.

- **Collapse a section** by clicking its heading, such as Work or Notes, in the desktop sidebar. Click again to expand it. This browser remembers which sections you closed.
- **Create a group** by hovering over a heading and clicking the **+** on its right. Select at least two tabs and choose **Save**. Tabs from that section come first. You can also select tabs from other sections or drag one tab onto another in the sidebar.
- **Open a group** by clicking its folder and choosing a screen. The number shows how many tabs you can open. Use **Edit group** to rename it, change its tabs or ungroup them.
- **Hide screens** using the slider icon at the bottom of the sidebar. You can also choose **Create tab group** there.

In icon view and on narrow screens, tabs in collapsed sections remain available.

![A “Now and then” group opened to show the screens inside](images/sidebar-tab-groups.png)

## Write and listen by voice

Speak into the microphone and your words appear in the message box. On Windows 11 x64, choose **Set up** to enable high-accuracy voice input.

- **Write by voice**: press the microphone, speak, and press it again to stop. Press **Set up** the first time to use high-accuracy recognition that runs on your PC, so your voice never leaves it (a one-time download of the 570 MB model and any required components). You can also set it up under **Accurate voice input** in [Settings → AI](#/settings?tab=ai). Before sending, check that everything was captured.
- **Teach it words**: ask in the chat, giving the correct spelling.
- **Polish the text**: after recording, press **Polish text** → **Generate an AI revision**. This sends the transcript to the AI you connected.
- **Listen**: press the speaker under a reply. Change the voice in **Voice and speed**. It uses voices on your PC and sends nothing out.
  - With the Windows app set to Japanese, open **Voice and speed** to download Supertonic 3 (about 460 MB). You can preview ten voices and adjust the speed. Speech is generated on your PC.
  - You can also have replies read aloud automatically, one sentence at a time, while they are still being written. Turn it on in **Voice and speed**. Press the square next to the microphone or Esc to stop reading that reply. If you switch to another chat, the paragraph being read continues to its end, and the name of its chat appears beside the square.
- Press the speaker at the top of a chat to get a two or three sentence summary of it so far, shown and read aloud. It helps when you return to a chat after a while. Press it again to close the summary. Each summary uses a little of your AI allowance.

**Hands-free conversation (PC)**

Set up high-accuracy voice input first. With the message box and attachments empty, press the headphones next to the microphone, read the notes and choose **Start voice chat**.

Choose **Fast mode** before starting to hear a short answer first. When a clear ending is detected, the pause drops from about 0.8 to 0.6 seconds. Supported assistants use less reasoning effort. This browser remembers your choice. Turn it off before starting a more detailed discussion. Regular chat and voice settings stay the same.

![Fast mode selected before starting voice chat](images/chat-voice-fast.png)

- While it’s listening, just speak. When you pause for about a second, your words are sent to the AI in this chat automatically. To check the text before sending, use the ordinary microphone instead.
- The microphone stays on while a reply is read aloud. Ask your next question and the reading stops.
- If AI is still writing, your next question is queued and sent when the reply is done. Press Esc before it’s sent to cancel it.
- Press **End voice chat** or Esc to finish. Requests already sent carry on. It also ends when you move to another screen, type in the box, say nothing for about a minute, or 12 minutes after you started.

If sound from the speakers interrupts the reading, use earphones.

![The read-aloud button under a reply](images/chat-read-aloud.png)

## Get notifications

Meetings, due dates, and AI chats that need approval or have finished are listed under the bell at the top right.

- Press one to open the event, task or chat it came from.
- Approvals, deadlines and anything else waiting for you come first, under **Needs your attention**.
- Colors and icons tell the kinds apart: red for failures and overdue tasks, orange for approvals, yellow for deadlines, green for finished work.
- Each conversation takes one line, and reading it in Chat clears it from the bell too.
- Reminders before a due date come on the last working day before it (Friday for something due Monday).
- Choose sounds in [Settings → Notifications](#/settings?tab=notify) and check them with **Send a test notification**. If nothing arrives on a Mac, allow it in System Settings → Notifications.
- **Show an in-app notification when an AI allowance increases** is there too. With Claude Code, checking uses a little of your allowance.

![Notification history, showing tasks only](images/notifications.png)

## Change your name and working hours

Use the profile in [Settings → General](#/settings?tab=general). For a time, select its field and pick the hour and minute, or type it. The × at the end clears a meal time. Changes are saved automatically.

Select **Icon** to choose a picture. It appears beside your name at the bottom of the left menu. The trash button removes it.

Breakfast, lunch, dinner and regular meetings are set here too. On free days, you can add breakfast and dinner from personal time.

![Your profile in Settings](images/settings-profile.png)

If you work in Japan, turn on **Count Japan’s public holidays as days off** to leave them out of your plans and workload. For your own days off, ask AI: “I’m off from December 29 to January 3.”
