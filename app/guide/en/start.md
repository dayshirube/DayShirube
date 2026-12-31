# Getting started

DayShirube is **a screen for running your workday with AI as your assistant**. Tasks, schedule, notes, documents and AI chats all live in one place.

| What your day looks like | How it works |
|---|---|
| In the morning, today is already planned | At the end of the previous day, AI prepares the next day’s schedule |
| Decisions and requests don’t slip away | AI turns meeting notes and chats into tasks |
| You can close a chat and pick up where you left off | Everything is kept in your data folder |

## A day with DayShirube

```scene
{"title": "A day with DayShirube", "steps": [
  {"label": "Morning", "text": "Say “Good morning” and check the plan made yesterday", "go": "#/chat",
   "chat": [["me", "Good morning"], ["ai", "Good morning! Here is today’s plan. Has anything changed?"], ["card", ["09:45  Decide the home page layout", "13:00  Weekly meeting", "15:00  Check the quote"]]]},
  {"label": "During the day", "text": "One thing to do now is shown large. Press Start work to begin it with AI", "go": "#/today",
   "shot": "images/today.png", "at": [3.6, 65, 33, 10.5]},
  {"label": "Meetings", "text": "Just write in Notes. Ask for minutes and AI separates decisions from to-dos", "go": "#/memo",
   "shot": "images/memo.png", "at": [28, 36, 32, 27]},
  {"label": "Wrapping up", "text": "Say “I’m done for today” to look back and plan tomorrow", "go": "#/chat",
   "chat": [["me", "I’m done for today"], ["ai", "Nice work. One task is finished and one moves to tomorrow."], ["card", ["✓  Decide the home page layout", "→  Update the price list (tomorrow 10:00)"]], ["ai", "Tomorrow’s schedule is ready too."]]}
]}
```

> **If you forget to wrap up**, a tentative schedule is made from due dates and priorities. Press **Looks good** to accept it, or **Fix with AI** to adjust it.

> **If you work at night or early in the morning**, ask something like “Count 8 pm to 11 pm as working time too.”

> **If you can’t connect your company calendar**, paste a screenshot of it into the chat. AI adds the events to your schedule.

> **If overdue tasks pile up**, press **Triage** on Today to choose new dates for all of them at once. A due date you only set for yourself can be marked as a target, so it never counts as overdue.

> **The Windows app** opens from the Start menu. Use the DayShirube menu at the top to check for updates or quit.

PC load monitoring and phone connections stay active when you close the window if you have enabled them. Double-click the DayShirube icon in the notification area to reopen the window, or right-click it and select **Exit** to quit.

To launch DayShirube when you sign in to Windows, select **Set up later** on the setup completion screen, then **Start at login**. The app opens minimized and is available from the taskbar. Use **Remove startup shortcut** on the same screen to turn this off.

> **On Linux**, copy the command from **Copy command to add it to your app menu** under the optional settings on the setup completion screen and run it in a terminal. You can then open DayShirube from the app menu. **Start at login** in the same place starts it in the background when you sign in, and **Turn off start at login** cancels that.

### Let AI prepare drafts when tasks match your rules

On your computer, open Today in work mode and turn on editing. From **…** beside the current block, choose **Prepare work ahead** and then **Add**. Select a project and tasks. For example, draft a polite follow-up when a reply is due, or turn recent accomplishments into a release note. Leave the request blank to use the suggested draft.

Choose an assistant and a start time, then select **Preview tasks**. **Allow AI prep** also covers future matches. While DayShirube is running on this computer, it can use your subscription allowance once a day after the chosen time. The assistant receives today’s date, your request and up to six task titles, statuses and committed deadlines.

![Review the current matches and the information sent to AI](images/work-ahead.png)

Open **AI drafts** to review the text and its sources. Copy what you need before discarding the draft. DayShirube does not send it to anyone or change your tasks. It waits while a draft for that rule is pending or its sources are unchanged. **Stop** keeps existing drafts and prevents future preparation.

### Let AI choose which task to prepare

In **Prepare work ahead**, choose **Let AI find work to prepare**. Select a project, assistant and time, then **Preview tasks**. **Allow AI prep** also covers future tasks in this project. It leaves your other rules unchanged.

At most once a day after the chosen time on this computer, AI compares up to six tasks. It receives today’s date, the titles, statuses, committed deadlines and the reason each task was shortlisted. If nothing looks useful, the rule shows **Skipped this time**. This still uses your subscription allowance.

![Why AI chose to prepare a product demo and the resulting checklist](images/work-discovery.png)

Open the task title on Today to see the assistant’s reasoning, draft and source. It can prepare a work plan, checklist, questions or message. It never sends a draft to anyone. **Stop** prevents further preparation and keeps existing drafts.

**Accept draft** helps the assistant learn which tasks and formats you prefer. For **Reject draft**, choose the task, the format, or both. For example, if you liked the task but did not need a message, choose **Wrong draft format**. Copying or discarding a draft has no effect on preferences.

![Acceptances and rejections by task signal and draft format](images/work-preferences.png)

**Preferences and history** shows trends from your last 20 decisions for this project. Preferences never lower the priority of tasks overdue or due by tomorrow. Decisions and drafts stay on this PC. AI receives candidate details and preference trends on future runs.

Use **Open** in the history to copy an accepted draft. **Undo decision** returns it to pending drafts. **Reset preferences** keeps your history and drafts and starts learning again with your next decision.

### Find documents that no longer match a decision

AI can check whether a document you hand out still shows an old date or price. In **Prepare work ahead**, choose **Add**, then **Find records that disagree**. Write what should be true. Choose 2 to 5 records in total: what was decided and the documents in use now. You can also include the decisions recorded for the project. Change **Where the documents are** to choose from a work folder.

![Choosing the records to compare](images/work-compare-pick.png)

**Preview tasks** shows the text AI will receive. After you choose **Allow AI prep**, each project runs once a day after the chosen time and uses up to two requests from the selected AI subscription. When nothing disagrees, it waits until a record changes.

![A decision next to the record that says otherwise](images/work-compare.png)

In the development version with a supported AI plan, choose **Add** again and approve a different project. DayShirube AI checks every project after the first and uses your plan’s AI allowance. You can set up one comparison per project and stop each separately. While the plan cannot be verified, only the first comparison runs, if it uses your own AI.

Today shows one finding. Open **AI drafts** for the others. Compare both quotes and choose **Add task** if a correction is needed. DayShirube does not edit the document. **Already handled**, **Not needed this time** and **This is wrong** hide the mismatch until the text changes. Take a choice back under **Reviewed mismatches** in the list.

### Get new task suggestions based on your preferences

In **Preferences and history**, choose **New task suggestions**. Pick an assistant and time, preview what will be shared and allow preparation. This uses your subscription allowance separately from existing settings.

DayShirube looks at your last 20 decisions in this project. It finds an accepted discovery draft whose source task is still eligible and whose task category or draft format matches your preferences. Without a match, it skips the AI call. At most once a day after the chosen time, AI can propose one related task or skip.

![A suggestion to gather feedback after a product demo](images/work-ideas.png)

Each suggestion shows the source and preferences used. **Accept draft** saves it in history. **Add task** opens an editable form with the title and project filled in. Only **Add** registers the task. DayShirube checks matching titles in the project, including completed tasks. Reworded or edited titles can still lead to duplicates.

### Prepare for a meeting in advance

On your computer, open Today in work mode and turn editing on. From **…** beside the current block, open **Prepare a meeting**. Choose **Set up AI prep** for a meeting, then choose the project, assistant, lead time, minutes per demo and minimum Q&A time. Nothing runs until you select **Allow AI prep**. For a weekly meeting you can also choose to repeat it.

![Choosing the project, assistant, lead time and demo and Q&A durations](images/meeting-ahead.png)

While DayShirube is running on this computer, the selected assistant receives the meeting name and up to eight completed task titles. This uses your subscription allowance. Review the suggested questions and timing before accepting the draft or putting it on hold. Nothing goes to attendees.

**Stop** in the meeting list prevents future runs and discards a pending reply. It cannot recall data already sent to the assistant. Existing drafts stay available. You can still prepare manually if time runs out or no suitable tasks are found.

## Talk to AI, or do it on screen

| When you want to | Use |
|---|---|
| Decide, summarize or plan | Chat with AI |
| Finish something quickly or jot it down | The screen itself (check, drag, write a note) |

Both update the same data.

## First-time setup

Press **Start setup** and answer the questions in order. You can stop at any time and continue later from the chat or from Today.

![The first screen, with the Start setup button](images/start-intro.png)

If you already have an account, for example on a second PC, press **I have an account**.

1. A browser opens. Sign in with your usual account.
2. When it shows the same number as the screen, press **この PC をつなぐ** (Connect this PC). This page is in Japanese.
3. Under **How will you use this PC?**, choose one.
   - **Bring my usual settings**: your name, look and work hours are filled in. Anything you change stays on this PC.
   - **Keep this PC separate**: for work, for example. Only the account and plan are the same, and the rest starts empty.
4. Press **Continue** to go on to the same settings as below.

![Choose to bring your usual settings or keep this PC separate](images/start-use.png)

To bring your settings, first turn on **Bring to my other PCs** under Settings → Account on your usual PC. Recurring meetings and AI sign-ins are not brought over.
Tasks from your other PCs appear in the project step. Tick the ones you want and press **Save and continue**.

The settings are as follows.

1. **Choose the look and language**
   - There are 10 languages. Chat replies and voice input use the same one. Tasks and notes you write are not translated.
   - You can change the language later in [Settings → General](#/settings?tab=general) and the look in [Appearance](#/settings?tab=look).
2. **Connect AI**: press **Connect** for the AI you want to use. You can also start without AI.
   - If Claude Code, Codex or Antigravity isn’t found, install it from the **Official installation guide**, then press **Check for the CLI again**. On WSL, install it in the same WSL environment.
   - If **Open sign-in** appears, choose your account in the window that opens.
   - To use DayShirube AI, tick **Use DayShirube AI**. You subscribe in step 6.
   - If you already use DayShirube on your phone, choose **Link the account you use on your phone**.
3. **Set your working hours**: enter your name, working hours and lunch break.
   - Choose when you focus best, and high-priority work goes there.
   - Add your calendar’s private ICS link under **Manage ICS subscriptions**. Never paste it into a chat.
   - Check notifications with **Send a test notification**.
4. **Choose what to start with**: pick a work folder and a project name. You can also press **Decide later**.
   - Other folders added to the same project may become part of what AI can work on.
   - **Suggest project details from documents** reads your files on this PC and offers suggestions. Keep only the ones you want.
   - Before asking AI, remove anything confidential from the excerpts. Depending on your plan, this uses your AI allowance or costs money.
   - **Folder documents** creates missing files such as a README or working rules. A TASKS.md you wrote yourself is kept.
5. **Connect your phone** (optional): this needs Cloud. Scan the QR code shown by **Connect phone**, check that the number matches the one on your PC, then press **Register**.
   - It works only while DayShirube is running on this PC.
6. **Subscribe**: shown only if you chose DayShirube AI or Cloud.
   - Sign in with your browser, check that the numbers match and link this PC. Confirm your age and the terms, then pay. The plan renews every month.
   - If the screen doesn’t update, press **Check my subscription**.
   - Already subscribed? Choose **I have an account**. Invited? Choose **I was invited**. Not now? Choose **Subscribe later**.
7. **Finish**: press **Open Today** to begin.
   - If you entered a first task, a **First day’s schedule** is suggested. You can skip it.
   - On the last screen, press any item you want to change to go back to it.

![The first setup step, where you choose the language and look](images/start.png)

![Choosing whether to use your phone too](images/start-phone.png)

![Setup finished. What to do in the morning, during the day, after meetings and at the end](images/start-complete.png)

Afterwards, **First steps** appears in the chat and on Today. Try each one once and the card goes away. You can also close it with ×.

![First steps. Finished ones are checked](images/start-first-steps.png)

Next, see what each screen can do in the Screens chapter.
