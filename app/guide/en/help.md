# Troubleshooting

First, just tell the chat what’s wrong. AI will look into it.

## Common questions

### Can AI carry out a new task it suggested?

On Today on your PC, accept a draft from **New task suggestions**. You can also open a previously accepted suggestion in **Preferences and history**. You can delegate it before adding it to your tasks.

Choose **Review request**, check the title and draft and optionally add a note. Avoid entering secrets. **Run once** uses one subscription request with the assistant that suggested the task. Checking for gaps in a new document uses a separate request. Once the task is queued, you can close the dialog and keep DayShirube running.

![AI prepares the survey and leaves distribution to you](images/work-execution.png)

AI produces text. For example, it can prepare a survey and flag distribution and collection for you. It never sends messages or marks tasks complete. Use **Copy output** to reuse the text. **Checked** clears the notice from Today and keeps the result in history.

Choose **Create a document** when reviewing the request. Select **File format** and enter a name under `data/docs` in your workspace. If you omit the extension, the selected format is used. Word (.docx) creates headings and paragraphs, Excel (.xlsx) creates a table, and PowerPoint (.pptx) creates slides from headings. Markdown and plain text are also available.

![Preview an Excel table before saving](images/work-office.png)

When creating a document, select up to five **Source documents (optional)**. For example, combine feedback in Word, ratings in Excel and a PowerPoint demo. In your note, ask for a single report on ratings and improvements for the product team. You can also leave the selection empty.

Choose **Find sources with AI** to have the AI suggest search terms and synonyms from the task title, draft and note. This uses one subscription request in addition to document creation. The AI receives no file names or document contents during the search.

![Find sources with AI in the source picker](images/work-source-search.png)

Your computer searches file names and text and shows the matching terms. It keeps your selections and checks suggested files up to five in total. Uncheck any you do not need or add others. Manual selection remains available if the search fails.

![Suggested files with matching terms](images/work-source-matches.png)

The search checks matching file names first, then recently modified files. It reads up to 50 files, including up to six PDFs or images. A notice appears if files were unreadable or the search reached a limit. Searching alone does not create or save a document.

![Reviewing Office sources and text recognized in a scanned PDF and an image](images/work-sources.png)

Choose **Review** and expand each document to see the text the AI will receive. The numbers follow selection order and are available in history. Each source can contain up to 8,000 characters. Embedded Office images and formula cells are excluded. The original files stay unchanged.

For new documents, **Automatically check for gaps before creating** is on by default. **Check and create** asks the AI to review the title, draft, note, output format and selected text. If it finds no gaps, creation starts automatically. The check and creation each use one subscription request. Clear the checkbox to skip the check.

If information is missing, creation pauses. The AI lists up to three gaps and explains why they matter. For example, a response rate needs both the response count and the number of people invited. Update the note or sources and choose **Check and create** again, or choose **Create despite gaps** to proceed with the information you have.

**Check for gaps with AI** runs only the check. Creating from the same preview with an unchanged note reuses that result. Creation does not start if the check fails or if you change the note or close the dialog during the check.

**Let AI add missing sources** is off by default. If enabled and evidence is missing, the AI receives text from up to three matching files in `data/docs`, including candidates it may reject. Use this only if those documents can be shared with the AI. Selection and reassessment use one additional subscription request together.

The AI appends relevant sources after your selections, up to five files total. It skips files you explicitly unchecked. **Check and create** continues if the gaps are resolved. Otherwise, it shows the remaining gaps and labels new sources **Added by AI**. **Check for gaps with AI** can also add sources but never starts creation. Reviewing a new selection turns automatic additions off again.

![Potential gaps and a suggested local source](images/work-source-gaps.png)

Your computer looks for up to two unselected sources per gap. With automatic additions off, candidate texts stay on your computer. Choose **Review suggested sources** and select any you want to add. If you already have five, remove one first. You can also enter missing facts in the note. Even if the AI finds no gaps, check the evidence before starting the run.

You can also select PDFs (up to 20 pages) and PNG or JPEG images, up to 10 MB each. Your computer reads the text layer of each PDF page and recognizes text in scans and images when there is no text layer. Only the extracted text goes to the AI. Photos and chart layouts are omitted. The text opens automatically for review. Check details such as amounts and dates.

Mac uses built-in tools. Other computers need Poppler for PDFs and Tesseract with language data for scans and images. If any page has no readable text, remove that source or provide the relevant text in a separate file.

If a source changes before execution, reselect it and review its contents. If it changes after generation, its number appears in the save preview. The result still reflects the earlier version.

Choose **Edit a file** to replace text in Word or PowerPoint, or text and numbers in Excel. Locations identify editable content. For example, S1.B2 is cell B2 on the first sheet. Formulas and images stay intact. AI receives the displayed text and locations, up to 8,000 characters. Avoid files containing secrets. Protected files, macros and external references are not supported.

![Before and after changes to a product demo survey](images/work-files.png)

Choose **Review changes** to check the destination and content, then **Save** or **Save changes**. A changed original cannot be overwritten. Saving an edited Office file under another name also requires the original version. You can keep the proposed text separately in Markdown. Use **Open document** to read a saved file or **Open in app** for Excel. **Save as a document** also works on earlier text results.

If AI needs more information, choose **Try again** to update your note. Requests expire after 15 minutes in the queue or 5 minutes in progress. Retries always require your confirmation. **Cancel request** stops queued work. Once processing starts, cancellation only discards the result.

### Why don’t I see reporting lines in People?

Edit the person who reports to a manager. Under **Direct managers (select all that apply)**, select one or more people and save. Each manager’s card now lists the person as a direct report. Change or clear the selection when the person moves teams. Job titles and project reporting contacts don’t create reporting lines.

Clear the project filter. In **Connections**, choose **Everyone’s network** and set **Shared records** to **Reporting lines**. Arrows point from managers to their direct reports.

**Group by department** draws a frame for each **Team** and counts the people currently shown. People without a team appear in a dashed frame. If nobody has a team, the frames are hidden. Arrows still connect people across departments.

![Jordan in Planning reports to Lee in Design and Robin in Planning (sample data)](images/people-managers.png)

### If I close a chat, does AI remember what we said yesterday?

It doesn’t remember the chat itself. Tasks, records and plans stay, and it reads those to continue. For anything important, say “record this.”

### I can’t check things off or drag them.

Edit mode is off. Press the pen at the top right, or **Edit off** at the bottom of the sidebar.

### How do I switch a pack’s tabs with the keyboard?

Move the blue frame to a tab with the arrow keys and press Enter. `Shift+←` and `Shift+→` switch to the tab on either side right away.

### It says “App update · Switches automatically after chats finish.”

An update has arrived. It switches over when running chats finish. Press **Details** to see the chats it is waiting for, and select one to open it. Confirming **Switch now** interrupts active chats.

### It says a new version of DayShirube is available.

Press **Install update**, then **Reload** once it’s checked off. The app is replaced after running chats finish.

On Windows, press **Open download page**, then download and open `DayShirube-Setup.exe`. Your schedule, notes and other data stay as they are.

**What’s new** tells you what changes. To update later, go to Settings → About the app.

### It says “Security update available.”

This version fixes a security problem. Press **Install update** (**Open download page** on Windows). Your schedule, notes and other data stay as they are.

If you installed with Git, press **Copy command**, paste it into a terminal and run it.

If you’re busy, press **Later**. You’ll be reminded in a day. **Update** at the bottom of the sidebar opens it at any time.

### Something’s wrong since the update. I want the previous version back.

On a Mac, use **Go back to the previous version** in Settings → About the app to go back one version. Your schedule, tasks and other data stay as they are.

If the app won’t open, you can go back from the screen that says DayShirube couldn’t be opened.

### I want to add a project.

Tell the chat “add a project called …”

### A regular meeting has changed.

Tell the chat something like “the Wednesday meeting now starts at 3 pm.”

### I want to go back to how it was.

Tell the chat “put … back to how it was yesterday.” Only that data goes back.

### I want to remove screens I don’t use.

Hide them with the slider icon at the bottom of the sidebar (Chat can’t be hidden). Turn off a pack’s screens with its switch in **My Packs**.

### A folder link doesn’t open.

Copy the path with the copy button beside it, then paste it into Finder or File Explorer.

### I use a work PC and want fewer connections to the internet.

Turn on “Hold back automatic connections” in [Settings → Network](#/settings?tab=network). DayShirube stops the connections it makes by itself, such as update checks. The setting is for this PC only.

- **What continues**　Services you connected, such as AI and calendars, and anything you use, such as maps or adding packs. When you ask an AI, your request and the files it reads are sent to that AI’s company.
- **Updates**　You are not told about new versions. Check in **About the app** from time to time.
- **Voice input**　The method that sends your voice to the browser’s maker is turned off. Set up accurate voice input to have speech recognized on your PC.
- **When voice input setup cannot reach the publisher**　Download the files listed under “Accurate voice input” in [Settings → AI](#/settings?tab=ai) on another PC, then choose them with “Add from files”.
- **A list for approval**　Copy “Where this PC connects” on the same page and paste it into a spreadsheet or a request form.

## Where your data is kept

| Place | What’s in it |
|---|---|
| Workspace (your data folder) | Tasks, schedule, notes, plans and your own rules. Kept **only on your PC** |
| The app | Screens and how they work. Updates replace it but never touch your data |

History is kept on your PC automatically. To be ready for a PC failure, tell the chat “I want to set up a backup somewhere else.”

## Version and changes

[Settings → About the app](#/settings?tab=about) shows the version, terms and licenses. **Release notes** lists what changed in each version.

To go through the first-time setup again, press **Getting started**.

## Usage statistics on this PC

Choose how usage is recorded under **Usage statistics on this PC** in [Settings → Developer](#/settings?tab=developer). General users take part only if they agree, and can’t take part while it says **Not connected**. **You** records the days you viewed and worked in the app on this PC only. **Development and testing** neither records nor sends anything.

Changing the type deletes data waiting to be sent and the records for You. Totals already sent don’t change.

## Plans and AI usage

[Settings → Plan and usage](#/settings?tab=usage) shows your current plan and any remaining trial or plan allowance. If you register your own API key, you can set a budget for this PC. Subscribers can review payment and cancellation options here.

## Still stuck?

**Contact support** in [Settings](#/settings?tab=support) is available for free. For questions sent before linking your account, check the guest history in the same workspace for replies.
