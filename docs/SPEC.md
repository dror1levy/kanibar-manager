# ניהול קניבר: how it works

A single-page app (plain ES modules, no build) that keeps the restaurant's purchase documents and
turns them into expenses, supplier and product figures. `app.js` is only the start of the page; the
work is in the modules it loads, and the table in `README.md` says which file holds what.

## Tabs

| Tab | What it shows |
| --- | --- |
| סיכום לפי קטגוריה | For the report picked in the invoices tab (see Reports below): total expenses, VAT, documents by type (tax invoices and tax invoice/receipts as one figure), and expenses by category. Red flags (receipts with no tax invoice) as their own figure |
| הוצאות קבועות | Rent, electricity, water, municipal tax (ארנונה), phone, gas: month by month for each place, with missing months marked |
| כל החשבוניות | Every document of one two-month report (the report picker, see Reports below), with filters (category, place, type, source, supplier, search). Each filter that leaves something out is colored. Only one filter list is open at a time. Sub-tabs: טופלו, לבדיקה, לא נספרו, and נמחקו (only once something was deleted), all in the same table with the same filters. Beside טופלו, each also has a filter by reason (duplicate, waiting for approval...), and picking one reason shows its explanation; the actions are in the file panel |
| ספקים לפי חודש | Suppliers by month |
| הכנסות מפלטפורמות | Delivery platforms (Wolt, 10bis...): orders, fees and payouts, checked against the signed agreements |
| ספקים | One supplier: purchases, deliveries, delivery notes and how they match the monthly invoice, every order, and its products |
| מוצרים | Every supplier's products together, merged by the owner's names: a comparison of chosen products (quantity and price over time), then the products table. A click on a product shows it alone, in the same place |
| בשר ועוף | A POS items report (דוח פריטים, xlsx) uploaded here, turned into kilos sold by the owner's grams per dish (`meat.js`), against the kilos bought in the same dates. See Meat below |
| אנשים | One tab of three parts (owner, 2026-12-31): the calendar (יומן, shown first), the wages (שכר), and messages and tasks (הודעות ומשימות), the three rows below |
| · הודעות ומשימות | What the WhatsApp chats with the people the owner adds (employee, supplier, partner, other) ask for: his to do, waiting for them, updates; orders as lists to tick; a page for each person with the owner's own notes. See People below |
| · שכר | Wages: what each employee is owed, the hours not paid yet, and every payment with the hours it covered. See Wages below |
| · יומן | A month as a calendar: who worked each day, by role. See Calendar below |
| לבדיקה | Settings (the business's names and ID numbers, supplier names, agreements) and the documents that need a decision |

**The invoices tab on a phone** (640px and narrower, `onPhone`; styles under `body.ph`): a list instead of the table, grouped by
date or by supplier (the pick is kept on the device, `kanibar-phone-group`), with the report and total above it and search,
filters and order in a bar at the bottom. The menu, tools, reports, order and filters open as sheets (`ui.psheet`). It uses
the table's own filters and actions (`listFilters`, `asideGroups`), so a new filter or reason shows in both. A quick action
on a row can be undone for a few seconds. In the file panel the details fill the screen and the file opens on a tap.

**The file panel** stays open, also when moving between the tabs, until another invoice is clicked or it is closed on
purpose (× or the back button). A click on an empty spot does not close it.

**The back button** (`syncHistory`): goes back to the screen before, with its filters and scroll; what is open over the
screen (the file panel, a comparison, a form) closes first. Each is an entry of the browser's history. A new kind of
inner screen adds its `ui` field to `PLACE`; something new that opens over the screen joins `layers` and `closeTop`.

## Reports

The accountant gets a report every two months: Jan-Feb, Mar-Apr, May-Jun, Jul-Aug, Sep-Oct, Nov-Dec. A
report is named by its first month (`2026-11` is Nov-Dec 2026). An invoice belongs to the report of its document's
date (`autoReport`, `reportOf` in `reports.js`). One that was missed and added after that report closed goes into the report
open when it was added. A report closes when the owner marks it with the **הדיווח הוגש** button (by the package button;
on a phone in the tools sheet), which keeps the time in `reports["2026-11"].filed`, or by itself on the 16th of the
month after it (`REPORT_GRACE`), whichever is first. So marking never moves an invoice already in the report; taking the
mark back (the same button) returns what was added since then and before the 16th. With no date, an invoice goes into
the report open when it was added; a date far ahead (a misreading) puts it no later than the report after that of its adding.
The owner can put an invoice in another report in its panel (row דיווח); then `invoices[].report` holds that report
and wins. The date is never changed. Nothing was reported before the first report, `FIRST_REPORT` (`2026-11`), so an
invoice dated earlier and added before that report closed goes into it.
Until 26 Dec 2026 invoices went by the time of adding (`invoices[].added`); those added before `BY_DATE_SINCE` still do,
so none of them moved.

An invoice whose date is outside its report's two months is marked: "מחוץ לתקופה" beside the date in the list, a
warning under the report row in its panel, and a line in the message after a manual add, a scan or an import.

The invoices tab (טופלו) and the summary show one report, picked at the top: by default the one being prepared,
which is the first that is not closed (so in the first half of January it is still Nov-Dec, until marked as filed), with steps to
the reports before and after, and "all reports". The CSV export has the report as a column.
לבדיקה, לא נספרו and נמחקו have the same picker with a pick of their own, "all reports" at first, so nothing that waits is missed.
The other tabs keep the year and month filters.

**חבילה לרואה חשבון** (button by the export, on one report): a box with the report's counts (documents counted,
how many are dated outside it, how many still wait in לבדיקה, and what is not counted, by reason) and a button that
makes or updates a Drive folder `דיווח 2026-11 (נובמבר-דצמבר 2026)` inside the app's folder. It holds a copy of every
counted document that has a file, and `רשימת מסמכים - דיווח ….csv`: every document of the report with the export's
columns plus status, outside-the-period, and the copy's name. Copies, not shortcuts: a shortcut does not share its
file, and a document found in Gmail has no Drive file. The folder carries appProperties `pkg=kanibar-invoices`,
`report=<r>` (never `app`, so `folder()` cannot pick it); each copy `kind=doc`, `inv=<invoice id>`; the list
`kind=index`. Running it again reuses the folder: missing copies are added, ones no longer counted go to the trash,
names are updated, the list is overwritten.

**שיתוף התיקייה** (same box): an email field, filled with the accountant's address from Settings
(`data.business.accountantEmail`, in Drive only; an edit in the box is for that send only), and a button. After a
confirm naming the address and the folder it creates or updates the folder, then adds a view-only (`reader`)
permission through the Drive `permissions` endpoint (the `drive.file` scope covers it), with Drive's own
notification email. Invalid or empty addresses are refused; if some documents failed to copy it asks again before
sharing. The box shows who the folder is shared with, read from Drive's `permissions` each time it is opened (so shares made
or removed in Drive show too). Removing a share is done in Drive.

## Where documents come from

- **Gmail scan** (`scan`, `gmail.js`): emails after 15/05/2026 that look like invoices, receipts or
  platform reports. It takes attachments, or downloads the file behind an invoice link through the
  server function (`cloud/`). Each email is scanned once (`data.scanned`).
- **Delivery notes** (`fetchNotes`, `importNotes`): for a supplier who bills once a month, the
  notes in the mail from the same sender. Once fetched, every scan brings new ones
  (`data.noteSenders`). A note that comes back with no products is read once more by itself (`readNote`).
- **Shared to the installed app** (`sw.js`, `takeShared`, `importQueue`, `whatsapp.js`): one or
  more files, or a WhatsApp chat export with its media. Files are read one at a time, and a closed
  page picks up where it stopped. Files that are not invoices are remembered (`data.seenFiles`) so
  they are not read again.
- **WhatsApp, by itself** (`android/`, `takeInbox`): the Android app reads WhatsApp's encrypted nightly backup
  on the phone and leaves the chosen contacts' files in Drive; the site imports them. See "The Android app".
- **By hand**: a photo, a PDF or typed details.

Every document shows where it came from (mail, WhatsApp, shared, link, by hand).

## The Android app

`android/` is Kanibar as one installed app (package `app.kanibar`). It shows the live site in Chrome's engine
(a Trusted Web Activity: same storage and sign-in as Chrome, so a push updates it with no new APK), and adds what
a site cannot do: reading WhatsApp's backup, every morning too. The reader was brought over from the owner's other app
(`invoice-collector`); a fix to one usually belongs in the other.

- **What is read** (`WaBackup`, `WhatsAppBackup`): `msgstore.db.crypt15` and the nightly additions after it,
  decrypted with the owner's 64-digit key (kept only in the phone, sealed by its keystore). Only PDFs and
  pictures sent by the contacts picked, to the owner or in groups; the owner's own messages are not read. The
  decrypted database is deleted right after.
- **The key** is typed in, or taken from the owner's other app on the phone, Puff and Go (`TakeKey`; there
  `GiveWaKeyActivity`): both check that the other is signed with the same key, and that app asks the owner first.
- **Groups** (owner, 2026-12-26: a partner puts purchase invoices in a shared group): chosen from the list in the
  backup's full copy (`listGroups`). From a chosen group every PDF and picture is read, whoever sent it, the owner
  too. A switch on each group also sends its pictures by themselves, only those that came after it was turned on
  (`picturesSince`, `WaBackup.goesByItself`).
- **The morning run** (`WhatsAppDailyWorker`, about 8:00): sends new PDFs from the last 60 days. Pictures are
  only announced, and picked by hand in the WhatsApp screen (`WhatsAppActivity`).
- **Handing over**: files go to the site's Drive folder with `role=wa-inbox`, `sha256`, and who/when/group as JSON
  in the description. `takeInbox` (after each sign-in, and from the WhatsApp button outside the app) claims each
  one (`claim`, `claimAt`; void after a day) so two devices do not read it twice, and adds it to the same import
  queue as shared files. Then the file becomes the invoice's own (`role=file`), or goes to Drive's bin if it was
  not an invoice or was here already (`settleInbox`).
- **Reading in the background** (`ReadWorker`, `Gemini.kt`; owner, 2026-12-26): with a Gemini key typed in the WhatsApp screen, the
  app reads the inbox's files itself, with the site closed, and saves each reading as a JSON file in Drive
  (`role=wa-reading`, `{v, at, data}`), its id in the file's `reading` property. The site only checks for duplicates and adds
  it, with no Gemini call; the merge stays in one place. The run starts after each upload, after the morning run and when
  the WhatsApp screen opens. Started on the screen it is a foreground service with a notification; started in the
  background Android does not allow one, so it reads for 4 minutes and the next run goes on.
- **Who reads a file**: `Inbox.open` on the phone, `shareOut` in `whatsapp.js` on the site. While the phone was active in the
  last 15 minutes (`phoneAt`, or its claim, `phone-…`) the site leaves it the unread files and looks again every
  minute; after that the site reads them itself. It also reads by itself a file the phone gave up on (`tries` 3), and
  one read with another version of `reading.json`. A 429 or no answer gives the file back, and the run tries again after 10 minutes or more.
- **Google sign-in**: the OAuth consent screen is "In production", unverified, since 2026-12-26 (in "Testing" grants expire
  after 7 days). Google needs `privacy.html` for that: keep the page live, and true when the data use changes.
- **Between the two**: the app opens the site with `?app=1` (`&wa=1` after sending); the site's WhatsApp button
  opens `kanibar://whatsapp`.

## People (אנשים)

What is open and what was settled in the chat with each person picked (owner, 2026-12-26; also his choice, after being told that Google may
use the content and people may read it: everyone's chats go to the free Gemini). `people.js` draws it, `peoplesync.js` moves the data,
`People.kt` holds the phone's rules and `PeopleWorker` runs them.

- **Who:** picked on the site, `data.people` by id: `name`, `kind`, `phones` (as WhatsApp keeps them), `groups` (jids picked from the phone's list, or a name typed; `groupNames` to show them), `supplier`
  (its key), `notes`, `done` (note id -> time), `ticks`, `moved`, `removed`, `named`, `amounts`. The invoices' contacts are another list. The phone gets it as a file of its own
  (`role=wa-people`), without the notes, ticks and moves. On the phone a number is picked with the browser's contact picker, which the computer
  does not have. The groups come from a list the phone leaves on every run (`role=wa-groups`), also when nobody was picked yet.
- **The screen** (owner, 2026-12-26, picked from three mockups): three parts by whose move it is (`sideOf`): "עליי" (his, or nobody named), "מחכה להם", and "עדכונים"
  (settled and told, the last 14 days; the rest on the person's page), which has no ticks. A press on a note opens its messages, and there it can be moved to
  another part (`moved`: note id -> part). A round letter leads to the person's page.
- **Orders** (`orders.js`): a note with products is a yellow card with a count, and opens a page (`ui.personOrder`): groups, amounts, notes, a tick for each
  product (`ticks`: note id -> product -> 1). All ticked, the note is done; unticking opens it again. What is left can be copied, or sent: the owner picks groups and
  a supplier of the tab, WhatsApp opens with the words, and he sends it himself. The products come from Gemini (`list` in the item: `group, name, amount, note`); for an item
  without it they are worked out from the message's own lines (`readLines`), or from the note's words (`readSentence`). A mark before a line makes it a product; empty lines are gone by only
  when there is nothing else, and then the page says that the division is a guess and opens the message beside it (`doubt`). Gemini's list is compared with the message's lines, and when the
  numbers differ the lines win if they are clear. The words to a supplier are shown before sending. Ways of writing are kept as tests in `tests/orders.test.js`.
- **One list of what is missing** (owner, 2026-12-27; `shortages` in `people.js`, `together` in `orders.js`): every order under "עליי", from whoever it came, is one card and one page. A product asked for by the same words in
  two messages is one line; giving a line another's name joins them. A line says who asked and when. What is done to it is kept on each message it came from (`ticks`, `removed`, `named`, `amounts`), so a person's own page shows the same. A tick keeps its time,
  and leaves the list when the day is over. "ההודעות" shows the messages, each of which can be closed whole.
- **Suppliers and categories of orders** (owner, 2026-12-26; `orderpage.js`): his own list, `data.orderPlaces` (id -> `name, sells, phone, n`), never in the code. The order page shows the products under them, and the rest under
  "עוד לא שויכו" by the message's headings. A product is moved by dragging (its handle, a long press, a mouse) onto big squares that come up at the bottom, or by a press on the handle, for several together or a whole heading.
  Where it was put is kept by its name for every order (`data.productPlace`: name -> id, '' for none), by the message's name too when he gave another; the same words in another form or order count as the same product. One never moved goes by the words of `sells` (`placeOf`). Each has a button that sends only its own.
  A line pulled sideways asks to be taken off the list (owner, 2026-12-26); after a yes it is out of the counts and of what is sent (`removed`: note id -> product -> 1), and stands under "הוסרו מהרשימה", from where it can come back.
  The pencil on a line gives the product another name (owner, 2026-12-26), in this order only (`named`: note id -> product -> name), also in what is sent; its tick and its place stay.
  Each product not ticked yet has its amount in a field with − and + (owner, 2026-12-27): what the message asked for, or empty (`amounts`: note id -> product -> amount, '' for none; `quantity` parts the number from the unit). The pencil's form takes an amount in words. An order that somebody sent is the owner's to do, one that he sent waits for them.
- **On the phone:** off until the switch in the WhatsApp screen is turned on. Every morning, after the night's backup (or "run now"),
  the new messages of those chats, the owner's too, go to Gemini with the notes so far; the first time, 90 days back. Numbers
  of 6 digits and more are taken out of the text before sending (`People.scrub`). What is saved of them is below.
- **Voice messages** (owner, 2026-12-26): their recordings go to Gemini first, a few together, to be written down (`Gemini.hear`,
  `voice_prompt`), and the words then join the messages, scrubbed like them. A number spoken in a recording cannot be taken out before
  it is sent. The transcript is saved only with a note taken from it. A note taken from one is marked `voice` (by where its quote was found) and shown with
  "🎤 מהקלטה קולית". One whose file is gone, or that could not be made out, is only counted.
- **Read now** (owner, 2026-12-26): in the Android app the tab has one button, `kanibar://whatsapp?now=1` (`WA_NOW`). `WhatsAppActivity`
  starts the run (`PeopleWorker.now`) and closes itself; it stays open only when something is not set up. The phone writes how it
  goes to one file (`role=wa-people-run`), and the site follows it (`watchRun`) and shows which backup the summaries are true to.
  The phone reads WhatsApp's backup, never the live chat, so the button first has WhatsApp make one: `WaBackupService`, an accessibility
  service the owner turns on once, opens WhatsApp, goes by `BackupPath` to the backup screen, presses "back up" once and comes back.
  The new file is there after about 45 seconds (measured on the owner's phone), and `PeopleWorker` waits for it. Only on Wi-Fi, since WhatsApp
  then uploads to Google; while it uploads, the same button cancels, so it is not pressed (`press: busy`) and the last backup is read.
  The phone may close the app and not start the service again (seen on the owner's Xiaomi, 2026-12-26): then it is allowed but not running, `press` is
  `stopped`, and turning it off and on in the settings brings it back; the WhatsApp screen has a button to the phone's autostart list.
  The app does the same by itself (`wake`) when it was given `WRITE_SECURE_SETTINGS` from a computer: `adb shell pm grant app.kanibar android.permission.WRITE_SECURE_SETTINGS`.
  It needs the phone unlocked, so it does not run by itself. The ids of WhatsApp's screens may change with its versions: then
  `press` is `failed` and the last backup is read. A computer cannot start a run.
- **The summary:** a file for each person (`role=wa-people-summary`, `person`): `items` (`id, type` open/agreed/info, `text, who, due, date,
  quote, unsure, voice, closed, from, list`), `last`, `voice` (voice messages not written down), and `through`: up to when each chat was read. No text
  on the person as a whole (owner, 2026-12-26: not needed). Every message goes into an item, the owner's
  own too (owner, 2026-12-26: most of them matter), except a bare greeting or thanks. An order or a list of missing products is always an open item. Gemini only adds
  notes and closes open ones, so a bad answer cannot wipe what was there. A quote not found in the messages is dropped and the note marked `unsure`.
- **The original messages** (owner, 2026-12-26): `from` in a note holds the messages it was taken from, up to 6: `at, who, text` (long numbers
  taken out), `voice, image, video, seen, group`, and `media`, the file in Drive (`role=wa-media`, `person`), which the site plays or shows. Gemini names them by the number
  each message has in the request, and the quote's own message is always added. A summary from before
  this (`v` 1) is brought up once by `People.upgrade`: messages are found by the quotes, and the last 7 days are read again.
- **What was passed over** (owner's complaint, 2026-12-26: a list of missing products was read and left out): `passed` holds what was written in the last
  7 days that no note was taken from, up to 100, without the files. The person's page shows it folded.
- **Pictures and videos** (owner, 2026-12-26): what is in them is written down first (`Gemini.look`, `look_prompt`), like the voice messages, and joins the
  message as `[תמונה]` or `[וידאו]`, so it is read with the messages around it. Numbers in a picture cannot be taken out before it is sent. The file is kept only with a
  note taken from it, and not when Gemini marks it `private` (an ID, a card, a medical paper) or did not look at it. Not looked at: over 9 MB, older
  than 14 days when a chat is first read (`LOOK_DAYS`), stickers, GIFs. Other files (PDF) are not read here.
- **The prompt** is `people.json`, fetched from the site (a copy is built into the app): raise its `v` with every change.
- Nothing of this goes to the employees' app. Deleting a card moves its summary and media to Drive's bin.

## Wages (שכר)

Asked by the owner on 2026-12-26: some employees are paid weekly, some every two weeks, some irregularly, and he wants to
know which hours each payment covered and how much it was. The rules are in `pay.js`, the screen in `paytab.js`. Names,
rates and payments are only in `data.pay` (Drive), never in the code; the employees' app and its server know nothing of them.

- **Hours** (`pay.work`): by hand (a day with its times, or several days with a total), or by themselves from the shifts of
  the employees' app (`takeShifts`): when the tab opens, for employees linked to that app, only days that are over, from the
  day the employee is followed (`since`). These are the *planned* hours; the owner corrects them, and then they are no longer
  overwritten. A shift changed or removed in the schedule changes here while unpaid and untouched; one removed here stays
  removed (`off`). The link is a hash of the person's key (their first link's, `person`), never the key itself.
  Hours given as one total for two days are divided half and half, and each day is marked `check: 'half'` (owner, 2026-12-31): the
  screen says they are automatic and need checking, until the day is saved by hand. A payment keeps the mark in its copy.
- **Rates** (`rates`: date → ₪ an hour from that date): hours × rate and nothing more. No overtime, breaks, travel or tax.
- **A payment** (`pay.paid`) covers the hours ticked and keeps a copy of them with their rate (`lines`), so later changes
  never alter it. With no hours it is an advance, or, with `close`, wages whose hours were not written down (only the name differs: both are taken off what is owed, so the sum at the top of an employee's page is what is due after every payment listed below it; owner, 2026-12-31). Paid less or more than due: the rest carries to the next payment of that month, or, by
  the owner's choice, is closed (`close`). Hours with no rate: the sum is typed, and the balance stays as it was.
- **The table** (owner, 2026-12-28; `ledger`): a row for each day of work: its date and time, hours, rate, sum, when it was paid and
  who paid (`by`, free text). What is not known shows as "—". The rows of a payment add up to it; what was paid beside its hours is a row of its own. Each employee's page has
  their own, by the day of work with the last first (`byDay`; owner, 2026-12-31), and the sub-tab "כל התשלומים" has everyone's together by the day paid, with a total for each month.
- **Who left** (`gone`, "כבר לא עובד" in their details): their hours and payments stay, here and in the calendar. They are not offered for new
  shifts, and stay in the list while they are owed anything.
- **By month** (owner, 2026-12-31): the list and each employee's page show one month (`ui.payMonth`, `inMonth`), its hours, tips, payments
  and what is due for it; nothing passes from month to month by itself. A payment is of the month of the hours it covered (`monthOfPayment`);
  with none, of the month chosen on it (`month`), otherwise the one it was paid in. Months that are not settled show on a line of their own
  (`otherMonths`). "כל התשלומים" stays by the day paid.
- **Nothing is due** (owner, 2026-12-31): a press on an employee's page writes off what a month shows, either way (`settled`), and
  leaves its hours and payments as they are. Hours or payments added later count from there.
- **A switch on each unpaid day** (owner, 2026-12-31): one press writes a payment of that day's full worth, dated today, with no
  method or payer (filled in its edit form); pressed again it is removed. The day stays in the list until the page is left.
  With no rate the payment form opens for that day, for its sum.
- **Another pay for one day** (`base` on the day; owner, 2026-12-31): in the row of any unpaid day, a percent of the employee's rate,
  another sum an hour, or one sum for the day (`rateFor`). Empty goes back to the rate. Tips stay outside it, and a payment keeps
  the rate it came to.
- **Tips** (`tips` on the day; owner, 2026-12-31): written in the row of an unpaid day worked as a waiter (`waited`: the shift's own
  role, otherwise the person's; who is both and has no role on the shift gets the field too). They join what is owed for the day,
  shown apart from the hours, and are paid with it.
- **Paid every day** (`every: 1`): each day of work is taken as paid in cash from the till that same day (owner, 2026-12-31).
  `payDaily` writes the payment, marked `auto`, when the tab opens, from `tillFrom` on (none: from the start). Hours with no rate
  stay open. "לא שולם" on it opens the day again for good (`owed`); hours corrected in the calendar change its sum too.
- **Time to pay:** when the oldest unpaid day is as old as the employee's interval (`every`: 1, 7, 14, 30; 0 is irregular, never marked).

## Calendar (יומן)

Asked by the owner on 2026-12-31. The rules are in `month.js`, the screen in `monthtab.js`.

- **Only what was worked:** the hours in the wages (`pay.work`, and the copies in `pay.paid`), never the shift schedule of the
  employees' app read directly (owner, 2026-12-31: it was not in use yet). A day with no hours there is empty. Hours of several days together are listed
  under the calendar, since no one day is known for them.
- **Times** (owner, 2026-12-31): under each name, from when to when; only the number of hours when no times were written, with ≈ while they are half of two days' total, to be checked.
- **Adding and changing** (owner, 2026-12-31): a day pressed opens over the page. A person pressed there is added with their role,
  a usual shift or typed times; hours already there are changed the same way. These are the wages' own rows, so both tabs always agree.
  Changing hours that were paid keeps the sum paid and moves the difference to the next payment, after asking; paid hours are not removed here.
- **Roles** (owner, 2026-12-31): each employee is a cook, a waiter or both (`pay.people[id].role`, set under the calendar; without it, the
  role in the settings, linked in the wages or by the only same name). Adding a shift asks for the role only when it is both or not known.
  Each day's hours keep their own (`role` in `pay.work`); older hours without one go by the employee's, and of who is both show "בלי תפקיד".
- **Colours:** everyone has their own, given once and kept (`pay.colors`: person → number, `.cal-c0` to `.cal-c9`).

## Reading

`reader.js` sends the file to Gemini through Google AI Studio with the owner's key (kept in
`localStorage` as `kanibar-gemini-key`). The prompt is `cloud/prompt.json` followed by `reading.json` (`more`), which also holds the
answer's shape and the models. The Android app reads with the same two files, fetched from the site (copies are built into the
app for when that fails): raise `v` in `reading.json` with every change to either. It returns supplier, tax ID, document type, number,
dates and billing period, totals, VAT, the customer, and the product lines
(`description, quantity, unit, unit_price, line_total, kind`). Reading is slow on purpose: one
file at a time, a few seconds apart, waiting a minute when the free quota says 429.

A receipt that a platform issued for a purchase in a shop (Wolt, "עבור רכישה ב")
belongs to the shop: the shop is `supplier` and `taxId`, and the platform is kept in `issuer` (`name, taxId`), shown in the
panel ("הוזמן דרך") and in the CSV. The platform's own fee invoices have no `issuer` and stay the platform's.

For delivery-platform documents it also returns `platform_lines` (`label, category, amount`): a short Hebrew
summary of the document, no campaign codes or ids (`platlines.js`). Stored as `platLines`, stamped `platV`.
When the shape or prompt changes, bump `PLAT_V`: the platforms tab then offers "read platform documents
again" (`readItemsAll`, one at a time). New documents are always read in the current shape.

## Rules applied to every document (`view`)

- **Counted** unless it is excluded by the owner, a duplicate (same supplier, type and number, or
  same name, day and total; or a receipt that repeats a tax invoice/receipt: same supplier and
  total, and the same number or day), a receipt for a tax invoice already here, from before the activity
  started (01/06/2026), not addressed to the business (waiting for approval), a sales document of
  the business itself, or not an invoice.
- **Not counted, ever:** delivery notes and payment requests (`UNCOUNTED_TYPES`). The invoice
  that bills them counts.
- **Red flag:** a counted receipt with no tax invoice, so no VAT or income tax can be claimed.
  Municipal tax is exempt, and the owner can mark any other one as fine (`receiptOk`).

## Deleting a document

"מחק חשבונית" (in the file panel and in the edit form, after a confirm) is a soft delete: the invoice
stays in `invoices` with `deleted` (the time, ms) and moves to the נמחקו sub-tab, where "שחזר" removes
the field. `live()` is every invoice without `deleted`; `view()` and everything built on it (lists,
totals, checks, duplicates, supplier keys and counts, learned categories) sees only those. The scans
deliberately look at all of `invoices`, deleted included: the Gmail `emailId` check, the file SHA-256
(`knownHashes`, `known` in the WhatsApp `importQueue`) and `sameDoc`, so a deleted document is never
imported again. In the Drive merge, a delete on one side wins over a mere edit on the other, whichever is
newer, so an older copy on another device does not bring it back; a restore against an edit goes by the
newer `touched`.

## Meat (בשר ועוף)

- **Sold.** The items report from the POS is read in the browser (`xlsxRows` in `meat.js`, with `unzip` from
  `whatsapp.js`): its date range from the header, and per row the name, categories, the combo column and
  "כמות שנמכרו". Each dish goes through the owner's rules (`RULES` in `meat.js`, first match wins): burgers by patty
  count and weight (90 / 220 / 330 g; a weight in the name wins; combos 1-4 patties, delivery combos included), chicken breast grams per dish, other beef only when its weight is known. The combo burgers
  listed again as items ("המבורגר קומבו", "… 2/3/4") are skipped, and the tab checks they equal the restaurant
  combos' patties. The POS reports all the delivery apps' combos as one system item under the name of one of them
  ("פריט מערכת)Combo …("), so a line of more than one is counted only by the owner's split into kinds, typed in the tab
  and kept with the report (`comboSplit`, `splitCombos`); what is not split is not counted, and the tab says so. Lamb is in the patty counts but not in beef. No waste is added.
- **Not known.** A food dish no rule knows, or meat with no weight, is listed apart and never guessed; the owner
  sets what it holds and grams per dish there (`data.dishRules`), kept for later reports. These win over `RULES`.
- **Bought.** The same product lines as a supplier's page (`purchaseLines`: notes instead of the monthly invoice,
  credits set off), dated within the report's range. Each product is burger beef, other beef, lamb, chicken breast
  or not counted: the owner's choice (`data.meatProducts`) or a guess by whole words of its name (marked as a guess).
  A product bought by the unit counts once its kilos per unit are given.
- **Gap** = bought − sold, in kg, as a share of bought, and in ₪ at the average price per kg bought.
- **Ignored dishes.** `IGNORED` in `meat.js` (שיפודי אנטריקוט, צ'וריסוס, קנטקי) are dropped from the sold side
  as if the report did not list them: not counted, not listed, not asked about.
- **Buns (לחמניות).** Bought: the products of the bakery אלפראן (`BAKERY` in `meattab.js`, matched on the supplier's
  name; these are left out of the meat tables), through the same `purchaseLines`, by kind: mini, large, ciabatta. The
  kind is the owner's choice (`data.bunProducts`, by product id: `kind`, and `per` = buns in one unit) or a guess by
  name (`bunGuess`: מיני → mini, ג'בטה/גאבטה → ciabatta, בורגר/לחמני… → large; marked as a guess). A pack counts its buns:
  from its name ("10 יח'", `bunsPerPack`), else the owner's number, else 1 for a unit product. Sold (`bunsSold`): one bun
  per patty, mini for 90 g and large for 220/330 g (lamb included, combos one per patty); one ciabatta per sandwich
  (כריך…); one large per schnitzel burger and per Veggie burger. Burger or sandwich dishes with no bun rule are listed
  apart, never guessed. Gap = bought − sold. The bakery's delivery notes in the range that have no products (`unreadNotes`)
  are listed under the table with a link to each: what they brought is missing from "bought".

## Suppliers and products

- A product line's key is `supplier | normalized description`. The owner's name for it is in
  `data.productAlias`; giving two lines the same name merges them, at one supplier or across
  suppliers. "Not a product" (`data.productHidden`) leaves a line out of the products, prices and
  charts, now and in that supplier's later invoices with the same wording. It is set from the
  products table (ticked rows), from a product's page (one name or all of them) or from the names
  list, and undone in the folded "לא מוצרים" list. It never touches an invoice's totals, and the
  delivery-note check by units still counts the line. What was read is never changed.
- A click on a product (its row, its chip or its point in the chart) opens its details in a row under
  its row in the products table: the names it merges, the invoices each was read in, and every
  purchase. The comparison above shows its charts and numbers. A second click closes it.
- A product is a name and a unit: kg and units are never added together.
- Prices and amounts are shown with VAT, as paid (produce, which has none, as is). Whether the lines read already include
  it is told by the sums (`linesIncludeVat`): lines that add up to the document's total do, whatever the reading said.
- A tax invoice that a credit note of the same total cancels is left out, and so is the credit
  note. A partial credit stays in, as a minus.
- A monthly invoice that sums delivery notes gives its products through the notes, not twice. Notes
  with no prices take each product's price from the invoice that bills them (else the latest).
  The invoice is checked against its notes: by amount, or by units when the notes have no prices.

## The employees' app (`staff/`)

A second app for the employees, at <https://dror1levy.github.io/kanibar-staff/> (its own repo, a copy of `staff/`: see CLAUDE.md; old `/kanibar-manager/staff/` links redirect there), installed on their phones. Adapted from the Puff&Go
shop's employees' app (its `web/stock.html` and `cloud/stock/`): the same layout, cards, sheets, bar below, voice
search, back button and install card; the shop's register, debts, barcodes, store catalog and count were left out.
The look is "grill and charcoal" (owner, 2026-12-18): a charcoal header with a burger, ember buttons, cream pages.

- **Who:** each employee has a personal link (`staff/#k=<key>`), made in the admin app (⚙ settings, "אפליקציית
  העובדים"): add, copy or send by WhatsApp, a tick for active or not (not active: the link stops working), and a role: מנהל, טבח or מלצר (owner, 2026-12-29; one from
  before may have none), or a new link in place of one that others may have (`relink`: the old one stops at once). The link's key and the
  person are kept apart (`employees.js`): shifts, tasks, requests and the wages go by the person, the key of their first link, so a new link
  changes none of them. The role does not limit which place in a shift one is put in. A manager also decides on requests and marks
  shortages ordered / arrived. The owner uses the app through a manager link of their own.
- **Home:** a product search (typing or the microphone), three quick actions (shortage, request, suggestion), tasks
  (as the shop's: for everyone, a person or a shift, maybe by a day) with what needs someone now (an empty shift today,
  open shortages and requests waiting, for a manager), and today's shifts.
- **Shifts:** as the shop's (owner, 2026-12-29): a table of the week, Sunday to Saturday, a row a day (open all week),
  morning and evening side by side. Every shift has a place for a cook (טבח) and one for a waiter (מלצר), shown even when
  empty (`MAIN` in `cloud/staff/shifts.js`), and "+ עוד עובד" adds more people, each in a role (also שליח). A tap on a
  place opens its sheet: put me in, a double shift, or one from the list, with the hours on a clock and a note; replacing
  someone is asked first and keeps the hours and the note. A person has one role in a shift, maybe another in the next.
  The hours start from `USUAL`: a cook 10:30–17:00 and 17:00–23:30, a waiter 11:00–17:00 and 17:00–23:00. The clock
  has only the restaurant's hours (`OPEN`, 10:30 to 01:00 at night), and for the end only those after the start; the server refuses others,
  except one that was there before. With one
  person in a role in both shifts, the morning's end and the evening's start are one hour: one changed, so is the other.
  A double shift is one box over both. Last week can be copied. Every change is logged.
  The owner is not among those who can be put in a shift. Not taken from the shop: its
  holidays and birthdays, closed days, and the notice to the owner's phone.
- **Stock (shortages):** an employee finds a product by text or by voice (Hebrew speech recognition, the best of what
  was heard) and reports it running low or out, with a note; something not on the list is reported in free words.
  One open report a product: a second one updates it. Words used to find a product by a typo or by voice are learned.
  The products are the owner's own list, by category (`staff/products.js`, 2026-12-29): the stock tab opens on the
  categories, a category lists its products, and the search goes over all of them. The owner renamed products whose name
  was read badly from an invoice, so a name there need not be the invoice's product; joining the two is still to come.
  A product the server knows by the same name is reported by its id, any other by its name. The admin app still sends its
  own products (every product line read from the invoices, by `productAlias`, without `productHidden`: `staffProducts`
  in `staffadmin.js`) after each sign-in when they changed; the employees' app uses only the words learned for them.
- **Requests and suggestions:** two tabs. A request is for work tools and other things that are not stock (a
  whiteboard); a suggestion is how to work better. Only employees write them; everyone sees them, adds notes and
  "+1". A manager sets the status: request חדשה → אושרה → הגיע, or לא אושרה; suggestion פתוחה → יושמה, or לא מתאים.
- **Server:** `cloud/staff/` (function `staff`, Firestore in the restaurant's project): `shifts.js`, `requests.js`,
  `tasks.js`, `stock.js`, pure rules with tests (`deno test --no-check cloud/staff/`). The employee's key is sent as
  `x-key`; the admin app's calls carry its Google sign-in, accepted only when issued to the app's OAuth client for
  `OWNER_EMAIL`. Env: `CLIENT_ID`, `OWNER_EMAIL`, `ORIGINS`. A key is a sign-in, so only the owner's calls get keys back;
  employees and managers see each person by an id made from it (`ids.js`). No prices, invoices or money are kept there.
  Nobody is notified by push (there is no native app): the red dots and the home list show what is new.
- **Trying it locally:** serve the folder and open `/staff/?dev` (`&as=avi`, `&as=rona` for a manager): the server's
  rules run in the page, kept in `localStorage['staff-dev']`, with a few sample products.

## Saved data

One JSON file in the restaurant's Drive, in the folder "קניבר - חשבוניות", found by its
`appProperties` (`app=kanibar-invoices`, `role=state`). A copy lives in `localStorage`
(`kanibar-state`); writes to Drive are debounced. The files themselves are stored in Drive, each
with its SHA-256 so the same file is never added twice.

| Field | What it holds |
| --- | --- |
| `invoices` | Every document: what was read, plus the owner's decisions (`excluded`, `approved`, `keep`, `manualDup`, `receiptOk`, category, place, `report`: the two-month report it was moved to, absent when it goes by when it was added), and `deleted` (time) for one in the deleted list |
| `business` | The business's names and ID numbers (only here, never in the code) |
| `supplierAlias`, `supplierCategory`, `supplierLocation` | The owner's short names and defaults for each supplier |. `supplierCategory` is filled by itself: the first category set by hand on a supplier's invoice becomes its default, and the settings button "למד קטגוריות מחשבוניות שטופלו" fills it from past invoices (most common hand-set category, ties skipped, never overwrites)
| `supplierTerms` | The main terms of each signed agreement (platform fees) |
| `productAlias`, `productHidden` | The owner's product names, and lines that are not products |
| `salesReports`, `dishRules`, `meatProducts` | The meat tab: the uploaded items reports (by `from_to_branch`, rows only), the owner's grams for dishes the rules do not know (by `dishKey`), and what each bought product counts as (by product id: `kind`, and `kgPer` for one sold by the unit) |
| `bunProducts` | The bakery's products: what each counts as (`mini`/`large`/`ciabatta`/`none`) and `per`, buns in one unit |
| `people` | The people tab: who was added, the owner's notes and what was ticked off (the summaries are files of their own) |
| `pay` | The wages tab: `people` (name, interval, rates, `since`), `work` (hours) and `paid` (payments), each a map by id |
| `reports` | By report (`2026-11`): `filed`, the time the owner marked it as filed |
| `scanned`, `noteSenders`, `seenFiles`, `lastScan` | What the scans already went through |

To change data outside the page: fetch the state file from Drive, change it, upload it back
(`PATCH upload/drive/v3/files/{id}?uploadType=media`), set `localStorage['kanibar-state']` to the
same JSON, and reload.

## Deploying

Commit and push to `master`; GitHub Pages publishes in about a minute. Raise the
number the scripts share in `index.html` when any script changed (and the stylesheet's own), then check that the new `app.js?v=N` is
served before reloading.
