---
description: Lint, bump the version, commit, push and confirm the live site serves it
---

Deploy the current working tree to https://dror1levy.github.io/kanibar-manager/.

Do this, stopping and reporting if any step fails:

1. Run the lint:
   `deno lint --rules-exclude=no-unused-vars,no-window,no-window-prefix,no-inner-declarations,prefer-const,no-empty,no-cond-assign,no-control-regex,no-explicit-any --ignore=.claude,staff,cloud,android,sw.js,reader.js .`
   Report the errors and stop if there are any. Don't show clean output.
2. If this change touches the UI and has not been tried in a browser yet, say so and stop.
   A push of an untested panel was blocked once. The local-serve routine is in CLAUDE.md.
3. `git status --short` to see what changed. Any script changed: raise the number all the
   scripts share in `index.html` (`sed -i 's/\.js?v=OLD/.js?v=NEW/' index.html`), never one of them alone.
   `style.css` changed: raise its own.
   After raising the number: `deno run --allow-read --allow-write docs/csp.js`, then
   `deno test --allow-read tests/safe.test.js`.
4. Commit with a message in the style of this repo's log: what the user now sees, in a
   sentence, not a list of files. End it with
   `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`.
5. Push to `master`. This publishes the live site, so a permission check may refuse it —
   ask the user and retry on their yes.
6. Poll `https://dror1levy.github.io/kanibar-manager/?x=$RANDOM` with curl until the new
   `?v=` shows (about a minute). Report the live version numbers.

$ARGUMENTS
