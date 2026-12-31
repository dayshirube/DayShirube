# Packs

Anything you add to DayShirube is called a **pack**. It contains screens and instructions for AI. There’s a calendar, a notebook, a bill splitter and more.

After setting up a new workspace, you can open **Browser** from the desktop sidebar.

```scene
{"title": "How packs work", "steps": [
  {"label": "Choose and add", "text": "Just press Add. For a set, press Get all", "go": "#/packs",
   "shot": "images/packs.png", "at": [8.4, 35.5, 6.2, 4.5]},
  {"label": "Leave the setup to AI", "text": "The first time you open one, Start with AI helps you get ready", "go": "#/packs",
   "chat": [["ai", "Let’s set up Work essentials. Who do you work with?"], ["me", "Alex and Sam"], ["ai", "I’ve added them to People."], ["card", ["Alex", "Sam"]]]},
  {"label": "Change the look", "text": "Choose a theme, or use Ask AI and describe the mood you want", "go": "#/settings?tab=look",
   "shot": "images/settings.png", "at": [28, 32.4, 61.2, 33]},
  {"label": "Make what’s missing", "text": "Say what you want, and AI makes a pack just for you", "go": "#/packs?tab=create",
   "chat": [["me", "I want a pack that tracks watering my house plants"], ["ai", "Let’s make it. What would you like to see?"], ["card", ["Plants to water today", "When each was last watered", "A photo of each plant"]]]}
]}
```

## Add and remove

After adding **Bookkeeping** (会計帳簿), open it under Records to review journal entries proposed by AI. If your workspace already has a local copy, DayShirube keeps using it.

Packs added to a catalog in the last two weeks also appear under **New packs** at the top of Discover. Press **Hide** when you are done, and the strip stays closed until a newer pack arrives.

Add the next three from Community packs under Discover.

**Token review** (トークンの見直し) shows what your AI use would cost and why it grew. **AI lab** (AI 研究室) shows how much of your own time AI work takes. Both read records on this computer; after adding one, ask AI from its screen to collect the numbers.

**Energy map** (エネルギーマップ) shows where energy comes from and where it goes, renewables by town, electricity around the world and wholesale prices, all from public data. After adding it, use the button on its screen to ask AI to download the data.

Choose one under Discover in [Packs](#/packs) and press **Add**. What you recorded stays even if you remove the pack.

| To do this | Do this |
|---|---|
| Add several at once | **Get all** on a set. You can turn off each pack inside it |
| Be shown how to use it | **Start with AI** the first time. Later, … → **Start guide** |
| Ask AI about a pack | The glowing orb at the bottom right of its screen |
| Pause it | Turn off its switch in **My Packs** |
| Stop using it | … → **Remove** in My Packs |
| Move from your own copy to the standard version | **Use standard version** on the pack’s card. Your records stay, and your copy is kept. If an older copy already occupies the backup location, the switch stops to preserve both copies. |
| Keep one after removing its set | … → **Keep on its own** on that pack |
| Add a file you were given (.zip) | **Add from a file** in My Packs |
| Subscribe to DayShirube AI or Cloud | **From your plan** at the bottom of My Packs |

![Packs. Rotating recommendations, filters by type and featured packs](images/packs.png)

![My Packs. How many you use, and a card with a picture, a switch and a … menu for each](images/packs-manage.png)

## Use other people’s packs safely

Before adding one, you see its permissions and everything it tells AI.

- **Red boxes**: risky lines, such as reading secrets or sending data out. You can’t add the pack until you’ve read and ticked them.
- **Packs found to have a problem**: when the catalog withdraws one, it stops by itself. Read the reason and remove it from the … menu.
- **Report a problem**: use … → **Report a problem**. You need a GitHub account, and what you write is public.

## Change the look (themes)

Choose a theme, brightness and text size in Appearance in [Settings](#/settings?tab=look). Or use **Ask AI** and describe the mood, and it makes one for you.

To make one yourself, press **Create from this theme** on one you like, change colors and shapes, then press **Save and use**. Anything you didn’t change keeps following updates to the original.

![Appearance in Settings. Make a new theme from the one you chose](images/settings.png)

## Change a screen to suit you

1. Press the glowing orb at the bottom right → … → **Change this screen for me**.
2. Write what you want and send it, for example “Show how many replies I’m waiting for at the top.”

Your changes are listed under **My customizations** in [Create](#/packs?tab=create). Turn them off with a switch. They stay when the app is updated.

- **Before it runs**: new customizations, and ones whose code changed, don’t run until you allow them. Reload the screen, then press **Review the code** at the top, check the lines that changed, and allow it. You aren’t asked when only colors or shapes change. While making several changes, you can choose **For one hour, run changes without asking**.
- **If there’s an error**: press **Ask AI to fix it** or **Stop** at the bottom of the screen.
- **If the screen won’t open**: add `?safe` to the end of the address (such as `http://localhost:8765/?safe`). Turn off the customization causing it, then press **Back to normal**.
- **If you edited the app’s own files**: updates put them back. **Ask AI to rebuild it** turns the change into a customization that stays.

## Remix a pack

Make your own version while keeping the original pack and its records.

1. In [My Packs](#/packs?tab=installed), choose … → **Remix**.
2. Name it, say what you want to change, then press **Create**.
3. Send the draft in the chat, and AI makes the changes.

For official packs without Remix, choose from … in [Create](#/packs?tab=create).

| Choose | What you can do |
|---|---|
| **Create a settings fork** | Change things like its name and the tab that opens first |
| **Create a personal code fork** | Change how it works (can’t be given to others) |

When the original is updated, … → **Apply upstream update** brings it in and keeps your changes. If it doesn’t work out, use **Switch to previous version**.

### When you and the original changed the same part

1. Compare **Original snapshot**, **Your version** and **Updated original**, and choose which to use. If unsure, press **Ask AI about this conflict**.
2. Press **Check selected resolutions**, read the differences, then press **Apply upstream update**.

## Make your own pack

Tell the chat **“I want to make a pack for …”** and AI makes it while asking what it’s for.

You can also start from an example in [Create](#/packs?tab=create), such as a household budget or a recipe book. Try a sample under **Make a pack** at the top of this screen. If it isn’t there, add the sample pack that shows how packs are made.

![Create. Start with AI or an example, your own packs and forks, and official packs you can remix](images/pack-create.png)

## Share it or publish it

To hand it over as a file, choose … → **Export to a file**. If you publish it, it appears under **Community packs** in Discover after a review.

1. In [Create](#/packs?tab=create), choose … → **Propose to everyone**. You need a GitHub account.
2. If you see **Fix these before proposing**, press **Ask AI to fix it**.
3. Under **Remixes by others**, choose whether others may publish versions they’ve changed.
4. Check the version, permissions, where it connects and the files to send, then press **Propose**.

You can follow the review on GitHub. For a new version, raise the version number and propose it again. For themes and settings forks, check the contents with **Prepare for distribution**.

## See versions and forks

Core developers can ask desktop chat for a bundled pack review card. Open **Changes and findings** to see each pack’s changes and blockers, or **Report details** for rehearsal results. Review and hold buttons add a draft to your message. They do not send it, approve a release or publish anything.

Choose **Draft AI review request** and send the draft. The current chat resumes verified work for the same report and examines priority findings in batches of up to 15. Open **Your decision** to see common questions across packs. Expand a question for the evidence from each pack. Other findings appear individually. Items under **Unchanged media (not reviewed)** still need inspection. You can ask the chat to include them. An explanation never replaces a required check or your approval.

In **Create**, press a pack’s name for its **Version history** and **Forks**. Press a point for details, or to add that version.

| Label | What you can do |
|---|---|
| Fork and share allowed | Change it and give it to others (not code forks) |
| Personal forks only | Change it for yourself, but not give it to others |

## Discuss and try other people’s tips

In **Discussions & tips** in [Packs](#/packs) on your PC, write down what’s hard to use and share tips with people you work with. At first it’s kept only on your PC.

- **Talk with others**: press **Local only**, choose a shared folder, then **Create group** or **Join an existing group**.
- **Borrow settings**: on a reply, press **Compare settings** → **Try 1 change** → **Use these settings**. **Undo** takes it back.
- **Check a fixed version**: try it, then press **Worked** or **Still stuck**. The author records what was done from the **Feedback inbox**.

> Anyone who can read the shared folder sees your posts, and anyone who can edit it can change them. Use it only with people you trust, and don’t write personal information. Withdrawing a post doesn’t remove it from files already saved.

## Explore the whole network

In [People](#/people), open **Connections** and choose **Everyone’s network**. The diagram includes everyone matching your filters. A line connects two people who share a record. In the default **Person** view, gray avatars have no shared records under the current filters.

Set **Color by** to **Organization / location** or **Team** to give members of the same group a shared color. Gray now means unassigned. A dashed ring marks someone with no shared records. Select a group in the legend to highlight its members, then select it again to clear the highlight. Counts include only people on the current diagram. Both maps use the same color setting, which this browser remembers.

![Nine people, twelve connected pairs and one person with no shared records](images/people-network.png)

Select a person to highlight their connections. The number next to each name below the diagram counts shared records. Select a line or a linked name to see those records in **One person**. For larger groups, use **+** to zoom in or choose a name from **People**.

## Create documents from your material

Ask in a chat for a report, a proposal or a set of instructions. With notes, Excel files or tasks as material, the AI goes all the way to a Word file.

> Write a proposal for the department heads from this meeting note and the cost estimate in Excel

- **Check the numbers**: select a number with a dotted underline to open its source at the matching words. **Where the numbers come from**, above the title, lists them all and shows how many need a look. The check covers whether the number and the words exist, so read the text yourself for overstatements.
- **Hand it over in Word**: choose **Word** from the export icon. The file has a cover, a table of contents, page numbers and tidy tables. To fill in the page numbers of the contents, right-click the contents in Word and choose **Update Field**.
- **Make Excel files**: ask “Make an estimate in Excel from these conditions” and you get a table with live formulas. Change the period or a price, and the amounts change too.
- **Look at Excel files**: each sheet is shown on the screen. Yellow cells are inputs, and a blue corner marks a formula. Select one to see what it is calculated from.
- **Change Excel files**: ask “Make the period six months” in a chat, and everything that depends on it changes too. To edit it yourself, use **Open in app**.
- **Connect a document to Excel**: ask “Write a proposal connected to this Excel file”, and the document tells you when the numbers in Excel have changed. **Update the document from Excel** changes them all at once. Only the numbers change, so read the headings and conclusions again, or choose **Ask AI to review the wording**.

## Open documents from a task

On desktop, the Document creation pack shows up to three **Related documents** in task details. Each title includes a reason, such as a work link, resume note, next action or progress log. Use **Show more** for the rest.

![Related documents in task details](images/task-documents.png)

- **Pin** keeps a document at the top. To undo **Hide**, expand the hidden list and choose **Show again**.
- In the document viewer, **Related tasks** takes you back to tasks, including completed ones.
- Documents opened from the task or its chat appear in the history. Documents reported as created by its chat appear as outputs. Only documents listed in registered folders appear.
- Pins, hidden items, history and output associations are saved in your workspace and available in other browsers using it. Viewing related documents or tasks in your previous browser transfers matching records. Entries for documents outside the current catalog stay in that browser. Original files stay in place.

**Suggested documents** shows up to three items from the same project based on terms shared with the task title or next action and use in similar tasks. Open a suggestion or choose **Pin** to add it to related documents. **Hide** removes it for this task. The section only appears when there are suggestions.

![Suggestions based on shared terms and previous use](images/task-recommendations.png)

When there are fewer than three suggestions, DayShirube also looks for words from the task title in documents from the same project. Extra suggestions appear below the original ones with a **Text match** excerpt. The search runs on your device.

![A suggestion with a matching excerpt](images/task-body-match.png)

## Make and present slides

Tell the chat at the bottom right the topic, audience, purpose and length.

> Make slides for a department meeting, to get a trial budget approved for our new service. I have 10 minutes. Use my notes "Current state" and "Cost estimate".

With material (files, notes or tasks), the AI goes all the way to the export. Without it, the AI shows an outline first.

- **Change something**: select it, press **Ask AI**, and write something like “Make this heading shorter.”
- **Edit it yourself**: press **Edit** and double-click the text. It’s saved automatically.
- **Check the numbers**: under **Where the numbers come from** on the right, select a source to open it at the original words. If something says **Check**, select **Ask AI to check**. This confirms that the words and numbers exist, so read the source yourself to see whether the slide overstates it.
- **Go back**: use **Undo**, or **Restore earlier version** above the slide (up to 20 for each slide).
- **Reorder**: drag in the list on the left.
- **Present**: press **▶**. Use **Present from here** to start partway, and Esc to finish.
- **Export**: ask for a .pptx from the arrow to the left of **▶**. If a slide says **Approximate preview**, export it to see the final result.

### Keys for editing

On Windows, use Ctrl instead of ⌘ and Alt instead of Option.

| Key | What it does |
|---|---|
| Shift + click | Select several (⌘ + A selects all) |
| Arrow keys | Move a little |
| ⌘ + G / ⌘ + Shift + G | Group / ungroup |
| ⌘ + D | Duplicate |
| ⌘ + C / ⌘ + V | Copy / paste, with other apps too (up to 3,000 characters of text) |
| Option while dragging | Don’t snap to guides |
| Option + click | Select something underneath |

Line up edges and spacing with **Align**. Cut a photo down with **Crop**, and bring it all back later with **Full photo**.

## Keep your passwords

Put them in the Passwords pack, then copy an ID or password with one press. They’re encrypted and never given to AI.

Use **Connection PIN** for a named device. Verify your identity to copy the PIN. It stays out of login suggestions and breach checks. When copying selected secrets from Notes, check the option to treat them as PINs. Originals stay in Notes. Ordinary note text is never imported.

In Dev on Mac, generated passwords filled in Chrome can be encrypted as pending. Choose **Confirm success** once the site accepts the change or **Discard candidate** to keep the old login. The backup date records when export started on this device. Check the destination for the file.

Open **Password checkup**, filter the entries, then select **Change one by one**. Select **Prepare a new password** to enter or generate a password. Change it on the site first. Check **I changed it on the site**, then select **Save and continue** to update the vault.

Choose **Open password settings** for a supported Google, personal Microsoft, GitHub, X, Netflix or Spotify login. Check the destination and the signed-in account before changing the password. You can also use the saved login page.

With the Chrome extension connected to Dev on Mac, select **Open password settings in Chrome** or **Open in Chrome** for other sites. On the site's password change page, click the extension key and select **Choose or add in Dev**. Confirm the site and account in Dev, then fill the new password and confirmation fields. After the site confirms the change, return to Dev and select **Save and continue**.

After you select **Choose or add in Dev**, the extension shows its progress and the result. If Dev does not open and you see **!**, reopen the extension in the same tab to see why.

Chrome extension 0.6.1 shows a green check in Dev when it detects a password change confirmation in a heading, temporary notification or dialog. It recognizes common phrases in 10 languages. Verify the result, then select **Save and continue** to update the vault. If no check appears, confirm the change manually when you save.

Select **Do later** to revisit an entry at the end. After **Pause**, choose **Resume changes** in **Password checkup**. Locking clears progress and unsaved input. Changes already saved stay in the vault.

If several entries share a password, the number is shown above the list. Press **Show reused only** to group entries with the same number. Change the password on each site first, then update the entry.

**History** on an entry lets you copy, restore or delete up to 10 earlier passwords. **Restore** changes only the vault, not the password on the site.

> **If you forget your passphrase, no one can open the vault.** Write it down and keep it somewhere safe. To be ready for a PC failure, also keep the file from … → **Export backup** somewhere else.

In the Windows app, choose … → **How to open** and enter your passphrase to enable Windows Hello. Use your passphrase again after 14 days or if you cancel verification. Press the key on an HTTPS page in the web panel to add or select a login for that site. Submit the form yourself.

In the Mac app, you can also do the following. The Dev items need the development version of the app and its Chrome extension, whose buttons are partly in Japanese for now.

| To do this | Do this |
|---|---|
| Open with Touch ID | … → **How to open** |
| Fill in a web page | Open the sign-in page in the right panel and press the key |
| Make a new password | **Generate** from the key → **Fill in**. Once the site accepts it, save or update the entry |
| Save from a web page | Sign in from the right panel and save when asked |
| Use it in another app | Select the field and press **⇧⌘Space**. Choose in the small window and press Return |
| Show a key in Chrome fields (Dev) | Press the key in the toolbar, turn on showing the key in this site’s password fields, and allow it. A blue key appears when you select a password field. Turn it off in the same place |
| Be asked to save when signing in with Chrome (Dev) | Allow the key in fields, then turn on suggestions to save at sign-in. Before the form is sent, choose to save, then approve it in Dev. Press × or Esc to skip |
| Update a saved password from Chrome (Dev) | Choose or type the ID for the same site and save. You’re asked when exactly one entry matches and its value differs. **Update password** keeps the old value in the history. **Cancel** skips it |
| Use it in Chrome (Dev) | Press the extension’s key and choose or add an entry in Dev. You can also save a password you’ve already typed |

## Research public information with AI

Open **AI research** from a new tab in Browser, or from **Ask about pages → More actions**. Enter a topic, choose an overview, a comparison or recent changes, then press **Start research**. It uses your Codex or Claude Code allowance. Don’t put secrets or personal information in the topic.

You can close the screen while it works. Press a source in the result to open the page. After adding it to your research note with **Add to research note**, choose a task and save the work set. Press an open question to make it the next topic, check it, then press **Start research** again.

Switch a result between **Comparison table** and **Report**. It also works for results opened from **Research history**. Neither uses more AI.

- The table lines up prices, numbers of people and so on for each subject. Copy it into a spreadsheet, or save it with **Save as CSV**.
- The report starts with the conclusion in a green box, then numbered sections with tables, evidence, what to check next and sources. You can copy or save it as Markdown.
- Press a number in the table to open its source. Missing information is marked “Not checked”. Older results with nothing to compare are listed by source.
- The report includes up to two charts to suit the numbers. A monthly trend with three or more points becomes a line chart. Shares from one source that add up to 100% become a pie chart. Ordinary comparisons use horizontal bars.
- To compare several trends, ask for example “Compare the revenue of Company A and Company B over the last four quarters.” When the values share the same dates and units, one chart shows up to five lines on the same scale. Line colors, line styles and marker shapes tell them apart.
- Values that disagree between sources, or are given as a range, stay in the table. The evidence diagram links sources to key points with arrows, and pressing a source opens its page. Charts and diagrams also go into Word and PDF files.
- In **Comparison table** or **Report**, **Save as Excel** puts the comparison table and the evidence on two separate sheets. If any values can be charted, bar, line or pie charts appear below the table. Change a value in the table in Excel and the chart changes too. The original conclusion and sources stay the same.
- In **Comparison table** or **Report**, **Save as PowerPoint** turns the comparison table, charts and sources into slides. A report also includes the conclusion, evidence and what to check next. To change chart values, select the chart in PowerPoint and edit its data. The table and conclusion on other slides don’t update by themselves.
- **Save as Word** gives a .docx with tables you can edit, and **Save as PDF** an A4 PDF. Both keep the source links. PDF needs Edge, Chrome or Chromium on your PC.
- **Save to notes** makes a new note from the table or report shown. The note stays even if you delete the research history.

## Pick up research in the browser

When you open the left sidebar, the browser fits alongside it. Select **✦** in the browser toolbar to ask AI about the screen.

With work integration on, type two or more characters in a new Web tab to see matching tasks, chats, notes and documents alongside bookmarks and history. The button on the right shows what Enter will do. Queries containing a task number like PROJ-123 search locally unless you explicitly choose **Search the Web**. Use **•••** to switch work integration on or off. **Research with AI** prepares a topic. Choose local search for private terms.

Open **Ask about pages** and select pages. Use the controls at the bottom to summarize, compare or explain selected text. **More actions** offers task suggestions and an assessment of the impact on your work. Selecting a task keeps your manual page selection. Paste an excerpt if the selection is unavailable. Review the question and excerpts, remove sensitive details, then send them to the selected AI. This uses your AI allowance. It does not search the Web or create tasks.

Choose **Add to notes** and save the work set to keep an answer. Include the current tab to resume there. Use **Ask AI** to revisit an open question or **Mark as checked** to move it out of the open list. Save again to keep your changes.

The lake on a new tab follows your device’s calendar and clock. You’ll see cherry blossoms from March to May, summer clouds from June to August, autumn leaves from September to November and snow from December to February. By default, morning starts at 5 am, daytime at 11 am, evening at 4 pm and night at 7 pm. No location access is needed.

Open **••• → Background weather → Live weather** and choose a nearby airport under **Station**. Pick one of 49 airports in Japan, or choose **Other (ICAO code)**, enter a four-letter airport code and select **Apply**. Choose **Use my location (Japan)** and allow location access to find the nearest supported airport within 150 km. You can still select one manually if location access is unavailable. DayShirube selects the airport on your device, discards your coordinates and sends the airport code to NOAA.

The lower left of the lake shows the station, weather, temperature (°C), humidity (%) and observation time in your device’s time zone. Relative humidity is estimated from the air temperature and dew point. Missing readings are omitted. If the sky condition is unknown, the background switches to Auto and available readings stay visible. While the new tab is visible, it checks for an update about every 15 minutes. If no report from the past two hours is available, the scene switches to Auto and retries in about five minutes.

With **Live weather**, the lake shows estimated sunrise and sunset at the selected airport in your device’s time zone. Morning starts at sunrise, daytime normally follows three hours later, evening begins 90 minutes before sunset and night starts at sunset. The sun rises and falls in the scene. Short days have shorter mornings and evenings. Without airport coordinates, the default schedule applies.

Select the weather at the lower left of the lake to open the **Weekly forecast** for seven days starting today. Only opening the forecast sends the selected airport’s coordinates to MET Norway. Days use your device’s time zone. The summary prioritizes precipitation and shows the low and high among the available forecast temperatures. Today covers the remaining hours. Select a date to see the weather and temperature at the available one- or six-hour intervals. For the 49 airports in Japan, DayShirube requests regional precipitation chances from the Japan Meteorological Agency. When a daily value is unavailable, the day shows the highest chance among the remaining six-hour periods. Each hourly row shows the chance for the indicated period. A dash means no data.

The moon follows the lunar cycle at night. It disappears near the new moon and in rainy or cloudy weather.

To stop fetching observations, choose **Auto**, Clear, Cloudy, Rain, Fog or Snow. **Auto** uses your device’s date and time. Fog can appear in the morning or on autumn evenings. Rain is more frequent in June, and snow falls in winter.

Raindrops make ripples on the lake, and fog drifts between the hills. A sailboat rocks gently and reflections shimmer on the water. In clear weather, birds fly by during the day and stars twinkle at night. You may spot a shooting star. Petals drift down in spring and leaves fall in autumn. Turn on Reduce Motion on your device to keep the scene still.

When rain gives way to clear skies during daylight, a rainbow appears opposite the sun for 20 minutes. With **Live weather**, it appears when a rainy report is followed by a clear report at the same airport within an hour. The rainbow is a visual effect. To preview it, switch **Background weather** from **Rain** to **Clear** during the day.

Icons appear for sites you use often and for open tabs. If an icon can’t be found, a site you use often shows its first letter.

Pages opened in Browser on your PC can be kept with each task.

1. Press **Open work set** in a task’s details to open its links. Under Work, you can also search your own documents and notes and add them to the set.
2. Choose the pages to keep, write research notes one line at a time, then press **Save work set**. Questions ending in “?” are shown first when you come back.
3. Come back from **Resume work** under +, or from the current block on Today. Work sets are kept in the same browser on the same device.
4. Under **Ask about pages → More actions → Chat draft**, ask for a summary, comparison, analysis, document or a tidy-up of your research. Comparing needs two or more pages. The text, URLs, task name and research notes go into a chat draft. Check it before sending. You can also choose **Share URLs only**.

Drag tabs to reorder them. From **•••**, reopen a closed tab or stop tabs from being restored next time. A restored tab with a clock loads when you select it.

Add sites you use often with **Add**, and put some first with **Choose sites to pin**. You can also group sites in a folder on the bar, and open the folder to edit or remove it.

## Read Daily Trends

Say what interests you, and four articles arrive: work, interests, the world and something off the beaten path. The first is a longer read, and the other three are short. Start by asking AI for the first issue in Resources → Daily Trends. You need an AI that can search the web, and Node.js.

On desktop, review and send requests for a new issue or questions about an article in the small chat at the bottom right.

**Dig deeper** lets you ask about an article, and **What changed** shows how things differ from earlier articles.

## See cloud costs and status

Cloud Operations shows Azure costs, setup, status and errors for each environment. It never changes your cloud settings.

Try it with **See a sample**. For your own environment, press **Register in chat** on a PC signed in with the Azure CLI.

- **Overview**: see when errors and deployments coincide.
- **Setup**: see what is affected if something stops.
- **Costs**: see the estimate for the end of the month and the difference from your budget.

## Start a security check

It collects weak points in public components and code, so you can decide what to fix first. Open **Security Check** under Work, press **Add a project**, then choose folders or scan results under **Scan**.

- **Connect to GitHub**: under **Overview**, enter the repository URL and press **Connect GitHub**. It needs Dependabot alerts turned on and read access from the GitHub CLI on this PC. You can also add CodeQL.
- **See the order**: critical and high CodeQL findings are sorted from P0 (first) to P3.
- **Record a plan**: open a row under **Findings** and press **Record a plan**. It applies to all findings of the same kind.
- **Fix it**: open a finding to send a question or a task suggestion to the chat.

Even with no findings, some parts may not have been checked. Disconnecting doesn’t delete your records.

## Use development steps in any folder

Add Developer tools, and you can ask for these in any code folder. It adds no screens.

- “Commit only this time’s changes”
- “Squash-merge #123 and clean up”
- “Deploy to dev and check that it works”
- “Find rough spots in the app’s UI”

If you have a skill of your own with the same name, yours is used. The Windows app doesn’t add these to other folders.
