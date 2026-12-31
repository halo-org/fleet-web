# Fleet Web

A small browser UI for Fleet. Plain JavaScript and CSS, with a Node server for static files and an API proxy. No framework, bundler, CDN, or build step. The two runtime dependencies are `marked` and `dompurify`, for rendering and sanitizing Markdown.

The layout takes inspiration from [T3 Code](https://t3.codes/): a quiet sidebar, a focused conversation, and a persistent composer. It follows the device's light or dark appearance. On small screens the sidebar is a drawer, and dialogs and menus are sheets along the bottom edge.

## Run

Requires Node.js 22 or later and a running Fleet backend.

```sh
npm ci
npm start
```

Open **http://127.0.0.1:3000**. API requests are proxied to **http://127.0.0.1:1337**. Providers, roles and their parameters come from the backend. Backends that manage plugins at runtime can also have providers added under **Providers**.

To use different ports:

```sh
PORT=3001 FLEET_API_URL=http://127.0.0.1:1338 npm start
```

`HOST` defaults to `127.0.0.1`. Use `HOST=0.0.0.0` to make the UI reachable from another device on your network. The UI shows a sign-in page for the token set in the backend's `FLEET_ADMIN_TOKEN` and stores the session in an HttpOnly cookie. HTTPS is needed for installation, offline caching, and clipboard support when accessed through a non-localhost address.

## Providers

**Providers**, under **Settings**, lists the providers grouped under the plugin they use, by name, with plugins in use first. Each provider shows whether it failed to load, needs a sign-in or asks for more access, with a colored dot, or who it is signed in as. Selecting one opens its page, with Fleet's load error, its sign-in connections, its configuration and the access it was granted. Configuration values are shown as text, lists and named rows. Only values nested too deep to lay out are shown as JSON. Backends without `GET /plugins` show the same list and pages, read-only.

When Fleet offers `GET /plugins`, each plugin's name opens its page, and **+** beside it adds a provider of that plugin. A provider's page has **Edit** and **Delete provider**. The config form uses the plugin's schema with the same controls as role parameters, or a JSON field when the plugin has none. A value that may also be null has the control of its type. A switch left unset shows its default, which is off when the schema gives none. Its empty field shows the schema's default, and emptying a saved value saves null. A list of text or numbers is written one to a line. Reset, it is not set and left out. Emptied, it is saved as an empty list. The field says which. An object that takes only the properties its schema names has a field for each, a list of such objects has an entry of fields for each with **Add** and a remove button, and such objects by name have a name on each entry. A saved value that was not edited is sent as it was. Fields the schema requires say so and are asked for before the review. Only values with no schema to lay them out, or saved values these fields could not show unchanged, keep a JSON field. Forms list their settings as rows, each with its label and description on the left and its control on the right, or below them on a phone. Each form's error and actions stay in view at its end. Secret fields start empty, and leaving them empty keeps the saved value. **Remove saved value** beside a secret removes it instead. **Review access** asks Fleet what the config needs and lists it in plain words, marking running any program, writing roles or skills and managing plugins and providers as high risk. Directories for mounts and workspace providers are chosen there, and **Edit as JSON** holds the exact capabilities that will be granted. Editing also lists the access added and removed. Deleting a provider deletes its saved sign-ins. A new provider opens on its page, ready to sign in.

For a **Provider workspace**, choose a configured backend at **Review access**. The selector uses `GET /workspaces` and its `fleet.schema` for configuration, including multiline scripts. **Other…** takes a concrete name and JSON. This grants the model and its workers command and file access, including credentials in shared environments. It is separate from **Workspaces from**, which lets tools follow the role. A saved provider keeps its workspace through edits and upgrades. Deleting it releases the workspace and can delete its files.

A plugin's page shows whether it is bundled or installed, why it failed to load, its providers, its address, SHA-256 and the interfaces it imports. **Add plugin** at the end of the list checks the component at an HTTP(S) or `oci://` address, shows its SHA-256 and the interfaces it imports, and installs that component. **Upgrade** on an installed plugin's page shows the new hash, the changed imports and how each provider's needs change. A provider's access changes only when **Update this provider's access** is checked, and keeps its chosen directories and workspace providers. Installed plugins that no provider uses, and installed plugins shadowed by a bundled one, have **Remove plugin**.

Each page has its own address, so the back button leaves forms and returns to the page they came from. A form is discarded when you leave it. Sign-ins in progress continue on other pages, and lists refresh without clearing text being typed.

## Skills

**Skills**, under **Settings**, lists the skills stored in Fleet with their descriptions. It shows only when Fleet has `GET /skills`, from Fleet #76. A skill's page shows its description, the instructions in its `SKILL.md` as Markdown without the frontmatter, and its other files with their sizes. A file opens on a page of its own: UTF-8 as text, PNG, JPEG, GIF and WebP images as images, and other files by their size alone.

**Edit** opens a skill's `SKILL.md`, or the text file on screen, as plain text. Fleet checks each file as it is saved, and its message says why it refused one. If the skill changed since it was loaded, the text is kept and saving again replaces the file. **New skill** asks for a name, then opens a `SKILL.md` with frontmatter to fill in. **Upload files** adds or replaces files at the paths given, which start as their names. **New file** adds an empty file at a path that is not in use and opens it. Files other than `SKILL.md` have **Delete file**, and skills have **Delete skill**, each after confirmation. A form is discarded when you leave it. Fleet does not return the version a write gives a skill, so files are written one at a time, each at the version read before it. A write whose result is uncertain is repeated as it was.

**Import from zip** creates a skill from a zip archive with its files at the top level or in a single folder, leaving out macOS's `__MACOSX` folder. The archive is read in the browser. Its entries may be stored or deflated and are checked against their CRC-32. Encrypted and ZIP64 archives, names that are not UTF-8 and skills beyond Fleet's limits are refused before anything is written. The skill's name comes from the `name` line of the `SKILL.md` frontmatter. `SKILL.md` is written first, so an existing skill of that name is left as it is. If a file fails, the files before it stay in the new skill and the error names them.

## Usage

**Usage**, under **Settings**, shows the tokens Fleet recorded. It shows only when Fleet has `GET /usage`, from Fleet #81. **Day** is the last 24 hours by hour, **Week** and **Month** the last 7 and 30 days by day, and **Year** the last 12 months by month, each ending with the hour, day or month in progress. Days and months follow the device's time zone. A day across a daylight saving change has 23 or 25 hours, and Fleet is asked for the days on each side of the change at their own offset from UTC. Months are totalled from days in the browser.

The page shows the period's tokens, with its input, output and calls. Calls count the responses, refusals with reported usage and compactions Fleet stored, not requests to providers. A stacked bar chart shows tokens over the period by model or by role. With more than six, the five largest are shown and the rest are folded into Other. Pointing at a bar, focusing it or touching it shows its time and figures, and sliding a finger across the chart or pressing the arrow keys moves between bars. Hours, days and months without usage are gaps. Under the chart, the models or roles are listed by tokens, with their share of the period, in the chart's colors. A model is named by its ID, and by its provider too when two providers have a model of that ID. Choosing one shows only its usage, with the roles that used that model or the models that role used. Its name beside the period clears it. **Cache** is the share of input read from cache, with each bar's share beneath, and **Compaction** the share of tokens spent compacting context. While the app is open, the page keeps its period and choices, and a model or role keeps its color unless a larger one already has it.

Usage is read when the page opens, when the period changes and with **Refresh**, with one request for the period, or one for each side of a daylight saving change. Fleet has no usage from before it started recording it, so earlier periods are empty.

## Sign-in

A provider's page shows its connections. Fleet runs the OAuth exchange and stores the tokens; the browser only carries the provider's redirect back to Fleet.

When the UI is open at `http://127.0.0.1` and the provider accepts its port, the sign-in page redirects to this UI, which passes the result to Fleet and tries to close the window. This also works when Fleet runs on another machine and you reach the UI through an SSH tunnel, for example `ssh -L 3000:127.0.0.1:3000 server`. Otherwise Fleet listens at the provider's registered address itself, which only a browser on the Fleet machine can reach. In either case, if the sign-in page ends on an address that doesn't load, paste that address on the provider's page. Opening the UI as `localhost` instead of `127.0.0.1` uses Fleet's own listener or the paste form.

Some services name a protected resource, and Fleet discovers their sign-in server when a sign-in starts. The page then names the server and the service, and **Open sign-in page** continues there. A service that publishes no sign-in shows “No sign-in offered.” These sign-ins can return to Fleet itself instead of a loopback address, and the paste form is offered only for sign-ins that return to a loopback address. Fleet Web proxies `/api/*` to Fleet, so set Fleet's `public_url` to this UI's public address plus `/api`, for example `https://fleet.example.com/api`.

When a service asks for more access than its sign-in granted, the connection says so and offers to sign in again, with **Grant access** when it has one sign-in method. The current sign-in stays in place, so there is no need to sign out first.

## Included

- The sidebar lists the agents ready for you: pinned agents, a line, then the rest. Once every agent has loaded, an empty list with nothing pinned says “Nothing waiting for you”, or “No agents yet” when there are no agents, settled ones included. Each agent shows its title and how long it has been in its state, or how long until it wakes, over a dot for its state and its role. Agents that need nothing from you stay out of the way behind **Working**, **Snoozed** and **Settled** at the foot of the sidebar, the first two with counts. Choosing one lists its agents in place of the ready ones and marks it as chosen. Choosing it again returns to the ready agents. The three stay where they are, so nothing moves when one is chosen. Each visit starts with the ready agents. Settled agents load when they are first listed.
- A new agent starts from the role's title, which opens the role list, with the role's parameters and the composer below it. On larger screens these sit together in the middle of the view, and the composer moves to the bottom edge once the conversation opens.
- The top of the sidebar has the hide-sidebar and new-agent buttons. The docked sidebar can also be hidden with Ctrl or ⌘ B. While it is hidden, both buttons are in the header instead. The choice is kept across visits.
- Pinned agents stay at the top of the sidebar while they work, in the order they were pinned. Pins are stored by Fleet. A snoozed pin returns to the top when it wakes. Settling an agent unpins it. Settling or snoozing an open Ready agent, even a pinned one, opens the next unpinned Ready agent or the new-agent page if none remain. Changing a Snoozed or Settled agent's status leaves it open.
- Searchable roles and parameter controls generated from their schemas.
- A role view under **Roles** in **Settings**, also reached from the role title in the composer, or at the bottom of a subagent's conversation. It lists every role, including hidden ones. A role's page shows its model, tools, toolkits, workspace, parameters, compaction and system prompt, and can start a new agent with that role. The system prompt is shown as Markdown, with lines wrapped by hand joined into their paragraphs and tags such as `<instructions>` shown as written, and **Copy system prompt** copies it as written. Settings are listed by name, and a parameter says in words what it accepts, such as “Whole number, 1 to 20”. A schema with rules that have no such words is listed in full. A tool or toolkit is listed by its alias alone. One the role hides from the model is marked **Hidden**. Opening it shows its description, then the provider's tool or toolkit it stands for, the tool's title when that says more than the alias, and its configuration, in one column of labels. An opened toolkit lists its tools by alias, each with its title or the first line of its description, and the tool's name when the alias differs. Each provider's tools are fetched once per visit, when one of its rows is first opened. Opening a role that does not exist, or its editor, offers **New role** instead of **Edit** or **Retry**.
- A role editor for creating and updating roles, with a field for each setting. Tools, toolkits and parameters are entries by alias or name, with **Add** and a remove button. The workspace uses the same backend fields as provider setup, with an optional shared ID and **Other…** for resolvers or custom names. Model, tool and toolkit configuration and parameter schemas stay JSON. **Edit as JSON** shows model, tools, toolkits, workspace, parameters and compaction as one JSON object instead, and **Edit as fields** returns. Each is left only once the other can show what it holds, so nothing typed is dropped. A draft keeps the settings as they last were complete. A parameter's target keeps the tool or toolkit it names only when it sets one. Drafts are kept in the browser until saved or cancelled. If another client changes the role while you edit, your draft is kept and saving again replaces the current version. **Delete role** in the editor asks for confirmation. If another client changed the role since it was loaded, it is deleted only after you confirm again. Agents using a deleted role stall on their next turn. To recover one, recreate the role and resume the agent.
- Tap **Send** to send a message, steering the current turn when the agent is working. Hold or right-click **Send** for delivery options, or focus it and press ↑ or Shift F10. While the agent works, **Queue** or Alt Enter saves the message for the next turn. Steering messages appear in the conversation right away. Queued messages stack as single lines above the composer in delivery order. The send button becomes interrupt while a turn or synchronous tool call is running and the composer is empty. Interrupting stops the turn and leaves async tool calls running.
- On agents with a stash, choose **Stash** from the delivery options to keep a draft on Fleet without sending it. The bookmark and count beside the role open the stash, newest first. They appear only when it has messages. Choose **Send now** while idle, or **Queue** or **Steer** while working. Your current draft stays put. A queued client message can also move to the stash, but a steering message or one from a tool cannot. New agents and subagents have no stash controls. Fleet Web checks `GET /agents/{id}/stash` when opening a conversation. A 404 or 405 leaves the usual delivery options available without Stash.
- Open a queued or stashed message to read it, preview media, **Edit** or **Remove** it. Edit text and attachments in the composer. **Save** or **Cancel** restores the previous draft with its attachments. Enter saves where it normally sends, and Escape cancels. A queued message that starts its turn first leaves the edit and appears as sent. If a stashed message disappears during editing, **Save copy** keeps the edit as a new stashed message. Edits and their uploads survive switching conversations in this tab, not reloading the page. An uncertain change offers **Retry** with the same request key. A transfer also keeps its new destination ID on retry.
- Reorder queued messages with the up and down buttons, by dragging the handle or with Alt and an arrow key. Changing queued messages requires Fleet #95. With an earlier Fleet, a change reports an error and the queue stays as it was. A subagent's queued messages open, but can't be changed.
- Messages sent by the agent's own tool calls (`origin.type` is `tool_call`), such as monitor updates, appear only in Trace. The agent's replies still appear in chat. Trace shows the full queue with a dot beside each background message and the usual controls. Switching to chat hides an unfinished background message edit. Return to Trace to finish it. Once the agent receives the message, its Trace row leads to the call that sent it. Pending steering messages from tools also appear only in Trace. Client messages and messages without an origin (before Fleet #91) appear in both views.
- Moving a message in chat stops just past the last visible message it crosses. Moving to the bottom leaves any trailing background messages behind it. Use Trace to place a message anywhere in the full queue.
- Live replies, resumable state updates, and older history loading.
- Async tool calls can outlive their turn. Once the turn ends, chat shows only a quiet “Running in background” line while they run. Trace lists them at its end, including calls older than the loaded history, with arguments, how many subagents each has created, and a link to the original call. Calls leave the list when Fleet reports them resolved. **Stop background work** at the end of the status menu interrupts them along with any running turn. Choosing what an interrupt stops requires Fleet #33.
- Stalled agents. Fleet stalls an agent on errors that retrying cannot fix, such as a role naming a missing tool. Chat and Trace then show a quiet notice in place of the working indicator, with the agent's own reason, or a stalled subagent's reason found by Fleet's scan of the children on stalled branches, which reads no others. **Retry** resumes the agent and everything stalled below it. The notice stays in place while Fleet retries. If the agent stalls again, it offers Retry once more. For the agent's own stall, it leaves once the conversation moves on, with a new event or newly streamed output, or once no work remains. Fleet reports no such progress for subagents, so a subagent's notice leaves when Fleet reports the stall cleared, and returns if it stalls again. The subagent is looked for again whenever the agent's activity changes, and read again every minute while the notice names it, since its reason or deadline can change without changing anything above it. Sending the agent a message or stopping it also clears its own stall. The Subagents page shows stalled subagents with their reason, and **Waiting until 14:05** in place of **Stalled** for one with a deadline, followed by the count of stalled agents below it.
- Stalls with a deadline. When a provider says when retrying can work, Fleet stalls the agent until then and resumes it by itself. The notice then reads “This agent is waiting until 14:05.” in the device's locale and time zone, with the day when it is not today, and without the red dot. Its reason names what is unavailable until then, since Fleet gives no cause. **Retry now** resumes it early. A lone stalled subagent with a deadline reads the same way. With several stalled subagents the notice stays as it is and the found subagent's reason carries its time, since Fleet only counts the others.
- In the sidebar, an agent that is stalled without a deadline or has a stalled subagent shows a red dot and **Stalled** in place of its role. An agent whose only stall is its own with a deadline keeps its place and its dot, shows **Waiting until 14:05** in place of its role and is not counted. Fleet does not say whether stalled subagents have deadlines, so those always mark their root. Pinned agents keep their place. Others lead the ready agents from whichever section they are in, newest first, and return to it once the stall clears. The open agent keeps its mark while its notice stays through a retry. While the sidebar is hidden, its button shows a red dot and names the count while any agent is marked. Settled agents load on demand, so one that stalled before the page loaded shows once **Settled** is opened.
- Quiet connection status. A working connection shows nothing, and neither do interruptions shorter than 4 seconds. Longer ones show a small “Reconnecting…” pill below the header, which becomes “Can’t reach Fleet” with Retry after 15 seconds, or “You’re offline” when the device has no network. On small screens the pill moves into the drawer while it is open, below its header. Errors that need you, such as a conversation that fails to load, show at once. Slow loads show “Loading…” after a second.
- Markdown, code copying, and a trace toggle for reasoning, tool calls, results, and compaction.
- When a tool ends a turn (`turn_end` with reason `tool_requested`), chat leaves the agent's messages and tool attachments in place, without a marker. They stay visible through further tool-requested ends and while the next reply streams. Once the agent completes a final reply, earlier messages fold together as usual. Trace marks each such boundary **Ended at tool’s request**.
- When a provider refuses a request (Fleet #139), chat shows **Request refused** and the provider's message, not a reply or a stall. Open **Request refused** in Trace for the message and model. **Raw events** includes any reported usage.
- Once a turn completes, chat folds the agent's messages before its final reply into one quiet line, such as **3 earlier messages**, which opens them in place, growing as they fade in, and closes them the same way back. A response shows each run of text it writes between tools the model runs itself, such as web search, as a message of its own, so the final reply is the turn's last run of text and the runs before it fold one by one. Your messages and compaction markers stay outside folds. Turns still working or stalled keep their messages. So does an interrupted or refused turn until another begins, when its messages fold before its **Interrupted** or **Request refused** marker. A fold that forms on screen closes in place and keeps the final reply where it was. Where the view cannot scroll back that far, the reply rises the rest of the way as the fold closes. While you have scrolled back to one of its messages, it waits, and folds when the conversation next changes with none of them in view. Open folds stay open through live updates, switching to Trace and back, and leaving the agent.
- Trace counts the subagents each tool call created, with a way to the page of those subagents.
- A **Subagents** page for an agent with subagents, at `#agent/<id>/subagents`. **Subagents** at the top of the status menu opens it. A subagent has no status menu, so one with subagents of its own has a **Subagents** link in its header beside Trace, at every depth. Either shows once Fleet lists a subagent for the agent or counts one for a call, so an agent without them shows nothing new. The page lists working subagents, then idle ones, each newest first, and then under **Ended** those whose creating call has finished, most recently ended first. Each row shows the subagent's title and role, and **Working** or **Idle** while the call that created it runs, or **Ended** for good once that call has finished, each with how long it has been so. Only a working subagent's dot pulses. An untitled subagent is already named after its role, so its row leaves the role out. Rows load 100 at a time, in that order, with **Load more** at the end. Subagents join, leave and move as Fleet reports them, while the rows on screen stay where they are. A row opens the subagent's conversation, and Back returns to the same rows and place. A failed load says so with **Retry** and keeps the rows already loaded. The page shows no totals of live or ended subagents.
- The same page for the subagents of one tool call, at `#agent/<id>/subagents?call=<call id>`, opened from the call in Trace. It lists only that call's subagents, in the same way, and names the call as Trace does, by its tool and arguments, under **Created by**. A call this browser has not seen in the conversation, as when the address is opened in a new tab, is named by its ID. The name is kept with the page's history entry, so a reload or Back shows it again. **All subagents** opens the agent's own page. The header leads back to the call in Trace. The agent's page and each call's page keep their own place.
- Scrolling that follows new content until a response fills the screen, then stops so it reads from the top. Large jumps glide, or stay put when the response start is already visible. A glide reaches the end of a reply that is still streaming in about a third of a second. Scrolling by the reader, or focus moving, ends it and leaves the view where they put it. Scrolling up or opening a Trace row stops following; returning to the end or using the latest button resumes it. Switching between chat and Trace keeps the same event in view, and switching back without scrolling returns to the exact position. A conversation left at its end reopens at its end.
- A status menu in the header to open an agent's subagents, to rename, pin or unpin it, and to settle, restore, or snooze an idle agent, with optimistic concurrency. While an agent works the menu offers renaming, pinning, stopping background work during async calls, and deletion. On phones the menu is a sheet.
- **Delete agent…** at the end of the status menu permanently deletes the agent with its subagents and their history, after confirmation. It is offered for any agent in the sidebar, including working ones, whose running work stops. Subagents have no status menu and go with their root. The agent stays listed until Fleet confirms the deletion. If the response is lost, Retry sends the same request, which Fleet accepts again. An agent deleted here or in another browser leaves the sidebar and the open view, which returns to the new-agent page. Its draft, attachments, unconfirmed send, saved reading position and notification are removed from this browser.
- Server-backed titles, changed with **Rename…** in the status menu. A settled agent opened by its address before Settled is loaded has a **More** menu with Rename alone.
- Local drafts, keyboard shortcuts, and mobile navigation.
- Optional push notifications when an agent finishes, turned on per browser under **Settings**, the gear at the foot of the sidebar. It also leads to **Roles**, **Skills**, **Providers** and **Usage**, and has the keyboard shortcuts and **Sign out**.
- After a tap, a click or a swipe opens the drawer or a menu, the control that receives focus draws no ring until a key is pressed there. Forced colors still show it.
- Quick, short motion. Rows and buttons respond when pressed. Menus and dialogs open and close in about a tenth of a second, and sheets and the drawer in about a quarter. A sheet follows a downward drag from its top or from content scrolled to its top, and closes when released past a third of its height or flicked. A tap outside a dialog closes it, unless an action is pending. Reduced motion turns it off, apart from a sheet following the finger that drags it.

New agents use the first message as their initial title. Use **Rename…** in the status menu to edit it, or clear the field to use the role and agent ID. Titles are stored by Fleet and synchronized across browsers. If another client changes the title while you edit, your draft is kept and the current title is shown for review before saving again. Unconfirmed edits retry with the same idempotency key and precondition.

Message drafts and an unconfirmed send are stored in this browser's local storage. Older browser-local title labels are no longer used or automatically uploaded. Agent data, titles, and confirmed messages remain on the Fleet backend.

Trace is a compact activity timeline. Each tool call has its own row, with its result attached when it arrives. A toolkit's tool shows the toolkit's alias first, as in `linear · create_issue`. Expand a row for its full name, arguments, output, copy controls, and the original raw events. Arguments and structured output read as named values, with short ones beside their names and longer text below, and a row with no familiar argument is summarised by its names and values. Long lists and records show their first 50 rows and more on request. Copying gives their JSON, and **Raw events** shows the events as they are. A tool's text output is shown as the tool wrote it. Large outputs are excerpted until expanded further; copying always includes the full content. Reasoning starts collapsed, and turn boundaries and compaction use small markers. Open rows survive live updates and chat/trace toggles. Calls and results outside the loaded history remain visible and join up when earlier history is loaded. Running async calls outside it appear only in the running list.

A tool call that created agents shows how many in Trace, as **3 subagents** beside the call,
updated as the call creates more. Expand the call for **Subagents**, which opens the page of
those subagents, and follow a row there to watch a child's ordinary conversation or trace. Back
returns to the call with its row expanded and **Subagents** focused. Trace lists no agents itself,
so opening it reads none of an agent's subagents, however many it has. Children have
no composer, title editor or inbox controls. The role title at the bottom of a child's conversation
opens its role page, and the browser's Back returns to the child. The parent link returns to the creating
call, loading earlier history until the call is found; navigation restores expanded rows, loaded
history and the reading position while reloading the conversation data. The count of a finished
call arrives with its history. The same navigation works at every depth, without stacking panels or
embedding transcripts inside tool details. Subagents have no cards or counters in normal chat,
and never appear in sidebar sections or pins.

Subagents are found by the host's `parent: { agent, call }` metadata, not tool names. They require
Fleet's subagent APIs from Fleet #12: parent metadata on agent details and collection summaries,
and `GET /agents?parent=`. Children's states and the Subagents page require Fleet #82: `state` on
child summaries, and `state` and backward paging on `GET /agents?parent=`. Counts and the page for
one call require Fleet #84: `subagents` on tool calls and on model responses in event pages, and
`call` on `GET /agents?parent=`. Each call keeps the count read at the highest revision, from a
tool calls read, an events page or a subscription update, so an older read cannot lower it, and
the count stays once the call resolves. Without Fleet #84, Trace shows no counts.

Subagents reach a browser only while it shows them, which requires Fleet #89: the collection
subscription reports root agents only, and `GET /agents/subscription?parent=` reports one agent's
children, or with `&call=` one call's. The Subagents page reads its own pages, by state, and
subscribes to the agents it lists from the lowest `Read-Revision` of those reads, until it is left.
It merges both by version, so older pages cannot undo newer updates or deletions. An update without
changes only moves the subscription on. Back to the page, or a subscription Fleet cannot resume,
reads its pages again as far as they went while the rows on screen stay. A page that is left keeps
only the rows it listed, for Back. Whether an agent has subagents comes from one read when it opens
and the counts of its calls, which a call updates as it creates them.

Stalled agents require Fleet #38: `stalled` and `stalled_descendants` on agent activity and
collection summaries, and `POST /agents/{id}/resumes`. Reasons are described in
`public/stalled.js`; kinds it doesn't know get a general line. Backends without these fields show
no notice. Stalls with a deadline require Fleet #68: `stalled_until` beside `stalled`. Without a
numeric `stalled_until`, every stall reads as one that needs someone. Naming a stalled subagent
requires Fleet #89: `stalled=true` on `GET /agents?parent=`.

Compaction shows “Compacting context…” in both chat and Trace, including while the next message
is still pending. This is a best-effort indication that an attempt started and may remain during
retry backoff; it is not a precise provider-request status. Completed compactions appear as
“Context compacted” markers in both views. The live indication requires a backend that publishes
`compacting` status on the existing preview subscription.

## Install

Use the browser's **Install app** or **Add to Home Screen** action. Browsers that expose an install prompt also show **Install app** under **Settings**. The app opens in a standalone window, follows the device appearance, and leaves room for system controls around the screen edges.

The installed app restricts touch gestures to panning, without pinch or double-tap zoom. Normal browser tabs keep zoom available. Scroll areas keep overscroll feedback local instead of passing scrolling to their parents or triggering pull-to-refresh. Android's native edge stretch or bounce depends on the browser and its support for inner scroll areas; Fleet does not simulate it with JavaScript. Horizontal code blocks and tables still allow vertical scrolling through the conversation.

For a phone, serve the UI over HTTPS through a reverse proxy. A plain HTTP LAN address is not an installable origin. Localhost works for development.

The manifest includes regular, adaptive, and monochrome icons, plus a new-agent shortcut. Apple devices use a separate touch icon. Monochrome launcher theming depends on browser support. [Chrome's WebAPK format](https://chromium.googlesource.com/chromium/src/+/lkgr/components/webapk/webapk.proto) currently ignores monochrome icons.

**Notify when agents finish** under **Settings** subscribes this browser to push notifications. Fleet notifies when a turn completes with nothing queued, even if async tools are still running. Fleet does not notify for interrupted or refused turns, or when a tool ends the turn silently. The browser asks for permission only when you turn the switch on. On iPhone and iPad, Fleet must be added to the Home Screen first. Fleet composes each notification as a Declarative Web Push message, with the agent's title and the start of its final reply. Each agent has at most one notification, which is replaced by later ones and closed when you open the agent. Selecting a notification opens the agent in an existing window, or in a new one. Browsers without declarative push pass messages to the service worker, which skips the notification while a visible window shows that agent and shows a general one for messages it cannot read. Safari shows declarative messages itself, even while the agent is open. Delivery is at least once, so a repeat is possible after a server restart. Signing out removes this browser from Fleet. Other browsers keep their own subscriptions.

Only the app shell is cached offline. API responses, credentials, model streams, and writes are never cached by the service worker. Local drafts remain available, but running agents requires a connection to Fleet.

The server versions the shell from its file contents, including the Markdown libraries. Open windows check for a new version when they become visible and every 30 minutes. A new version installs in the background, and **Update** appears at the bottom of the sidebar, with a dot on the sidebar button while the sidebar is hidden. Select it to reload with the new version, or close all Fleet windows to switch over. Other open windows show the button too, and nothing reloads on its own. Drafts and unconfirmed sends are kept, and updates do not replay writes.

## Structure

- `server.mjs`: static files and streaming API proxy.
- `public/api.js`: HTTP requests, idempotent writes, and reconnecting SSE.
- `public/connectivity.js`: when a connection problem is worth showing, and what to say.
- `public/state.js`: revision-aware resource merging, root agents and the parents of subagents kept here, subagent counts by call, and previews.
- `public/titles.js`: title selection and version-checked edits with safe retries.
- `public/queue.js`: message origins, queue and stash changes, transfers and retries.
- `public/queue-view.js`: shared queue and stash rows, previews, actions and queue dragging.
- `public/render.js`: DOM rendering and sanitized Markdown.
- `public/trace.js`: activity rows derived from events, pending tools, and previews.
- `public/trace-render.js`: keyed trace rows and expandable inline details.
- `public/background.js`: Trace's list of running async calls.
- `public/stalled.js`: stalled agents' wording, the search for a stalled subagent, and resuming.
- `public/subagents.js`: subagents' states and wording, the Subagents page's address with its optional call, and its pages by state with their summaries.
- `public/subagent-view.js`: the Subagents page, its ended heading, the call it is scoped to, loading, its subscription and rows that keep their place.
- `public/deletion.js`: deleting an agent, its retries and its confirmation text.
- `public/app.js`: navigation, subscriptions, and interactions.
- `public/scroll.js`: where a following conversation scrolls as content arrives, and where a glide is at each moment.
- `public/sidebar.js`: the mobile drawer's drag and flick gesture.
- `public/sheet.js`: dragging sheets down on phones, and closing dialogs from outside.
- `public/motion.js`: the few movements made from JavaScript, all skipped under reduced motion.
- `public/roles.js`: the role picker and parameter controls for new agents.
- `public/role-view.js`: the role list, role pages and role editor form.
- `public/role-targets.js`: where a role parameter's target points in a role definition.
- `public/schema.js`: the control a parameter's schema calls for, and the schema in words.
- `public/parameter-groups.js`: fields for objects, lists of objects and objects by name.
- `public/values.js`: which values fit on a line, and values in a few words.
- `public/value-view.js`: JSON values as text, lists and named rows.
- `public/role-tools.js`: fetching a provider's tools and finding a role's tool or toolkit among them.
- `public/role-editor.js`: role editing state and conversion between the form and role definitions.
- `public/skills.js`: skill requests, page addresses, frontmatter, file contents and archives.
- `public/skill-view.js`: the Skills pages, their forms and zip import.
- `public/zip.js`: reading the files of a zip archive.
- `public/usage.js`: usage requests, the bars of each period, totals, series, colors, and numbers and times in words.
- `public/usage-view.js`: the Usage page, its chart, breakdown and cache share.
- `public/connections.js`: the Providers pages, provider connections, API keys, and OAuth sign-in.
- `public/provider-view.js`: the provider list grouped by plugin, provider pages and plugin pages.
- `public/provider-forms.js`: the provider and plugin forms and their access review.
- `public/providers.js`: provider and plugin requests, page addresses, grouping and status, access wording and grants built from requirements.
- `public/sign-in.js`: which sign-in a connection offers and starting an OAuth attempt.
- `public/callback.js`: forwards OAuth redirects to Fleet. The server serves `callback.html` for any page address with `state` and `code` or `error` parameters.
- `public/pwa.js`: installation and service worker registration.
- `public/notifications.js`: the notification switch, push subscription, and device registration.
- `public/sw.js`: versioned app-shell caching and push notifications. The server supplies its asset list and cache name.
- `public/icons/`: SVG sources and PNG launcher icons.

Theme colors, surfaces, shadows, and safe-area insets are defined in `public/styles.css`. Surfaces and dividers extend to the viewport edges; safe-area padding belongs to their content, not the page. The docked sidebar owns the left inset, while the main content uses it when the sidebar is a drawer. Dialogs fit inside the safe area on larger screens. On phones they are sheets that extend to the edges and pad their contents. Shared durations and easings are `--quick`, `--sheet`, `--ease-out` and `--ease-drawer`. Menus and dialogs close with CSS transitions out of the top layer, which browsers without `transition-behavior` skip. Matching light and dark browser colors are declared in `public/index.html`. The manifest uses charcoal for launch screens and system bars that do not follow the page theme. Installed Android apps may retain old manifest colors until Chrome updates their WebAPK, independently of the service worker update.

The root agents' subscription stays open. Selecting an agent adds a state subscription and a preview subscription, for a maximum of three. The Subagents page adds one for the subagents it lists instead. Navigation aborts the old subscriptions. Snapshots carry read revisions; updates older than those snapshots cannot restore stale resources. History pages merge by event cursor without losing newer edits. Preview text never enters the durable event cache.

Writes reuse their IDs and idempotency keys when retried. An uncertain send is retained across reloads so retrying cannot create a duplicate message.

The role view requires a backend with `GET /roles/{name}`. Editing requires `PUT /roles/{name}` with `Idempotency-Key`, and either `If-Match: "<version>"` to update or `If-None-Match: *` to create, as added in Fleet #5. Tool and toolkit details require `GET /providers/{name}/tools`. Without it, rows open to their config alone.

Notifications require a backend with `GET /notifications` and `PUT` and `DELETE /notifications/devices/{id}`, as described in Fleet's README. The switch reports an error if they are missing. Backends that send the earlier `turn_completed` messages get a general notification.

Deleting requires `DELETE /agents/{id}` from Fleet 362ee2e. Fleet reports a deleted root in the collection subscription's `removed`, and its subagents in their parents' subscriptions, and never reuses their IDs, so the UI keeps them out even if an older page or update arrives later. The browser keeps the parents of the subagents it remembers something of, such as an open conversation or a Subagents page, reading those it doesn't know, so they go with their root. The open agent's subscription ends, and a reconnect that finds it gone leaves the view.

Title editing requires a backend with `title` and `metadata_version` on agent details and collection summaries. `PUT /agents/{id}/title` accepts `{"title":"New title"}` or `{"title":null}`, with `Idempotency-Key` and `If-Match: "<metadata_version>"`, and returns 204. This version is independent of the collection summary's `version` and the snapshot's `Read-Revision`; normal agent activity does not conflict with title edits. The UI chooses the newest title across the detail and collection streams using `metadata_version`.

## Attachments

Use **Attach media**, paste files or drop them onto the composer. Mix PNG, JPEG, GIF and WebP
images with WAV, MP3, M4A audio and MP4 video. Each image can be up to 10 MiB. A message
can hold up to 20 files and 40 MiB in total, with or without text. Audio and video need
Fleet #110. Playback depends on the codecs the browser supports.

Preview files in the draft. Uploads run two at a time and resume from the server's accepted
offset after interrupted requests. Retry a failed upload or remove it before sending.
Reloading restores completed references, not unfinished uploads. No media bytes go into
localStorage or the service-worker cache. Unattached uploads expire after 24 hours;
reattach expired files before sending. Deleting the owning agent removes its attachments
even from other conversations.

Chat shows attachments in your messages and tool results. Expanded Trace rows also show attachments in messages from background tasks. Tap an image to enlarge it.
Use the player to listen or watch, or the filename below it to download the original.
In replies, `![chart](fleet://blob/123)` shows an image and `[report](fleet://blob/123)`
opens a blob through the signed-in session. Bare references stay text. Other Markdown
images show only their alt text. Raw HTML cannot load media.

## Check

```sh
npm run check
npm test
```

`nix flake check` runs both and builds the package and container image.

Tests use Node's built-in test runner. They cover stream framing, revision merges, preview replacement, message origins, changes to queued messages, their order and retries, title conflicts and clearing, idempotent retries, trace projection (tool/result pairing, partial history, async calls, provider tools, and streaming transitions), running async calls, subagents' states, counts by call and the Subagents page's pages, their order, subscription and scope to one call, stall reasons, deadlines, the search for a stalled subagent and resumes, which agents the sidebar marks stalled, agent deletion and its retries, sign-in choices and OAuth attempts, provider grouping, status and page addresses, provider access wording, grants and management requests, skill addresses, frontmatter, archives and writes, usage periods across daylight saving changes, bars, series, colors and number formats, and notification state and device labels. `npm run dev` restarts the server when its files change; close all Fleet tabs and app windows after the worker has downloaded an update, then reopen to use it. Chrome DevTools also offers **Update on reload** under Application → Service Workers for development.

## Package

`nix build .#ociImages.x86_64-linux.fleet-web` builds the container image as an OCI image layout. The image serves on port 3000 of all interfaces; set `FLEET_API_URL` to the backend. CI publishes each commit on `main` as `ghcr.io/halo-org/fleet-web:<commit>` with the full commit hash.
