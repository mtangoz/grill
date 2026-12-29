# How the pages are built

Each page has one job. `/decisions` shows whether a grill changed the call, then gets a due look-back done. `/account` shows checks left, the settings that change how Grill behaves, and how to leave. The first thing on `/account` is one number: free checks left plus prepaid checks. Under it, a short line says free checks reset on the 1st for a monthly allowance, or that they do not reset for a lifetime allowance, and that prepaid checks carry over when any are left. The pack button is the primary control only when 10 or fewer free checks are left and nothing is prepaid. Otherwise it is a quiet line, "Need more than N a month? Add [pack] checks for [price]" for a monthly allowance, or "Need more than N free checks?" for a lifetime allowance, using that account's own allowance for N, and it opens the same form. The checkbox on that form starts unticked, shows Off or On beside the switch, and is ticked only when auto-add is already on. The sentence above the button names the later pack and the monthly ceiling. The auto-add row and its ceiling appear only after a card has been saved, which happens only when that checkbox was ticked. Saving a setting shows one line, such as "Saved. Decision records are on." A new calendar link says so once; reloading that address does not say it again. If auto-add was already on and this payment's card cannot be read, the page says auto-add stays on the card already saved and this payment did not save a new card. If it was off, the page says auto-add is still off and to tick it on the next pack. The page records the millisecond a checkout starts. An off after that stays off, even in the same second. A checkout that starts after an off still counts as the later choice. How prepaid checks carry over, and the free-allowance sentence ("Free: N checks a month, resets on the 1st. N left this month." for a monthly allowance, or "Free: N checks, once. They do not reset. N left." for a lifetime allowance), sit in a closed disclosure, How checks work. The page does not also show the older completed-grill count, which can disagree with the free-check counter. Settings are three rows: Decision records, calendar look-back reminders, and the weekly email. Each row names the setting, shows On or Off, and has one button that flips it. Detail sits in a disclosure. A CI key section sits after those three rows. It lists each key by its prefix, when it was created, and when it was last used. You can create a key or revoke one. The full key is shown once, from a short-lived cookie, and a later visit does not show it. Under that, the section says how to use the key on a pull request: create a key, save it as the GitHub Actions secret GRILL_KEY, and add a workflow that uses mtangoz/grill/pr-review at a pinned commit. It shows that step from the example and links to the pull request review readme for the full example. That setup copy does not name a price, a subscription, a check count, or a bring-your-own key. The model-router note, the founding-member line, and the email address sit in Account details. Delete account is a disclosure at the very end of the page, after settings, CI keys, and account details. The summary says Delete account ▸. The link inside is red, not a settings button, and it still opens a confirm page. Every signed-in page uses one header: the pitchfork and the word grill link to the homepage, and Your grills and Account stay on that row. It sticks to the top, and the current page is marked. When fewer than 10 free checks are left and there is no prepaid balance, or both are used up, both pages say so and link to `/account#checks`. A free allowance with checks still left shows no such banner, and neither does a low free allowance that still has prepaid checks. `/decisions` still does not show how many free checks are left. A section earns its place by helping that job.

The order on a page is: what needs you now, how your judgement is doing, your records, then the small ways to leave. Settings do not sit above the thing the page is for. Danger sits behind a confirm page.

`/decisions` and `/account` work with no JavaScript: a form posts, and a successful save answers 303. With JavaScript, the same form posts in place, the page updates without jumping to the top, and the pressed button shows that it is saving. A disclosure is a `<details>` element. A confirm is its own page. Adding checks still leaves for the payment page. Deleting the account still leaves for its own page.

## What needs you now

On `/decisions` the first thing, once a decision is saved, is whether a grill changed the call: "N of M grills changed the call", or "No grill is marked as changing a call yet." A Yes on the record, an after mark, or a supersedes line counts. A verdict of "doesn't hold up" is its own row and counts only after Yes. A No tap is stored and does not appear in that summary. A saved challenge kind for a source, a fact, or a figure shows as flagged, and a flag is not proof. Until a look-back is recorded, the unknown, called-out and flagged counts stay off, and so does the percent looked back. In their place the page says how many decisions there are and, when a date is set, the earliest one: "3 decisions. Your first look-back is on 25 Nov: we'll ask how it turned out." With no saved decision, that block is absent. With decisions and no look-back date, it is "3 decisions." Once a look-back counts, one short line under the headline names only the counts that are not zero: "N unknown (impact not confirmed)", "N called out (not a confirmed change)", and "N flagged (not proof)". What Grill changed stays one sentence when a changed-call answer exists. The long before-and-after text sits in a closed disclosure. A ship, a price, a near forecast, a weekly bet, or a hire with a date gets one optional line after the verdict, and only when records are on. A quick take, a burst, a check, and a one-off life choice do not. Once a look-back counts, and with three or more decisions in view, that same impact block has one quieter line under the short count: how many decisions, the percent looked back, and, once three have been looked back, how often the verdict held up. That line is not repeated under the due list. With fewer than three, that line is absent and one sentence says a look-back is due 14 days after the choice. Type and source chips sit above the list. A filter with only one value is hidden. The list is grouped Due, then Open, then Closed. Each record appears once. A row is a short title, the choice on one line, and whether a look-back is due. A long title is shortened at a sentence or a word. The stored title is not rewritten. The page does not show how sure you were. The record page opens with the story, before any buttons: the stored title, the date with the year, what you chose, and what Grill said, as a sentence. For solid if, that sentence is "Solid, if this check holds" and the stored falsifier. For shaky, it names the first stored challenge. A quick take is named as a lighter check. If the choice is a bare yes or numbered replies and the points those answers refer to were not saved, the page says those points were not saved. It does not invent them. The page always shows You chose with the stored words. It does not flag a mismatch from word overlap. If stored fields cannot make it plain that the choice belongs to another decision, it does not guess. Old records keep the title that was saved. Stored challenges sit under "What Grill pushed back on", closed until opened. Until a look-back is answered, the page asks "Did this hold up?" with Held up, Didn't, and Mixed, and shows the prediction when one is stored. After a pick, Log a result is also there: Win so far, Miss so far, or Mixed, plus an optional one-line note. That saves through the same look-back as a chat answer. An early result can be updated later. On the look-back day the page shows that early result and asks to confirm or update it. The empty note box and Save note stay hidden until one of those taps. A note saved on its own does not close the look-back or count it as done. After an answer, the recorded outcome and any note are shown in plain words, never as stored labels such as happened: or note:. The first answer is dated Answered. A later overwrite is dated Changed. The recorded answer replaces the question, and changing it stays under a closed Change this answer disclosure. If the stored choice already ends with a period, the confirmation sentence does not add a second one. A tap before the look-back date is an early read and can be changed. On that date it becomes the outcome. A later tap overwrites it. An early read does not count toward how often the verdict held up until the date. After a look-back answer, one sentence confirms it next to the choice. "Did this grill change your call?" stays on the same screen as a quieter optional line. A one-line note is optional, and only after an answer. Look-back date controls, Share, and Delete sit under More. The page does not add streaks, badges, or scores that treat a missed look-back as a failure. One nudge follows, and only when it would change what you do. Export, JSON and Delete all sit under Settings. The page does not show a dollar cost.

Enforced by: [api/_hosted.mjs](../api/_hosted.mjs) (`renderImpact`, `renderDueAction`, `renderDecisions`, `renderDecision`), test "leads with grill impact from the first saved grill, and the Yes or No tap stays on the record" and test "filters the list by a type taken from the stored words" in [scripts/pages.test.mjs](../scripts/pages.test.mjs), and tests "confirms a look-back in one sentence next to the choice", "shows Mixed and a note in plain words, with no stored labels", and "does not close a look-back on a note alone, and dates a later overwrite as Changed" in [scripts/signedInPages.test.mjs](../scripts/signedInPages.test.mjs).

The records switch and the calendar switch stay under the list.

On `/account`, the weekly email is one settings row. It shows On or Off, and one button turns it off or back on. The email's unsubscribe link turns it off in one click, with no second page. Outcome links in that email open a confirm page on `/decisions`. The page does not record the outcome. The button does, and only when you are signed in.

Enforced by: test "does not email someone who turned it off, and one click from the email turns it off" and test "opens a confirm page from an outcome link and records only on an authenticated POST" in [scripts/impactDigest.test.mjs](../scripts/impactDigest.test.mjs).

Enforced by: test "puts records before the settings, export and calendar, with settings at the bottom under Manage" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

## A record's title

A saved decision's title is the person's own words, in the case they wrote. It is not a section heading, and it is not forced into uppercase. "iPhone launch" stays "iPhone launch". A new title is not cut mid-phrase. On the list, and in the due list, a brief title of about 3 to 8 words is the link to that one record. The full decision text sits under it, collapsed. The record page shows the brief title first, and the stored title in full under it. An older record with no brief title gets one from the first clause of the stored title, with no model call. The look-back date is the day the decision named, when it named one, and 14 days otherwise. That page can change the date, turn the look-back off, or add one back, under More. Any decision can. A look-back note is shown in plain words. The page does not show the stored `note:` label. Share verdict and delete are under More. A link for a record that is not on this account goes back to the list. The page stays signed in.

Enforced by: [api/_pro.mjs](../api/_pro.mjs) (`.record-title`), [api/_hosted.mjs](../api/_hosted.mjs) (`renderDecision`), test "does not uppercase a record title" and test "opens a grill from its title, with the verdict, choice, confidence and look-back" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

A long title with no space wraps inside the card, including at a phone width.

Enforced by: [api/_pro.mjs](../api/_pro.mjs) (`.banner`), test "wraps a long title inside the card style" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

A button, a pill link and an input are at least 44px tall, including the field that shows a new calendar link.

Enforced by: [api/_pro.mjs](../api/_pro.mjs), test "gives a button and an input a 44px tap target" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

Anything the person wrote is escaped. A title is text, not markup.

Enforced by: test "escapes a title instead of rendering it" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

## Dates

A date on a record page includes the year ("15 Jan 2026"), so a look-back in a later year is not read as this year. A list row says Look-back due, or the look-back day with the year. The chat still uses "15 Jan".

Enforced by: [scripts/hostedCore.mjs](../scripts/hostedCore.mjs) (`formatDayYear`), test "formats a record date with the year" in [scripts/signedInPages.test.mjs](../scripts/signedInPages.test.mjs).

A list row says Due once the review date is today or earlier, in UTC. A review date can read as due late in the evening in a timezone behind UTC, and as due just after midnight UTC.

Enforced by: prompt text + review.

## A form comes back as a redirect

A successful form on `/decisions` or `/account` answers 303 to that page. A second identical submit does not change what the first one did. Turning a calendar link on when it is already on does not replace the link. A request that asks to stay on the page gets the updated page instead of that redirect, and still uses the same sign-in and the same form checks.

Enforced by: test "answers 303 after a successful form and leaves a second identical post unchanged" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

A new calendar link is shown once, on the page that follows the redirect. It rides in a short-lived HttpOnly cookie and is not stored. It does not appear on a later visit, and it is not on `/account`.

Enforced by: test "shows a calendar secret only on the one-time page" in [scripts/pages.test.mjs](../scripts/pages.test.mjs). The cookie is in [docs/DATA-LEDGER.md](DATA-LEDGER.md) and [docs/PRIVACY.md](PRIVACY.md).

## Danger

Delete all records, and delete this account, each open a confirm page. The confirm value is the button on that page, not a hidden field. Deleting one record, or one chain, is still one tap.

Enforced by: test "asks on a page before deleting every record or the account" in [scripts/pages.test.mjs](../scripts/pages.test.mjs). One record and one chain staying one tap is prompt text + review.

## Share a verdict

The record page offers Share verdict. That opens a confirm page. The list does not. The page shows the exact words the public page will show, and nothing else from the record. The button POSTs, and the decisions page then shows the link. Stop sharing is a POST. Deleting the record stops the link too. The public page, `/share/<token>`, needs no sign-in. It shows the verdict, one challenge, and a link to grillyour.ai. It is `noindex` and runs no script.

Enforced by: [api/_hosted.mjs](../api/_hosted.mjs) (`handleShare`), tests in [scripts/shareVerdict.test.mjs](../scripts/shareVerdict.test.mjs).

"Delete this chain" is only on a record that replaces another, or was replaced.

Enforced by: test "offers delete this chain only on a record that is in a chain" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

## A way out, in the person's words

A page a person can land on with nothing else to do links back to Grill: a deleted account, an invite-only email, a missed sign-in, and a sign-in that isn't set up. Those pages do not name Clerk, an environment variable, or an allowed-origin setting.

Enforced by: test "gives every dead-end page a way back" in [scripts/pages.test.mjs](../scripts/pages.test.mjs) and test "does not name operator settings on a person-facing page" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

Each of those pages has a specific title, `lang="en"`, a viewport meta, and `noindex`.

Enforced by: test "gives every dead-end page a way back" in [scripts/pages.test.mjs](../scripts/pages.test.mjs).

## Pricing

`/pricing` states the live check offer. 5 free checks for a new account. No card. They do not reset. An account from before this change keeps 100 free checks a month, which reset on the 1st. A usual grill uses 1 check. An unusually long one can use more. The account page shows how many are left. Extra checks are a pack on the account page, 100 for $5 unless the server's pack settings say otherwise. Unused pack checks carry over. Automatic add is off unless you tick it, up to $20 a month, and you can turn it off on the account page. Nothing is charged on its own when it is off. The page runs no script. A view is an anonymous count while subscription billing is off. A visitor who is already signed in sees the same header as the other signed-in pages. A signed-out visit does not. The homepage does not sell a pack.

## An invite code

`/redeem` is for a signed-in person who is not on the invite list. They enter a code, then a confirm page. The confirm value is the button on that page. A code can come from `GRILL_INVITE_CODES` or from a single-use code in the codes store, one per lead. After the code is used, the page says you're in and the next step is a plain link to `/start`. `/start` asks which AI you use. ChatGPT shows four short steps on chatgpt.com, and a short note: Works on chatgpt.com on a computer (the phone app can't add connectors yet). After those steps the page says: Check it ran: look for a Grill tool call in the chat; a real verdict usually ends with a note naming the judge model and the time. If you see neither, ChatGPT answered on its own; add or pick the Grill app and ask again. After the example prompt, the page says: You'll see a Grill tool call in the chat when it runs. No tool call means Grill didn't run. Claude shows a pre-filled add-connector link, and a note that it works on the web, the desktop app and the phone app, the free plan allows only one custom connector, and on a Team plan an owner adds Grill, then each person signs in to Grill themselves. Grok Bot shows the one line that adds `https://grillyour.ai/mcp`, and that it works on the desktop app and the phone app, on Premium, Super and Ultra on The X Subscription, and to check your X plan includes Grok Bot. Cursor and VS Code show the hosted connector at `https://grillyour.ai/mcp`, then the npx setup for your own key. Cursor's note says a desktop connection and a Cloud Agent connection are separate sign-ins. Other AI shows the copy-and-paste steps for Copilot, DeepSeek, Gemini, Muse, Grok and more, and that connecting Grill in Microsoft 365 Copilot needs an admin to add it first, while copy and paste works without that. Consumer Copilot's documented connectors don't include custom servers, so use copy and paste. Other AI says to paste the Grill prompt first, then the example. GitHub PR review shows a link to /account and three setup steps: sign in and click Create a key, save it as the GitHub Actions secret GRILL_KEY, and add `.github/workflows/grill.yml` from the PR review guide. Then one prompt to copy, except GitHub PR review, which hides that prompt. Its script copies that prompt, the server URL, and the ChatGPT tab link, with a clipboard fallback, and selects GitHub PR review when the address has `?ref=pr-review` or the hash `#pr-review` or `#github-steps`. A `?ref=` on `/start` is recorded as a count for that source and is not shown on the page. `/redeem` runs no script. When open sign-up is off, the invite-only message links here. Open sign-up is on in production.

Enforced by: test "asks on a confirm page before a code is used, with no script", test "points the invite-only page at the redeem page", and test "the success page's next step is a plain link to /start, with no script" in [scripts/inviteCode.test.mjs](../scripts/inviteCode.test.mjs), and test "asks which AI, then shows that tool's steps and one prompt" in [scripts/site.test.mjs](../scripts/site.test.mjs).

## A waitlist

Someone without an invite code can join a waitlist from `/start` or the invite wall. The form asks for an email, and the `?ref=` source comes along. A second page asks them to confirm. Nothing is emailed, and joining does not let them in. The thank-you page says they are on the list, and that once they are let in they can use the free option right away in their own AI chat via the connector, with a link to the setup guide. Approving later mints a single-use invite code. They still redeem it at `/redeem`. The pages run no script. Sign-ups are a count the weekly metrics can read.

## Founding members

The first 100 people let in are founding members. `/start` and `/redeem` do not advertise founding spots. After a code is used, and on the account page, someone who already has a number still sees "Founding member #N of 100: Grill is free for you for life." Checkout tells a founding member "You don't need to pay." `/pricing` states the same check offer for everyone. `/pricing`, `/checkout` and `/redeem` run no script. After the heading, `/` and `/start` each show two short lines: Before, Your AI agrees with your plan. A flaw can slip through. After, An independent judge names the case against it, before you send it. `/start` then says "5 free checks for a new account. No card." before the tabs.

## A judge page, when the assistant cannot connect

`/judge` is for a person whose assistant cannot add a connector. `/judge?q=` opens a signed-in page with that decision filled in. The page does not run a grill on GET. The button POSTs, and that runs the same hosted grill as the connector: the same judge, the same caps, and the same choice about records. The first time, the page asks whether to keep records and does not send the decision until they answer. A later grill uses that answer. The verdict is plain text to copy back. A decision over 4000 characters is refused and not sent. The page runs no script.

An optional `from` names the assistant that wrote the decision. It uses the same client list as a connector, including `gemini`, `gemini-cli`, `antigravity`, `Google-Discovery-Engine`, `claude`, `chatgpt`, `grok`, `muse` and `meta`. The page says which company the judge is not from, and the POST excludes that company. The value is a hidden field, so it is sent with the decision. A missing or unknown `from` excludes nobody. The page then shows one line above the button that starts "Independence not verified:", and the copied verdict carries its own line. `from=signin` is still only the sign-in return.

Enforced by: [api/_hosted.mjs](../api/_hosted.mjs) (`handleJudge`), test "shows a prefilled form and does not grill on GET", test "asks before the first send, then grills on the answer and not before", and test "excludes the company named by from, and carries that hint in the form" in [scripts/judgePage.test.mjs](../scripts/judgePage.test.mjs).

## Changes you asked for

On `/contribute`, shipped changes people asked for are listed from `data/contributors.json`. The page source runs no script. The list is written when the site is built. A name or handle is shown only when that entry's `consent` is exactly true. Otherwise the line says "suggested by a tester." Credit names the product feedback only, never a person's own decisions. The list starts empty. A name is added only after that person agrees.

Enforced by: [scripts/contributorsCore.mjs](../scripts/contributorsCore.mjs), test "never renders a name when consent is not exactly true" in [scripts/contributors.test.mjs](../scripts/contributors.test.mjs).

## A public page

A public page is one file in `site/` and one `writePage` call in the build script. It opens with its `<title>`, and the title has the word Grill in it. It has one `<h1>`. It borrows the home page's styles. A new page has no `<style>` and no `<script>` of its own. Three older pages, look-back, start and miss, keep one script each, and a test names them. Its address is one segment with no dot, such as `/how-we-test/`, so the routes that already exist serve it and its Markdown twin. Registering it puts it in the sitemap and in `llms.txt`. The steps are in [CONTRIBUTING.md](../CONTRIBUTING.md), under "Add a page".

The homepage and `/pr-review/` each carry one JSON-LD block in the head. `/check-your-ai/` carries two. The homepage and `/pr-review/` use `SoftwareApplication`. `/check-your-ai/` uses `HowTo` and restates the four checks already on the page, plus `FAQPage` for the three questions already on the page. No other public page has JSON-LD.

Enforced by: [scripts/build-site.mjs](../scripts/build-site.mjs) (`writePage`), test "names Grill in the title of every sitemap page" in [scripts/site.test.mjs](../scripts/site.test.mjs), test "publishes one SoftwareApplication JSON-LD block and no other script" in [scripts/site.test.mjs](../scripts/site.test.mjs), test "publishes HowTo JSON-LD on /check-your-ai/ from the page title, URL, description and four checks" in [scripts/site.test.mjs](../scripts/site.test.mjs), test "publishes FAQPage JSON-LD on /check-your-ai/ for the three questions on the page" in [scripts/site.test.mjs](../scripts/site.test.mjs), test "publishes SoftwareApplication JSON-LD on /pr-review/ from the page title, URL and description" in [scripts/site.test.mjs](../scripts/site.test.mjs), test "writes a markdown twin for every sitemap page, from that page's own words" in [scripts/site.test.mjs](../scripts/site.test.mjs) and test "negotiates markdown for every sitemap page and adds Vary: Accept to the HTML" in [scripts/site.test.mjs](../scripts/site.test.mjs).

No page has an em dash or an en dash. Every page keeps the footer span that says Made at Hold. On a deploy the build writes the live commit into that span, and the build stops if a page has lost it.

Enforced by: test "no page source has an em dash or an en dash, and every one keeps the Hold footer span" in [scripts/site.test.mjs](../scripts/site.test.mjs), test "names the live commit in every public page footer when the deploy provides one, and nothing otherwise" in [scripts/site.test.mjs](../scripts/site.test.mjs) and test "when any page has lost the footer span the live commit is written into" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs).

A number on a page comes from a committed file and is written in when the site is built. It is not typed into the page. `/how-we-test/` shows [data/results.json](../data/results.json) through one marker, and the build stops if the marker or the file is wrong. Counts go in a list, not a table: a list reads well on a phone and in the Markdown twin. A count is written "2 of 6". A rate is shown only when 10 cases or more are behind it.

Enforced by: [scripts/resultsCore.mjs](../scripts/resultsCore.mjs) (`renderResults`), test "is a script-free prose page in the shared chrome, with one marker for the results" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs), test "when the results marker is missing, or is there twice" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs), test "when the results file breaks a rule of its shape, and it names where" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs) and test "shows a rate only when 10 cases or more are behind it, and refuses one under that" in [scripts/resultsCore.test.mjs](../scripts/resultsCore.test.mjs).

A page about a measurement leads with what the judge is and the published counts, and says plainly what Grill does not claim. A count that looks bad sits in the same list as one that looks good, in the same markup. The page ends with one call to action: a link to `/start/` that carries the page's own name, such as `/start/?ref=how-we-test`.

Enforced by: test "opens with the independent judge and the published counts, and does not claim a comparison" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs), test "gives the false alarms and the quotes not found the same weight as the catches" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs) and test "ends with exactly one call to action, tagged for this page" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs).

A sentence that says the judge is from a different company keeps its condition: when Grill can tell which company wrote the plan. A page does not carry a claim about how good the judge is that has not been measured. A list of words not to say cannot catch a new claim in other words. So the whole text of `/how-we-test/` is kept in its test, and a sentence cannot be added to the page without that text being changed too.

Enforced by: test "states the rule in its conditional shape, and no sentence says different company without the condition" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs), test "uses none of the words Grill does not say, promises no date, and shows no rate sign anywhere" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs), test "says these lines and no others, on the page and in its Markdown twin" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs), test "with a later run and a measured comparison, changes these lines and adds no others" in [scripts/howWeTest.test.mjs](../scripts/howWeTest.test.mjs) and, for the other pages, test "public copy does not claim the judge is more accurate before it is measured" in [scripts/claims.test.mjs](../scripts/claims.test.mjs).

`/data-flow/` says where a decision goes on each route, who sees it, and what Grill keeps and for how long. It is written from the code. Each number on it is checked against the constant it comes from, and its whole text is kept in its test, as on `/how-we-test/`, so a sentence cannot be added or dropped without the test changing too. The once-only line in the tool text, the skill and the paste prompt links to it.

Enforced by: test "says these lines and no others, on the page and in its Markdown twin" in [scripts/dataFlow.test.mjs](../scripts/dataFlow.test.mjs), test "has no long dash and none of the words Grill does not say, and every different-company sentence keeps its condition" in [scripts/dataFlow.test.mjs](../scripts/dataFlow.test.mjs) and test "points the once-only line at /data-flow/ in all four places, and keeps the unverified form built from it" in [scripts/dataFlow.test.mjs](../scripts/dataFlow.test.mjs).

`/chatgpt/` is a short page for someone looking for Grill in ChatGPT. The one button is the published plugin link, with no query string. The iPhone and Android note, the by-hand steps and the check-it-ran line are the ChatGPT setup already on `/start`. It links to `/demo/`, `/privacy/` and `/data-flow/`. The ChatGPT option on `/start` links to it.

Enforced by: test "is built, listed for people and agents, links the plugin, and uses none of the banned phrases" in [scripts/site.test.mjs](../scripts/site.test.mjs).

`/pr-review/` is a short page for the GitHub pull request review Action. The button and the Connect Grill link go to `/start/?ref=pr-review`. That address selects GitHub PR review on `/start`, which links to `/account` to create a key. The workflow on the page is `pr-review/example.yml`, pinned to a commit SHA. The page says what the action does, in the words of `pr-review/README.md`: one advisory comment, no labels, the check stays green, and it does not block a merge. It links to `/privacy/` and `/data-flow/`.

Enforced by: test "pastes example.yml and says only what the action does" and test "is built, listed in the sitemap and llms.txt, and has a Markdown twin" in [scripts/prReviewPage.test.mjs](../scripts/prReviewPage.test.mjs).

A new page is looked at 390 px wide, in light and in dark, before it ships.

Enforced by: prompt text + review.

## Script

The judge page and the dead-end pages ship no `<script>`. `/decisions` and `/account` ship one inline script that posts a form in place. Without that script, the same forms still post. The shared response headers are `WELCOME_HEADERS` in [api/_pro.mjs](../api/_pro.mjs): a strict content security policy, no third-party script, no analytics.

Enforced by: test "renders the decisions page with no script" in [scripts/pages.test.mjs](../scripts/pages.test.mjs). The content security policy is prompt text + review in [api/_pro.mjs](../api/_pro.mjs).
