# ניהול קניבר (Kanibar management)

A web app for the Kanibar restaurant: every invoice, supplier and product in one place.
It runs entirely in the browser (and as an installed app on Android), signed in with the
restaurant's Google account. See [docs/SPEC.md](docs/SPEC.md) for what each part does and how
the data is kept.

**Live:** <https://dror1levy.github.io/kanibar-manager/>. A push to `master` publishes it
(GitHub Pages).

## What it does

- **Collects invoices** from Gmail (attachments, and links to invoices that the server function
  downloads), from delivery notes in the mail, from WhatsApp chat exports and files shared to the
  installed app, and from photos, PDFs or typed entries added by hand.
- **Reads each document** with Gemini (Google AI Studio, free tier): supplier, date, number,
  amounts, VAT and the product lines.
- **Sorts and checks**: categories, duplicates, receipts for invoices already there, documents not
  addressed to the business, and red flags (a receipt with no tax invoice).
- **Shows**: expenses by category, fixed monthly expenses, suppliers by month, delivery platforms'
  income and fees, and suppliers and products over time (quantities, prices, comparisons).
- **Exports** the counted invoices to CSV for the accountant.

## Files

| Path | What it is |
| --- | --- |
| `index.html`, `style.css` | The page and its styles |
| `app.js` | The start alone: wires the page together, signs in, and the listeners that belong to no one part |
| `const.js` | The names, addresses and lists that never change: Google scopes, Drive ids, categories, document types, months. APP stays 'kanibar-invoices': it is how the saved data is found in Drive |
| `state.js` | The data and the screen state, the slots the page is wired to at startup, and the small questions every part asks (is the sign-in fresh, is this the phone's list) |
| `safe.js` | What comes from outside made harmless: which file types may open, where a link may lead, a CSV cell Excel will not run |
| `store.js` | Saving: localStorage, the one folder in Drive with the state file and the files added by hand, and the three-way merge |
| `auth.js` | Signing in with Google and keeping the token fresh |
| `dom.js` | Making elements, formatting numbers, dates and names, icons, and the small shared bits of layout |
| `invoices.js` | What an invoice is: whose it is, its supplier's key, its category and place, the checks, and view(), the list every tab draws |
| `reports.js` | Which period a document belongs to: the filters' picks, the platforms' period, and the two-month reports to the accountant |
| `labels.js` | What a document is marked with: its state, its source, its link to the email |
| `products.js` | The product lines of the invoices and the suppliers they come from: units, names, the list of suppliers and their logos |
| `credits.js` | Which invoice a credit note belongs to, and what was bought after the credits |
| `identity.js` | Who a supplier is, by the owner's hand: giving one a name, splitting a document off it, and joining back |
| `read.js` | Reading a document with Gemini, reading again, and getting a document's file (Drive, a link, the email) |
| `scan.js` | The Gmail scan, and the delivery notes fetched for a supplier |
| `importer.js` | Files that arrive by themselves or many at once: shared to the installed app, a WhatsApp chat export, and what the Android app left in Drive. They wait in a queue and are read one by one |
| `package.js` | The CSV export, and the package for the accountant |
| `shell.js` | The page itself: render() draws it all, with the header, the progress of a running job, the filters and the open tab |
| `nav.js` | Moving between the tabs: the tabs, the sub-tabs of the invoices, and the button that says when Drive was last read |
| `filters.js` | The period, the filters above the lists, and the picker of the report |
| `aside.js` | The documents beside טופלו (to check, not counted, deleted): which they are, in what groups, and what the filters let through |
| `tables.js` | The summary, the invoices' table, the suppliers by month, the fixed expenses, and the documents beside טופלו |
| `phone.js` | The invoices tab on a phone: the rows, the bars and the sheets |
| `panel.js` | The file panel: one invoice with its file, its details and its actions |
| `fileview.js` | Showing files: a PDF's pages, a photo with its marks, and the comparison of a duplicate with its original |
| `dialog.js` | The form that adds or edits an invoice |
| `suppliers.js` | The suppliers and products tabs |
| `supplierpage.js` | One supplier's page: its products, prices and quantities over time, its documents and credits |
| `income.js` | The platforms tab |
| `meattab.js` | The meat tab: what the sales report (דוח פריטים from the POS) says was sold, in kilos, against what the invoices say was bought, and the same for the buns. The rules of the report itself are in meat.js |
| `people.js` | The people tab: what the WhatsApp chats ask for by whose move it is, orders to tick and send, and a page for each person |
| `paytab.js` | The wages tab: what each employee is owed, the unpaid hours, and every payment with the hours it covered |
| `pay.js` | The wages tab's rules: rates, unpaid hours, what a payment covered and what it left, and taking the shifts of the employees' app (tests: `tests/pay.test.js`) |
| `monthtab.js` | The calendar tab: the month in squares with who worked each day, and the hours of a day pressed |
| `month.js` | The calendar tab's rules: whose hours fall on each day, roles and colours (tests: `tests/month.test.js`) |
| `orderpage.js` | An order on its own page: products by supplier or category, dragging, sending |
| `orders.js` | The products of an order in a chat: its groups and lines, and its words for a supplier (tests: `tests/orders.test.js`) |
| `peoplesync.js` | The people tab's data in Drive: the list the phone reads and the summaries it leaves |
| `people.json` | The prompt, the answer's shape and the models of the chat summaries, for the Android app |
| `names.js` | The settings' list of suppliers and their short names, and a supplier's documents that can be joined to another |
| `settings.js` | The settings tab |
| `widgets.js` | The shared controls: the date range, a field edited in place, the supplier box, chips, a supplier's terms |
| `charts.js` | The line charts over time |
| `history.js` | The phone's and the browser's back button |
| `gmail.js` | Gmail search and attachment/link handling |
| `reader.js` | Reading a document with Gemini (AI Studio key kept in the browser) |
| `reading.json` | The end of the prompt, the shape of the answer and the models, for the site and the Android app |
| `platlines.js` | The short lines Gemini reads from delivery-platform documents (`platform_lines`, `PLAT_V`) and the per-platform tables made of them |
| `whatsapp.js` | Unzipping a WhatsApp chat export and matching files to messages |
| `meat.js` | The meat tab's rules: a POS items report (xlsx, read with no library) turned into kilos of beef, lamb and chicken breast per dish |
| `config.js` | The Google OAuth client ID and the server function's address (public by design) |
| `sw.js`, `manifest.webmanifest` | The installed app and the Android share target |
| `staffadmin.js` | The admin app's card for the employees' app: links, managers, and sending the products |
| `staff/` | The employees' app (PWA): shifts, shortages, requests and improvement suggestions, tasks |
| `android/` | The Android app: the site as an app, invoices from WhatsApp's backup, and the summaries of chats |
| `cloud/` | The server function that downloads invoices from email links (`net.js`: public addresses only; `owner.js`: the owner only) |
| `cloud/staff/` | The employees' app's server (Firestore), with its tests |
| `docs/SPEC.md` | How it works and how the data is kept |
| `docs/logo/` | The logo: `build.py` holds the shapes and writes the SVGs and the Android vectors |

## Running it

There is no build step. Open the live address, or serve the folder locally:

```powershell
deno run -A jsr:@std/http/file-server .
```

Google sign-in only works from an origin listed in the OAuth client
(`https://dror1levy.github.io`, plus any local origin added there).

### Checks before a commit

```powershell
deno lint --rules-exclude=no-unused-vars,no-window,no-window-prefix,no-inner-declarations,prefer-const,no-empty,no-cond-assign,no-control-regex,no-explicit-any --ignore=.claude,staff,cloud,android,sw.js,reader.js .
```

When any script changes, raise the one number all of them share in `index.html` (its import map and the `app.js` line),
and for `style.css` its own, so phones load the new version:
`sed -i 's/\.js?v=206/.js?v=207/' index.html`. A new module gets a line in the import map.

## Google Cloud

The restaurant's own project is `kanibar-invoices`, under `info.kanibar@gmail.com`. Always pass
both when using `gcloud`:

```powershell
gcloud functions list --account=info.kanibar@gmail.com --project=kanibar-invoices
```

- **OAuth client (web):** origin `https://dror1levy.github.io`, scopes Gmail read-only and
  Drive `drive.file` (the app sees only files it created).
- **Server function `fetchInvoiceLink`** (`cloud/index.js`): downloads an invoice from a link in
  an email. It accepts only the owner's sign-in token issued to the page's client, and fetches
  only public addresses. Environment: `CLIENT_ID`, `OWNER_EMAIL`, `ORIGINS`.
- **No paid services.** Reading uses AI Studio's free tier with a key the owner pastes into the
  page (kept in the browser's storage, never in the code). Vertex AI is not used.

## Privacy

- The business's ID numbers and the owner's name are never in the code: they are kept in the
  saved data in Drive (`business`), set on the "לבדיקה" tab.
- Bank account details are not stored.
- The saved data is one JSON file in the restaurant's Drive, found by its `appProperties`
  (`app=kanibar-invoices`, `role=state`), with a copy in the browser's `localStorage`.
