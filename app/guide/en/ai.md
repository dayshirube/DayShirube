# Ask AI

Just talk normally in the [Chat](#/chat). There are no set phrases to learn. For example:

```scene
{"title": "How to ask AI", "steps": [
  {"label": "Plans changed", "text": "Say only what changed, and AI rearranges the schedule", "go": "#/chat",
   "chat": [["me", "The weekly meeting moved to 3 pm"], ["ai", "I’ve rearranged your schedule."], ["card", ["13:00  Update the price list", "15:00  Weekly meeting", "16:00  Check the quote"]]]},
  {"label": "Someone asked you for something", "text": "Say it as it comes, and it becomes a task with a due date", "go": "#/chat",
   "chat": [["me", "Send Alex two case studies by Friday"], ["ai", "Added to your tasks."], ["card", ["Send two case studies", "Due  Friday", "For  Alex"]]]},
  {"label": "You need a document", "text": "Give the purpose and the audience, and start from a draft", "go": "#/chat",
   "chat": [["me", "I want to discuss the launch date at the weekly meeting. Put it on one page"], ["ai", "The draft is ready. It opens with a comparison of the dates."], ["card", ["1  What to decide", "2  Comparing the dates", "3  Work that’s left"]]]}
]}
```

Don’t paste keys or passwords into the chat. Put them in the secrets vault. When you ask an AI to set up a token, its reply shows a card. The AI fills in the name, the purpose and the expiry date: paste the value and select **Save and continue**. The value goes straight to the vault, and the AI is told only its name. If the card names a `.env` file, the value is written there too; clear the check box if you don’t want that. If a message seems to contain a key or password, you are asked before it is sent.

- **Hide and send**: replaces the value with `[REDACTED]`.
- **Save to vault and send**: moves the value to the vault and gives the AI only its name (on the PC).
- **Send as is**: for text that is not a secret. It is not offered for payment keys, AI keys and private keys.

Not every secret can be detected. Pictures and attached files are not checked, so crop out any keys first.

You are also asked when an AI is about to read a file that usually holds keys, such as `.env` or a private key. Claude and Codex show an approval card and go on once you allow it. Other AIs stop their reply; to let them read it, ask again with a line that says only “You may read .env”. The reason a reply stopped stays in the chat, so you can still read it after visiting another one.

With Claude and Codex, anything that looks like a key or password in the result of a command is replaced with `[REDACTED]` before the AI sees it. The same goes for files that Claude reads and searches, and for the results of connectors (MCP). Bots are covered too. The files and data themselves do not change. An error message from a connector is not replaced. This also applies to key files that you allow on the card. In `.env` files, every value is hidden whatever its name is, and the AI sees only the names (samples such as `.env.example` are shown as they are). With Codex on Windows, results shown while a long command is still running are not replaced.

## Choose what to save and analyze

Both options start off in [Settings → AI](#/settings?tab=ai). Learning can save questions, key points and work context to your inbox and learning log. You can still ask to save one note with automatic saving off.

Token Coach can read past Claude Code and Codex chats across accounts on this PC, including archives. It saves usage, chat and folder names and up to 44 initial characters per request. AI Lab also uses this permission for cost estimates. Turning it off stops future collection and keeps previous results and cache files.

## Things to ask for

Mornings, wrapping up, meetings and writing.

| You say | AI does |
|---|---|
| “Good morning” | Shows today’s plan and rearranges it if needed |
| “I’m done for today” | Looks back at today and plans the next working day |
| “That’s it for this task” | Saves what you did and the next step to the task |
| “Weekly report” | Summarizes the week: what got done, what went well, what didn’t and what to try |
| “Add a task to …, due Friday” | Adds the task |
| “I’m waiting to hear back about …” | Records what you’re waiting for |
| “Show me the tasks for …” | Lists tasks by project or person |
| “Prepare for the next weekly meeting” | Puts reports, questions and reminders on one page |
| “Turn that meeting note into minutes” | Separates decisions, to-dos and things you’re waiting for, and updates your tasks |
| “Tidy up my notes” | Sorts notes into ones that become tasks and ones that don’t |
| “Write a reminder to Sam about …” | Writes it to suit the person (you send it) |
| “Write instructions for …” | Writes a document with diagrams and tables |
| “I want to learn …” | Teaches you one on one and keeps it in your learning notes |

## Prepare three drafts with one decision

In desktop edit mode, open **Prepare a meeting** from **…** beside the current block in the work view of [Today](#/today). When a draft needs your review, it also appears below that block. Choose a scheduled meeting from today through seven days ahead. Drafts use local records without an AI call.

1. Select completed tasks updated in the seven days ending on the meeting date. Pick one or two demos. You can also include other tasks in the report only.
2. Enter the demo times and the minimum time for questions. If both demos are confirmed, mark that option. Choose **Prepare drafts**.
3. Compare the options that fit. **Use for all drafts** saves the closing of the weekly report, agenda and preparation notes together. Copy what you need. Nothing is sent and your schedule stays unchanged.

![Compare two demos with leaving more time for questions](images/meeting-prep.png)

**Decide later** keeps the drafts in the list. You can undo a selection. Review the inputs if a meeting or task changes.

After three consecutive weekly selections for the same meeting, project and owners, try prefilling the next report once. Review the suggested entries and remove any that do not belong. It only repeats if you choose **Continue weekly** after accepting the trial. Pick the demos each time.

## Check commitments before a meeting

Open [People](#/people) and select the person you will meet.

Filter by meetings in the **Next 7 days** (including today), whose turn it is, topics or suggestions to review. Counts are people. Use **+** on a card to add a topic without leaving the list. Search by name, alias, topic or commitment.

Use **Add topic** on a person’s card to see a reminder on Today when you meet. Topics stay until you mark them as awaiting a reply or complete. Keep recurring topics in the person’s profile.

Under **Check past action items**, open the minutes and choose whose turn it is or dismiss the item. Update linked commitments on the task itself. Record your conversation, then choose **Review with AI** to draft a request. Send it and reopen the card to review the evidence. Choose **Accept** to use a memory for meeting preparation and message drafts. You can edit or delete it later.

![Topics, open commitments and suggestions to review](images/people-card.png)

### See what two people have in common

In [People](#/people), choose **Connections** and pick a person under **Focus on**. Select a person around the center or a line to see shared open tasks, projects, teams, and meetings or conversations recorded in the last 90 days. Select a task or project to open its details.

Choose **Center on this person** to follow their connections. Search and filters apply to both people. Selecting a project limits the map to that project and its tasks.

![Alex and Robin’s shared work and meeting](images/people-map.png)

## Getting better results

Ask for one thing at a time, so results are easy to check.

- **Keep it**: for important decisions, say “record this.” Once you close a chat, AI doesn’t remember what was said.
- **Look it up**: ask “What did we decide about …?” to find decisions that still apply.
- **Make it a habit**: say “from now on, …” It’s kept as one of your rules.

Everything AI knows how to do (skills) is listed under Skills in [AI Agents](#/toolbox).

## Read and use replies

Buttons and text in a reply can go straight into your next request.

| To do this | Do this |
|---|---|
| Follow a process | Ask “Show me the architecture of a booking system.” Select a component to highlight its connections and show its description below the diagram. Choose from eight layouts in the upper right, including Hub and Isometric. In Free layout, drag a component or use the arrow keys to move it. Changes last only while the diagram is open. If the diagram includes scenarios, select one to see the route and steps. Select it again to close. |
| Answer a question with choices | Press a button at the end of the reply, or type your own answer |
| Hand over the next step | Under "Shall I take care of the next step?", press a button, check what will change, then press **Go ahead** |
| Check a pack while you keep working | In a desktop chat, ask “Read the bookkeeping journal in the background.” After you approve screen access, AI reads the pack without switching chats or moving your cursor. This works for packs without network permission. AI cannot type or save in the background. |
| Have AI operate a screen | In a desktop chat with Claude Code or Codex, ask “open the calendar on the right.” Approve screen access once per request, even in unrestricted mode. If you are in another chat or screen, AI does not move you: it waits until you press “Open” on the notice or open that chat. In the Windows and Mac apps, AI can open, read and fill a Web tab in the background once you approve. AI can read the screen, click and type. A pointer marked “AI” shows where it clicks. Before a save or an approval, AI lights up each field it filled, shows the value before and after, and waits at the final button. If it is right, you press it. You can also correct a field right there. |
| Get help with a website on Windows or Mac | Ask AI to open the site and find a field. Allowing it to open a page also lets it reread that site during this request. Each new opening, field entry and highlight requires approval. Page text may contain personal information. The site may receive text as soon as it is entered. Sign in and submit the form yourself. |
| Learn where to click | Press **Start the guide on screen** on the guide card in the reply. The screen opens on the right, the place is outlined and marked **Press here**, and the instruction appears next to it. Press the outlined button to go on, or **Next** when there is only something to read or fill in. The card shows the step you are on, and **Stop the guide** ends it |
| Correct and resend your message | Point at the message and choose **Edit and send** |
| See how far it is | The **ToDo** list under your request, or **Progress** above the message box |
| Reread what AI wrote while working | Open **Progress** above the reply. These notes appear in lighter text while AI works, then fold into one row when it finishes |
| See the app or browser AI is looking at | **AI’s screen** above the message box. It updates each time AI looks at a screen (on a computer) |
| See which files changed | **Changed files** under the reply |
| Move around a long reply | A long reply with several headings has [Contents] at the top. Open it and press a heading |
| Copy a reply or command | The copy icon. On Windows, you can also choose the format (bash, PowerShell or cmd) |
| Use a video or file from a reply elsewhere | Press an icon next to its name. **Show in Finder** (**Show in folder** on Windows) opens the folder with the file selected. **Copy file** lets you paste it with ⌘V (Ctrl+V on Windows) where files can be pasted. For a picture, press it to enlarge it first |
| Reread a long chat | The contents icon above the chat |
| See what happened in the browser | Read the result next to **Browser activity**. If you don’t see it, open **Progress** above the reply. Open the row to see how many calls it took |

Select text in a reply for more.

- **Ask about this**: ask about that text in a chat beside this one.
- **Revise this**: drafts an instruction to change it.
- **Sticky note**: keeps it in Notes with a comment.
- **Compare replies**: with two chats side by side, shows only the differences.

![Selecting the booking API highlights its connections and shows its description](images/chat-diagram.png)

Use the same `diagram` block in Notepad, documents and learning notebook lessons. Keep the opening and closing fences. The writing view in Notepad and documents shows the diagram under the editable code. The DayShirube Diagram extension displays the same file in the built-in Markdown preview in VS Code.

![Nine changed files shown on one line under the reply](images/chat-notice.png)

## Run several chats at once

Start another chat without waiting for a reply.

On desktop, tasks and calendar events update quietly while chat is open. Replies in other chats still appear as notices above the message box.

- **Find one**: press a count above the list on the left to show only chats that are replying, need approval or have something new.
- **Read the icons** A glowing orb beside a chat means it needs your approval. If you see a spinner and “Open to let AI use the screen”, open that chat so the AI can continue.
- **Ask for more**: a message sent during a reply is **Queued** and goes out when the reply is done, even if you have moved to another conversation.
- **Stop**: press **Stop**.
- **Running in the background**: when AI leaves something like a test app running, it’s listed above the message box after the reply is done. **Stop** there stops only that. You can keep chatting while it runs. Changing the model or other settings before you send also stops it.
- **Rename**: double-click the chat’s name at the top.
- **More**: the … at the top has **Delegate work**, **Log to task** and **Save as a skill**.
- **Delegation cards**. When a card says “When the result comes back, this chat will continue through review,” the original chat can review changes and run checks after all the results come back.

![Only the chats that are replying, need approval or are new](images/chat-running-filter.png)

![The … menu at the top of a chat](images/chat-top-menu.png)

On your computer, open **AI Control Tower** from the left side of Chat. In **Secretary’s overview**, select **Check** to see questions, approvals, failures and stalled work. A possible conflict shows the earlier decision alongside the current statement. **All** also includes work in progress and optional suggestions.

The overview runs on your computer. If you select **Review with AI** and confirm, DayShirube sends excerpts of the request and reply and related decisions to OpenAI. Usage charges apply. You still reply and approve actions yourself.

![A possible conflict with a previous decision in a sample Japanese conversation](images/session-brief.png)

### Prepare a follow-up

A **Suggested follow-up** appears below a reply awaiting review. It takes questions, test results and other details into account. **Insert into reply** appends the suggestion to your draft. You can edit it before sending.

![A suggestion to check a potential conflict with an earlier decision](images/session-draft.png)

In **Secretary’s overview → All**, choose **Check for gaps** or **Prepare the next step** for a running Claude Code or Codex conversation. After you confirm the destination and wording, DayShirube sends that message once when the current job finishes. It uses your subscription allowance for a text reply based on the conversation. It cannot edit files or approve actions.

With **Let the secretary decide**, the same AI reads excerpts of the request and result after completion. It can request a draft, a check, a comparison or a plan. For example, after summarizing meeting notes it might request an invitation draft. It sends at most one instruction in the same conversation without another confirmation. The reply shows the instruction and why it was chosen.

This uses your subscription allowance once for the decision and at most once for the reply. Canceling during the decision prevents the follow-up. The decision already in progress still uses your allowance.

![Follow-up options for a sample Japanese conversation](images/session-follow.png)

You can cancel before the message is sent. DayShirube skips the follow-up if it detects a failure, a pending decision or a possible conflict, or cannot verify a subscription. Restarting the server clears scheduled follow-ups.

## Start a new chat

A new chat uses the same folder as the one you’re viewing. You can choose another folder at the top.

- In a folder you haven’t registered, you’re asked once, at your second chat there, whether to add it to a project.
- Requests from buttons on other screens go into the message box as a draft. To send them right away, change **When a button asks AI** in [Settings → AI](#/settings?tab=ai).

## Allow or deny

When AI wants to do something that needs your OK, an approval card appears. Claude, Codex and AI bots go ahead without asking when they only look at or search files (key files and hidden folders are still asked about).

- **Check the request**. Read the AI name and target. Deny the request if the destination or file is unexpected.
- **Web access**. Check which site the AI can read and for how long. Page text may include personal data and sign-in status. The site may receive text as soon as a field is filled.
- **Give permission**. Choose **Allow** or the specific action, such as **Allow opening and reading**.
- **First, the bold text**: “In the AI’s words” is what AI says it is about to do.
- **Then the table**: what the app read from the command: what it deletes, sends, writes and runs. If it doesn’t match the AI’s words, press **Deny**.
- **Colored rows**: operations that are hard to undo, such as deleting or sending out. Always read these.
- **When it says something is only known when it runs**: part of the command couldn’t be read. Check **Full command**, or press **Deny** and ask AI.
- **When you’re on another screen**: answer on the card at the bottom right. With several waiting, you answer **oldest first** (the next one shows as a summary, the rest as a count). **After 30 minutes without an answer, it’s denied.**
- **If you don’t want to be asked every time**: choose **Automatic (denies anything that needs approval)** from the shield menu (Claude).
- **For new chats**: set **Permission for new chats** in [Settings → AI](#/settings?tab=ai).

![Scope and privacy notice for opening and reading a site](images/chat-approval-web.png)

> With **No confirmation (unrestricted)** in the shield menu, even deleting files and sending data outside happen without asking (Claude and Codex). Claude asks you to confirm each time you pick it, and it applies to that chat only. You are still asked before either of them reads key files.

## Protect chats that have read outside text

When Claude has read web pages or mail in a chat, you get an approval card before it sends or publishes anything, even in Automatic. Outside text can hide fake instructions to AI.

- **Outside text** at the top right of the chat shows what was read.
- **Allow in this chat** stops asking about the same operation to the same destination. Undo it under **Remembered approvals** in [Settings → AI](#/settings?tab=ai), where you can also turn this check off.
- Some operations can’t be detected, and the check works only with Claude.
- Writing outside the work folder is also confirmed with a card. Only when a password has to be typed, open **…** and choose **Copy command to resume in PowerShell** on Windows, **Copy command to resume in Mac Terminal** on Mac, or **Copy command to resume in a terminal** on Linux.

## Check before asking people to review

Before opening a pull request, AI checks for issues that could require a second approval. It looks for changes from main you haven’t merged, conflicts and changes you forgot to commit. AI fixes what it finds and then creates the pull request. Work in progress and draft pull requests aren’t stopped.

- To look for yourself, open a code file in the [Document library](#/docs) and choose **Changes** → **Whole branch**. It shows everything the pull request will contain.
- To go ahead with a problem left in place, say so and give the reason.
- The screen compares with main as it was last fetched. Ask AI to check before the pull request, and it fetches the latest first.
- Only Claude is actually stopped. Other AIs are told to check first.

## Try out a change of plans

In a new chat, **What if a meeting runs over?** lets you try rearranging a schedule. The example isn’t saved.

- To use your own events, press **Back to my schedule**. To apply the result, press **Apply to schedule**. Right afterwards, **Undo** takes it back.
- **What fits in my free time now?** finds tasks that fit the time you have.
- Schedule options, the history of a decision, and tasks from meeting notes also come with buttons in the reply, so you choose what to apply.
- Select owner and status changes separately from meeting notes. Check the previous and proposed values. A canceled or completed task can return to In progress. You can also set or clear the owner in the desktop task editor.
- When a task comes up again, check the ID and summary in Log meeting. Expand Meeting history for earlier notes, newest first. Applying this row adds a log entry and keeps the due date and status unchanged.
- For a possible paraphrase, the AI shows the existing task ID, title and reason. Leave the row unchecked if it is the same work. Selecting it creates a separate task.
- Choosing a project checks proposed additions against existing tasks. An identical title shows the task ID and blocks another copy. For “Needs review”, check spelling variants and dates in the original notes before selecting the proposal.

![The current plan above, and the plan with the meeting 30 minutes longer below](images/chat-tools.png)

## Hide or mark parts of an image before sending

1. Paste an image, or attach one with +.
2. Press the thumbnail, then **Edit**.
3. Hide parts with **Black out** or **Pixelate**, and draw with **Pen**. Use Black out for anything that must stay hidden.
4. Apply with the check mark at the bottom, look it over, then send.

## Keep an estimate or table beside the conversation

Once a desktop reply is complete, choose **Open alongside** on an estimate, table, diagram or map. **Back to the reply** takes you to the explanation in the chat.

For example, move the slider on the right to change the number of people. The estimate in the reply updates too. You can switch chats and return to the same values while the tab is open. Reloading the page resets unsaved values.

If an estimate in the latest reply offers to draft a question, you can review the text in the chat input before sending it.

To **update the same tab**, choose **Revise in chat** on the right. This identifies the view and requests a suggested name and reason above your existing draft.

> Change the monthly price to ¥900 per person. Keep the number of people at 70.

![Drafting a change to the monthly price beside the estimate](images/chat-visual.png)

Keep the first line, add your request and send it. Include any settings you want to keep, since the chat doesn't automatically send control values. The tab updates when the reply contains one matching view. If there are several, the original stays in place. **Restore previous view** goes back one step and leaves the conversation intact.

If the reply includes a suggested version name and reason, it appears above the new version. Choose **Accept suggestion**, or use the pencil to edit it and choose **Apply**. **Dismiss** leaves the revised view intact. **Save with history** excludes pending suggestions.

In **Version history**, click a preview to enlarge it. Use the arrows at the top or the **← / →** keys to browse by version number across all branches. **3 / 4** means version 3 of 4. Closing the preview returns you to the same spot without changing the current version or comparison.

When you switch versions, a tint and underline mark cells and inputs that differ from the same position in **the version you just viewed**. Hover to see the previous value. In the example below, moving from version 4 to version 3 highlights the user count and monthly cost. The summary also counts removed items.

Tables show the rows and columns omitted from the small preview. Estimates show numbers and selections, maps show places, and galleries show captions.

![Enlarged preview of version 3, New rate, with arrows to browse other versions](images/chat-visual-zoom.png)

![A suggested name and reason for version 4 with options to accept, edit or dismiss](images/chat-visual-suggestion.png)

### Reuse a saved view in another chat

Choose **Save** to name an estimate, table, diagram or map in the right panel. In another chat in the same workspace, open **+** and choose **Saved views**. Search by name or type. Saving a changed view creates a new copy and keeps the original.

![Finding an estimate and a table saved in another chat](images/chat-visual-library.png)

Saved views remember numbers and selections in estimates, plus map position and zoom. They omit free text, passwords and files you entered. Markdown tables keep only the text in each cell.

**Revise with source** adds the source of the saved view to your draft in the current chat. Add any control values you want to keep before sending. Deleting an entry from the list removes only the saved copy.

## Mark an area and ask for a change

In a desktop chat, choose **Open image alongside** next to a local image in a reply. Clicking the picture itself still zooms in.

1. Drag over the area to highlight on the right. Drag again to redraw the outline.
2. Choose **Attach with red outline** to add a copy of the **entire image** to your draft. The original stays unchanged.
3. Check what’s visible, describe your change and send.

If the reply includes one eligible image, switch between **Previous** and **New** to compare. For several images, open the one you want alongside. Each chat keeps its pair until the picture tab closes or you reload the page.

![An outlined button on the right and the marked copy in the draft on the left](images/chat-pictures.png)

## Use version history for estimates and tables

Each successful update from **Revise in chat** adds a version to **Version history** in the same tab. Moving a slider alone does not create a version.

Open **Version history** to see the newest version at the top. The **double circle marks the current version**. Follow the thick line down to trace its origins. A diamond marks the version you’re comparing it with.

Use the pencil beside a version to enter a **Version name** and a **Reason for change**, then choose **Apply**. Both fields are optional. Clear a field to remove its text. The name also appears above the comparison. Each new version starts with empty fields. Choose **Save with history** to keep the names and reasons.

**Compare changes** shows the version you started from beside the current one. Use **Compare** in the history to pick another version. The views stack when space is limited. In tables, CSV and TSV, a colored underline marks cells that differ at the same position. Reordering rows counts as a change.

![Versions 2 and 3 branch from version 1. Version 4 continues from version 3. The table compares versions 1 and 4.](images/chat-visual-compare.png)

Choose **Open version** to revisit an earlier version. For example, after making three versions, open version 1 and revise it. Version 4 starts from version 1, and versions 2 and 3 are still available. **Restore previous view** follows the versions you started from.

**Use Save with history before closing the tab or reloading the page.** Give the copy a name and reopen it from **Saved views** in any chat in this workspace. **Save** alone keeps only the current version. Each saved copy can contain up to 1 MiB including history.

## Open documents and web pages alongside

The panel to the right of the chat holds documents, web pages and other chats. Press + to open more.

On Mac Dev you can ask to open a page in Chrome without sharing its contents. To delegate a search or reading steps, approve the site, search terms and links, then run Browse on the intended tab within 90 seconds. The site receives your search terms. Closing the popup stops later steps. Sign in, submit forms and start remote sessions yourself.

To see where to click, ask Dev to show the search box in Chrome. Approve the request and choose Show guide in Browse on the intended tab. Follow up to four highlights on one page. You control all clicks and typing. Esc or switching tabs dismisses the guide. Chrome settings, sign-in and remote sessions are excluded.

- **Terminal** opens a shell in the chat’s working folder on this PC. On Windows it opens PowerShell. Close the terminal tab to end the session.

- **Bookmarks**: press ☆ in the bar at the top.
- **Passwords** (Windows app) — Set a passphrase in the Passwords pack. Press the key in the web panel to add or select a login for the current HTTPS site. You submit the form yourself.
- **Passwords** (Mac app): after you sign in, you’re asked whether to save it. Next time, use the key button and Touch ID. Passwords stay in the Mac’s keychain and are never given to AI.
- **Clear sign-ins** (Mac app): remove them site by site under **Site data**.

![Each chat keeps its own documents in the right panel](images/chat-panel-doc.png)

## Use more than one account

Connect the same AI several times, for example for work and for yourself.

1. In [Settings → AI](#/settings?tab=ai), under AI connections, press **Add account** and name it.
2. Run the command shown in a terminal and sign in.
3. Choose that name from the AI menu in a new chat.

To add Antigravity, you need a Google Cloud project ID and `gcloud`.

> If you’re told that Codex couldn’t read the Mac’s management settings, press **Restart server** once your work is done.

## Use Claude Code and DayShirube AI together

Switch between them for each chat in the AI menu.

| When | Good choice |
|---|---|
| Reading files for research, updating documents or tasks | DayShirube AI, Claude Code, or Codex |
| Running commands and developing | Claude Code or Codex |
| Rewording, summaries, quick questions | DayShirube AI |
| You’re out and your PC is off | DayShirube AI (a plan with AI and Cloud) |

## Choose the model, depth and speed

Set them for each chat in the message box. Set the defaults in [Settings → AI](#/settings?tab=ai). If you do not see them, press the sliders icon (Show AI settings) under the message box. You can also leave them as they are.

- **Let it choose the model**. Claude Code uses Sonnet and Opus. Codex can choose Terra for simple requests. When it detects several steps, such as preparing a Daily Trends issue, it selects Sol even if the request is short. Automatic selection keeps Sol for the rest of that conversation.
- **Go faster**: choose **Fast** from the lightning icon. **It uses more of your allowance or credits** (DayShirube AI costs twice the standard rate). In Claude Code, it’s available only with Opus.
- **Choose what DayShirube AI puts first**. When you use your own OpenAI API key on your PC, pick one from the model menu.

  | Choice | What it does |
  |---|---|
  | Saver | Uses low-cost AI only. May miss a little more |
  | Balanced (default) | Low-cost AI for lookups with a definite answer, accurate AI for the rest |
  | Accurate | Uses accurate AI only. Costs more |

- **Shorten the list**: use **Visible models**.
- **How many at once**: 1 to 8 for each AI. It starts at 4.

![Chat defaults for each AI](images/chat-settings-aligned.png)

![The speed menu in Claude Code](images/chat-claude-speed.png)

## When you reach a limit

The chat shows which limit you reached and when it resets.

To hand over to another AI automatically, choose it in [Settings → AI](#/settings?tab=ai). It happens once per chat. The default is **Don’t switch automatically**.

![Which AI takes over when Claude or Codex reaches its limit](images/chat-usage-handoff.png)

## When Claude switches to pay as you go

If your plan’s sign-in ends, Claude Code may keep running on pay-as-you-go API billing. DayShirube stops the message and asks first.

- **Sign in with your plan**: opens the sign-in. Send the message again when you finish.
- **Send with pay as you go**: sends without asking until you return to your plan.

You also get a notification and a notice above the message box when the sign-in ends, and from three days before.

While you pay as you go, the estimated cost for today and this month appears at the bottom left of the chat and in [AI Agents](#/claude). Check Claude Console for the actual charges.

## Choose the right AI for the job

In the [AI Agents overview](#/claude?tab=overview), choose the type of work and a usage policy to see which AI fits what you have left. **Review recipient** opens a new chat, where you check the request and the AI before sending. Put work that isn’t urgent into **When quota is spare**.

[Performance](#/claude?tab=stats) shows how many of the results you decided on in the last 14 days were continued in a chat. Trying an AI from **Allocation tip** doesn’t change your settings.

## Pick from today’s suggestions and look back on results

When a weekly allowance renews within 24 hours and some is likely to be left, suggestions appear on Today. Check the request and folder, and choose only the work you want to hand over. If two AIs share it, you can decide which one goes first.

After checking a result, you can rate its quality separately from whether you use it. **Performance** under usage compares results by type of work. Enter your monthly fee, extra charges and what one useful result is worth to estimate how much of the cost the spare allowance earned back over the last 14 days.

## Start work automatically on set days

Turn on an item in [Settings → Auto](#/settings?tab=auto) and AI starts it at the time you choose. For example, it can make today’s issue of Daily Trends every morning.

- **Repeat** can be daily, workdays, chosen weekdays or monthly.
- If DayShirube was closed or your Mac was asleep at that time, the work starts after you next open it. Daily work is not made for days that have passed.
- Under **AI settings**, choose the AI, model and depth. The work uses your AI allowance.
- To try it now, press the play icon. The result is kept in a new chat.
- Operations that need your approval are not done. If a run fails, the reason appears on the same page.

You can also ask in the chat: “Make Daily Trends automatically at 6 on workdays.”

## Have research done ahead of your work

Turn on **Research ahead of your work** in [Settings → Auto](#/settings?tab=auto). AI picks up to two things from your tasks that it can find out alone and researches them without being asked. The suggested time is 17:00 on workdays, so results are ready when you next start work.

- Results appear under **Researched ahead** on [Today](#/today). You also hear them when you say “good morning.”
- **Continue in chat** starts a conversation based on the result. **Read** removes it from the list, and you can still read it in the task for 30 days. Choose **Not useful** if it doesn’t help.
- AI only reads. It doesn’t change files or contact anyone.
- Questions that include the names of your registered people or projects aren’t used for web research.
- It takes a break when four results are waiting for you. When little allowance is left, it waits.

## Be asked about conversations left halfway

Turn on **Find conversations left halfway** in [Settings → Auto](#/settings?tab=auto) to be reminded of things you started in a chat but never made into a task. The suggested time is 7:00 every day. AI reads the end of conversations that have been quiet for a full day.

- **Left halfway** on [Today](#/today) shows up to two, with where each stopped and the next step. You also hear them when you say “good morning.”
- **Continue the conversation** opens it. **Make a task** opens the form with the title and next step filled in.
- **Later** asks again in three days. After **No longer needed**, you aren’t asked about that conversation again.
- Finished conversations, answered questions and conversations recorded in a task don’t appear.
- To keep a conversation from being read, open **…** above it and choose **Leave out when finding conversations left halfway**.
- Where AI can go on, it researches up to two of them ahead per run, only reading. Results appear in **Left halfway**. **Continue the conversation** puts them in the message box, where you can edit before sending.
- Conversation content is sent to the AI chosen under **AI settings**. It doesn’t change files or contact anyone. The work itself starts only when you ask.

## Use spare allowance for research

Research and reviews that aren’t urgent can run by themselves when a weekly allowance is likely to be left over. Say “review this when there’s quota to spare,” or add it to **When quota is spare** in [AI Agents](#/claude?tab=queue).

Under Task suggestions, press **Review request**, check the text and work folder, then add it. **Hide for 7 days** doesn’t affect the task itself.

With **Research and verify with two AIs**, Claude Code and Codex read the same folder. Whichever is free first does the research. The other gets the request and up to the first 6,000 characters of the result, and checks it. If the check is waiting or fails, **Finish with first result** ends it there. The share adopted for each AI is the part of its finished, decided results from the last 14 days that you continued in a chat.

- It runs when at least 20% of the weekly allowance of Claude Code or Codex is left, up to two jobs in the 24 hours before the reset. Half of the 5-hour allowance is kept free.
- It doesn’t run while you’re using the chat or while your PC is asleep.
- It never changes files. Results appear on [Today](#/today). Choose **Continue in chat** or **Dismiss**.

## DayShirube AI allowance and plans

When you use your OpenAI API key on your PC, DayShirube AI uses GPT‑6 Luna or GPT‑6.1 Terra to suit the task. In chat, you can choose Saver, Balanced, Accurate, or a configured model. When you reach your PC budget target, DayShirube AI continues with GPT‑6 Luna. In **Confirm data changes** mode, an approval card appears before it changes files or tasks. When it edits code or configuration files, it checks for syntax errors and fixes them. If any remain, the end of the reply tells you.

On a Mac, after it changes code in a work folder, it also runs the related Python and Node.js tests. An approval card asks once for each new folder. Tests cannot connect to the internet and can write only to the work folder and a temporary folder. If tests fail, the AI tries to fix the code up to twice. The result appears at the end of the reply, such as “Tests: 12 passed”. To change your answer, ask “Forget the test permission for this folder”, and you will be asked again next time.

See what’s left in [Settings → Plan and usage](#/settings?tab=usage).

- On a paid plan, select **View plan details** to see your account email and next renewal date or scheduled cancellation date. Select **Change plan, billing & cancellation** to manage your subscription.
- Select **Edit budget**, enter a monthly amount in US dollars for your personal API key on this PC, and select **Save**. Save a blank amount or zero to remove the budget. Raising this month’s budget does not purchase extra plan allowance.

In [Settings → AI](#/settings?tab=ai), select **Usage details** next to this month’s cost estimate after signing in for work. Before signing in, select **Plan and usage**. If the trial is closed, select **View paid plans** to compare plans.

To use **Auto-switch by remaining quota**, enable quota notifications, select **Choose AIs**, pick at least two and save. If you keep your selection, turning notifications back on resumes automatic switching.

Settings → AI and Settings → Notifications share the same switch. If you turn on **Notify me about AI allowance depletion and recovery**, **AI quota left** appears in [AI Agents](#/claude) once readings arrive. For DayShirube AI, only the monthly allowance counts. When a reset is within 24 hours and there are enough readings, it predicts how much will be left at your current pace. Press the prediction to see the readings behind it.

In a new chat on your PC, press the AI’s name and choose **Auto-select AI**. Use **Preferred AI by task type** to say which AI is good at what, and **Usage policy** to set how much must be left before sending. **Save settings** sends nothing. Check the AI and permission shown, then press the **Send with …** button to start with that AI’s default model. If there’s no match, choose an AI yourself.

- **Change your plan**: book it with **Change plan, billing & cancellation** in [Settings → Account](#/settings?tab=account). It changes on the next renewal date. Booking costs nothing, and you can cancel it before then.
- **If you change to Cloud only**: DayShirube AI stops working, and extra allowance you bought doesn’t last any longer.
- **If a payment can’t be confirmed**: AI stops, including extra allowance you bought. It starts again by itself once the payment goes through.

## When Claude Code or Codex is out of date

**AI updates** in [Settings → AI](#/settings?tab=ai) lists each version and whether a newer one is out. **Update all** looks for new versions again and updates them together. To update just one, press **Update now** in its row. The bell also tells you when one is over a week old.

If it says **Open Claude to update** or similar, update it in that app. You can’t update while a chat with that AI is running.

## Choose and improve skills automatically

Skills are written instructions for AI. In [Settings → AI](#/settings?tab=ai), you can have the right one chosen for each request.

- **Choose automatically**: available when connected to DayShirube Cloud (uses your allowance). Otherwise, register your own OpenAI API key. Don’t paste the key into a chat.
- **Add a new skill**: when AI asks whether to make a skill, say yes. You can also get weekly ideas based on what you often ask for.
- **Check improvements**: they’re listed in AI Agents → Skills → **Improve skills**. If small fixes are adopted automatically, a risky change may go unnoticed. Turn that off to check everything yourself.

Generate a proposal to group related feedback by topic. Regenerate older drafts to group them. Expand a topic to read the original notes and see the edits.

- **Compare without applying** uses Claude Code to simulate three requests. Compare scores with no skill, the current version and the proposed edit. The trial does not publish anything or send messages.
- **Adopt** applies one passing proposal. Compare the remaining edits again against the updated instructions. For an instruction already in the skill, check the excerpt and choose **Mark as covered**.
- **Deferred** items can be resumed. Dismissing a proposal closes only its own notes.
- **Skill outcomes** shows rework before and after a change when usage records are available.

### Health check and automatic optimization

On your PC, open **Improve skills** and select **Health check and automatic optimization**. Inspect long instructions, repeated material, network references and executable files. The check runs locally without calling AI or running bundled scripts. Always check the source of an imported skill, even if there are no warnings.

- **Compare without applying** sends eligible instructions to Claude Code. It compares plans for three fictional requests with no skill, the current skill and the proposed edit. The character estimate covers the three requests. It does not measure cost or tokens.
- **Enable weekly automatic changes** for an eligible personal skill to collapse duplicate paragraphs or move conditional steps to a separate file after a passing comparison. Weeks without a candidate only require a local check. Editing the instructions manually pauses weekly runs. Stop weekly runs here or undo the change in history.
- **Estimate corrections from conversations** sends excerpts of future PC requests, replies and follow-ups to Claude Code. Estimates stay separate from your ratings. Requests marked private are excluded. Stop analysis before working with sensitive information.

Weekly changes and conversation analysis start off. Comparisons use up to six Claude Code calls per trial and analysis uses up to five calls per day.

### Undo a change to a skill

On your PC, open [Memory and history → Skill changes](#/ai-history?view=skills), choose a change, then press **Restore previous version** → **Confirm restore**.

- Green + lines were added. Red − lines were removed.
- You can go back through 20 changes you adopted or made yourself, and another 20 adopted automatically.
- You can’t undo a change if the skill was edited again afterwards, or if it was edited outside the app.

## See whether skills help

Answer **Rate skills (optional)** under a reply to see the difference before and after a change. Your work continues even if you don’t.

- **See results**: [Outcomes](#/toolbox?effects=1) on your PC shows how often each skill was used and how often the result needed fixing.
- **Answer later**: **Unrated** lists first the ones that need only a few more ratings.
- **When a difference is shown**: at least 10 ratings and a 50% response rate, both before and after the change.
- **How long it’s kept**: on this PC, details for 30 days and counts for 90. Stop with **Pause tracking**.

## Check what AI remembers

[Memory and history](#/ai-history) on your PC shows the decisions AI carries over and the operations you allowed.

- **Stop or change a decision**: press **Stop using** or **Replace**. Chats already open aren’t affected.
- **See where it came from**: press **Show original message**.
- **Operations**: **Actions and approvals** covers the last 30 days. Operations that didn’t go through an approval card aren’t listed.

## Develop DayShirube itself

In a chat on your PC, choose DayShirube’s own work folder and Claude Code or Codex. Only what AI changed is committed to the current branch automatically.

To work in a separate copy, choose **Auto-commits on its own branch** in a new chat.

![Auto-commits on its own branch, ticked](images/chat-development-branch.png)
