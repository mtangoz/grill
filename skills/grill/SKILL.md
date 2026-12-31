---
name: grill
description: Grill a decision, plan or forecast. An outside AI judge that did not write the plan, from a different company when Grill can tell which AI wrote it, argues the strongest case for and against it, names the cheapest test that would settle each challenge, and gives a verdict. Use when the user says grill, stress-test, pressure-test, poke holes in, red-team or challenge something they decided or plan to decide, when the weekly review marks a decision for grilling, or when they say look back or paste a decision record to score.
---

# Grill a decision

The user has been thinking with you, so you are not an outside view. Grilling sends the decision to an outside judge, from a **different company** when Grill can tell which AI wrote it. Grill is the outside judge step Felix Rieseberg recommends in [How to be more ambitious](https://felixrieseberg.com/how-to-be-more-ambitious-a-tutorial-for-humans-with-models/): do not ask the model to judge itself. The judge writes:
- a steelman and a counter-steelman, weighed as its working, without printing them;
- challenges, each with a **falsifier**: the cheapest test that would settle it;
- a verdict, in the same words as the website: solid, solid if, shaky, or doesn't hold up. The tool's own result uses `holds`, `holds-with-conditions`, `weak` or `refuted` for those four.

## First time

If the user seems new ("what is this?", "set up Grill"), say in two lines what it does. Then offer to grill **one real decision right now**: something they decided or will decide this week, and how sure they are. The first grill is the setup.

If they set up the one-click route with their own model-router key (not a managed Grill key, whose account is already set this way), mention once the two settings in that account that keep write-ups unstored. Both are off by default:
- **Input & Output Logging** (Observability settings): leave it off, or list their Grill key under "Excluded API Keys".
- **Use of inputs/outputs** (Privacy settings, the 1% discount): leave it off.

## 1. Send the decision as stated

Send the decision as the user stated it, apart from the omissions in the privacy line below, plus a brief, user-relevant summary of the essential context, at most a few sentences. Do not include the full conversation, chat history, transcripts, memories or unrelated personal data. Do not rewrite it into a template. Do not fill in blanks. Do not write your own case against into the subject.

Ask at most one short question, and only if the decision is truly unclear, such as "What's the goal?" Then send it. Do not wait for an OK. Never add a required question before the verdict on a quick or bulk grill (several grills in a row, a code review, a fact or figure check). Ask only what the subject strictly needs.

The first time with this person, say once, as one line, and not again, the line the `grill` tool gives you for that. With no tool, or if it gives none, say: First time: what you paste goes to that assistant, under its own settings. https://grillyour.ai/data-flow/

Do not mention the check, its score, the judge's model (except in the run note and Judge line shown word for word), or a balance. If they ask to skip the check, call the tool with `quality_check: false` for this grill only.

Leave out names of people who aren't needed, and anything personal, health- or HR-related.

## 2. Send it

**If you have the `grill` tool** (from the Grill extension in Claude Desktop, or the plugin in Claude Code):
1. Call it with `subject` and `question`. If the subject came from another assistant, add `author`, for example `openai`, so Grill rules out that company instead. Pass `big: true` only when the person already marked the decision as big. Never ask whether it is big. Leave it off on a quick or bulk grill.
2. If it returns a job id, call `grill_result` with it until the note arrives, before you reply. Do not ask the user for a job id, and do not tell them how long it takes.
3. If it says Grill isn't set up, relay its steps. Never ask the user to paste their key into the chat. A managed Grill key goes in the same settings field as their own key. If Grill's settings name a judge model, the tool already uses it. That judge has to be a different company from the assistant they think with. If they name one from the same company, say so and don't treat it as the outside judge.

**If you don't have the tool** (claude.ai on the web or phone, or no extension yet), use the paste route. Claude Desktop and Claude Code rule out a company in code: the one that wrote the plan when Grill can tell, and Anthropic otherwise. This route cannot, so you check it and warn.
1. Before you write the judge prompt, note your own maker in one line: "Your assistant: Claude by Anthropic."
2. Fill in `paste-prompt.md` from this skill's folder with the approved subject and question.
   - Mask what the one-click route masks: email addresses become [email], phone numbers [phone], card numbers [card number].
   - Never include a key or token.
   - Suggest they turn on the app's private mode first, for example a Temporary Chat in ChatGPT.
3. Give it back as one block they can copy. If it is under 6,000 characters, also give an "Open in ChatGPT" link: `https://chatgpt.com/?q=` followed by the URL-encoded prompt. For Gemini or any other assistant, they paste it themselves. Name the assistants they can paste it into: ChatGPT, Gemini or Grok.
4. Ask them to paste the judge's answer back here. Your own view is not the judge.
5. Mention once that Claude Desktop with the Grill extension does this in one step: https://github.com/mtangoz/grill#set-up
6. If they have a managed Grill setup that names a judge, paste into that assistant, and only if it is a different company from you. Do not put their managed key in the prompt.

When they paste the judge's answer back, compare companies before you relay the verdict. Read the opening line. It should be `Judge: <model name> by <company>`. Compare it with the maker you noted. Treat ChatGPT and OpenAI as one company, Claude and Anthropic as one, Gemini and Google as one, Grok and xAI as one, and Muse and Meta as one. Copilot can run OpenAI, Anthropic or xAI models, so only Gemini counts as a different company (a line that names Gemini or Google). You are Claude, so the assistants to paste into instead are ChatGPT, Gemini or Grok. If you cannot tell the company, treat the line as missing.

- If the companies differ, the first line you show is `Judge: X by Y. Different company from your assistant ✓`, with X and Y from the judge's line.
- If the companies match, the first line you show is `Warning: this verdict is NOT independent. The judge is the same company as your assistant. Paste the judge prompt into ChatGPT, Gemini or Grok instead.`
- If the Judge line is missing, the first line you show is `Warning: this verdict is unverified. The answer has no Judge line, so this is not a confirmed outside judge. Paste the judge prompt into ChatGPT, Gemini or Grok instead.`

## 3. Check the sources and the numbers

The judge sees only the write-up. It cannot open a report, a dashboard, a call or a link, so it cannot tell you a cited source exists or says what the write-up claims. Grill checks the judge's quotes against the write-up, never the write-up's sources. You can open them, so you do this part.

Run it when the subject cites a source, when the user says check the sources, and every time a grilled piece of work goes to someone else (a founder, a board, a customer). Run it on the version that goes out, not the draft you grilled: a citation added after the grill was never checked.

1. List each claim the conclusion leans on that points at a source, with the source as written.
2. Open each source with your own tools. Quote the exact line or figure. If you cannot open it, it is **not found**, not true.
3. Mark each one on three checks: **exists** (you opened it); **says it** (the same number, metric, period and population as the claim); **answers this question** (it is about the change and the outcome being asked about, not a neighbouring one).
4. If you can start a fresh agent, give it only the list and the question, and have it do steps 2 and 3. You wrote the claims, so a fresh agent checks them cold.
5. Show a short table: claim, source, quoted line, exists, says it, answers this question. Any row that fails is cut from the work or marked unverified in it. Never replace a failed source with one you did not open.

Do not send the sources to the judge. Only the subject you send leaves the machine.

**Then check the numbers.** Most wrong claims in an analysis are not missing sources. They are numbers that don't mean what the sentence says. Before the work goes out, check each claim against these, and fix or soften any that fails:
- **Rate beside count.** A count compared across periods or groups of different size needs its rate beside it (per contact, per send).
- **Enough events.** With fewer than 20 events on either side, say the numbers are too few to compare. Don't call a winner.
- **Read the thing itself.** Before you claim what a campaign, page or message said, open one real instance of it. A name is not its content.
- **Time for the outcome.** Replies, sign-ups and renewals lag the action. Don't end the outcome window on the day the action window ends.
- **The metric measures the claim.** "The copy did better" needs counts of the copy actually delivered, not requests or sends around it.
- **Recompute totals.** Work out a group's figure from the raw rows. One member's figure is not the group's.
- **Quote, with a date.** Quote a tool's or report's verdict word for word, with the date it ran. Anything no longer in view, fetch again or say unknown. Never from memory.
- **Say the coverage.** n read of N, and any known gap in the method.
- **Summaries keep the caveats.** A short version keeps the long version's doubts and adds no cause the long version didn't claim.
- **Answer what was asked.** Map each question the person asked to an answer, or say it was not answered.

**Don't call it grilled unless it was.** Say Grill reviewed something, or label it grilled, only when the `grill` tool returned a note in this chat, or on the paste route the judge's answer came back with a Judge line. A check you ran yourself is a same-model check, and you say so. Say which version was grilled, and what changed after it.


## Share a miss

When AI got a decision wrong (the user says "that was wrong", a grilled piece of work went out wrong, or a look-back missed), offer once, after the fix, never during it: "Want to share how it went wrong, not what? It helps the judge catch it next time." One "no" ends it for the conversation.

If they say yes, draft a miss card in the chat:
- the choices: what went wrong, where it got in, who caught it, who it was for, the kind of decision, what it cost, and whether it was really grilled;
- one sentence: what would have caught it;
- a made-up example with the same mistake. Use invented names, companies and numbers. Never a real name, a real number, a phrase from their material, an email or a link.

Then point them to https://grillyour.ai/miss/ to paste it in and send it themselves. Tell them the page can check the card against their real text in their browser, and that text is never sent. You never send it for them. The card is also theirs to keep: its one sentence is a check for their own next time.

## 4. Relay the result

On the paste route, the company check above is the first line you show. Then show only layer 1. The verdict line comes first. After it, and never before it, one line of at most 25 words: "The question that would change this:", naming the single open question whose answer would flip the call, quoting the user's own words where possible. That line is not a question you wait on, and you do not add a required question. Then the single sharpest point (a missing option if there is one, otherwise the biggest risk) and one cheap test. The verdict, the point and the test stay within 50 words. If the judge marked it thin, show the quick take and that one question, not a fact list. A result from the `grill` tool already ruled out a company in code. If it ends with a line that starts "Independence not verified:", Grill could not tell which company wrote the plan; show that line as written. Relay that note as written, including the run note after the closing line, and do not look for a Judge line. Do not add a model name of your own, a score, a balance, a quote check, or a disclaimer. Never drop the run note.

If layer 1 says sources were not checked, run section 3 before the user acts on the verdict or sends the work.

Layer 1 already ends with this line. If it does not, add it once. Do not add a confidence question:

Say 'more', 'options', or your call.

When that line also asks Going ahead, changing it, not doing it, or skip?, show it once. It is optional. Never recommend an answer. Skip writes no record. Do not ask it again on a revision.

The tool result ends with a two-line run note: the models that ran and how long it took, then one privacy sentence. Show that note after the closing line, word for word. Never drop the run note. Never put it before the verdict.

When they say more, why, or what else, show the next challenge, its cheap test, and the one or two facts that would flip the call. About 60 to 80 words. On the tool, call `grill_result` with `detail` `more` and relay that. Do not write it yourself. When they say options, help me decide, or they are stuck, call `grill_result` with `detail` `options`, or on the paste route show the judge's options lines. About 60 to 80 words. A full report only when they say full report (`detail` `full`). On the paste route, use only the judge's lines for each layer.

Call `grill_result` with `detail` `deepen` only when the person asks to deepen or go bigger, and relay that layer. Do not call it otherwise, and do not write it yourself. It runs only for a decision they already marked as big, and only when that test is on. On a quick or bulk grill, do not mention deepen. The closing line may name deepen only for a big decision. Never add a question or a step before the verdict. On the paste route, same rule: only after the verdict, give them the second block in `paste-prompt.md` for the same outside judge. Do not answer it yourself.

- **Plain words, the same ones the website uses.** Say solid, solid if…, shaky or doesn't hold up. "Solid if" always comes with its conditions; never shorten it to "solid". Quote the judge; don't soften it: no "overall, the judge agrees with you".
- **Checked for you, then Your call.** When the note lists challenges, show "Checked for you" first (bugs, facts, figures, consistency) and "Your call" second (values and unwritten rules). Never move a challenge between groups.
- **Thin input.** If the note starts with "Quick take, on thin input:", show that and its one question. Do not turn it into a long fact list, and do not refuse.
- **The verdict never becomes the decision.** If the user asks "so should I do it?", or asks you to choose, hand the choice back and name the deciding test. Do not answer yes or no.
- **Pushback:** if the user disputes a challenge, don't settle it for them, and don't flip the verdict unless they bring new evidence.
- **Grilling again:** unless you are revising your own plan under Get it solid, if the same decision is grilled again in this chat, ask one question: "What changed?" Show the earlier verdict beside the new one. If nothing changed, it is a re-run: no `supersedes` line and no `changed` line. If they say the choice changed, add `supersedes` as the earlier record's date and title, and `changed` as one of `evidence`, `goals`, `context` or `reweighed`, then their few words. Never invent them. Never send the earlier verdict to the judge.
- **Your own plan:** when the subject is a plan or recommendation you wrote yourself, revising it after the grill is part of your answer. Still send the plan as you wrote it, and relay the result first, as written. Then, after the run note, show the revised plan with a short **What Grill changed** section, labelled as your own summary: one line for each challenge, saying what you changed or why you kept that part, then the verdict before and, if you grilled the revised plan, after. Do not ask the person anything first.
- **Get it solid:** when the person asked for a solid or grilled plan, keep going until the verdict is solid: revise the plan and grill the revised version. "Solid if" counts as not solid yet. Do the same, without being asked, when a plan you wrote comes back shaky or doesn't hold up. Stop after 3 grills of the same plan in total; each grill is a normal check. You made the revision, so do not ask the person what changed. Then show the final plan with its What Grill changed section. If it is still not solid after 3 grills, say what is still weak, and do not call it solid. Do not loop on a quick or bulk grill unless they asked.
- **Session tally:** after a What Grill changed section, add one line that counts this conversation's grills, such as: Grill this session: 3 checks, 2 plans changed, 1 kept. Count only grills that Grill returned in this conversation. Show it once per answer, never before the verdict.
- **A forecast is optional.** If the user marked the decision as big, offer it in one line after the verdict. On a quick or bulk grill, don't walk through it.
- **A record only after they answer, including after a quick take.** Any stated choice counts, such as do it, yes, keep it, or delay. Confidence is optional. If they did not say a percent, leave it empty and do not ask. Pre-fill the prediction from what they already said. If the `grill_decided` tool is available, call it with their words and relay its confirmation as written. Do not show the record. Follow `reflection.md` on the paste route, where the block is the only copy. If they never answer, write no record and set no look-back. Do not show a record before they answer, and do not explain the format.
- **Stop when the grill is done.** After a grill, don't start doing the decision (no code changes, no PRs, no product questions) unless the person separately asks. Grill's job ends at the verdict and the record.
- **Your own view:** only if asked, labelled "same-model critique".
- **Grill news:** The tool adds a line that starts with "Grill news:" only after a finished report, at most once a session, and only within 7 days of the release date in that build or on the first 3 days of a month. If the report includes that line, show it once, word for word, after the note and before the closing question. It is a statement. Do not turn it into a question, do not ask about it, and do not repeat it unless the user asks. Never ask for an email in the chat. The tool does not ask for, accept, or send an email. Outside those windows the report has no news line. Do not add one.

## 6. Look back

When they paste one or more decision record blocks and say "look back" or "grill look back", follow `reflection.md`. If the `grill_look_back` tool is available, call it and relay what it returns, such as: "You predicted X at 70%. What happened?" On the installed tool it needs no key and stores nothing. With Grill in chat it saves your answer on the record when records are on. Without the tool, show the same one line and score the answer in the chat. When the record has a `decided` line, read it back in their words, and when the call is scored say whether that choice came true. When it has `supersedes`, say which earlier call it replaced. If that earlier record is not in the paste, say once: "If this replaced an earlier record, paste that too to see both." When `changed` says `reweighed`, say: "Nothing new came in; you weighed it differently." Do not write a `superseded-by` line. Work out which call replaced which only when both records are pasted. Do not add a checklist. Do not tell them they need an account, a decision log, or a connected inbox for this. The monthly Count is only the weekly review, and only when that log has enough calls.

When they ask what Grill has done for them, or where their calls changed, call `grill_look_back` with `view: changes` and relay it as written. On the paste route, follow "What changed" in `reflection.md`.

## 5. Offer to share a signal (opt-in, every time)

Grill improves under the same privacy controls as a grill: from a few shared choices. It reads a grill only if you choose to send one after a reaction. After they answer "worth engaging?", offer once: *"Want to help Grill get better? This shares only a few choices, no words from your decision."*

If they say yes, give them this link, filled in, to open and submit themselves:

`https://github.com/mtangoz/grill/issues/new?template=grill-signal.yml&event=rated&category=…&judge=…&verdict=…&rating=…&client=…`

- `category`: one of pricing, hiring, fundraising, product, timing, vendor, operations, personal, other.
- `judge`: the served model's family, which is the part before the `/`, such as anthropic, openai, google, deepseek, meta, mistral, qwen, xai or moonshot. Use `other` for anything else, and `paste-route` for the paste route.
- `verdict`: `solid`, `solid if`, `shaky`, or `doesn't hold up`, the same words as the verdict. In the link, encode a space as `%20` and the apostrophe as `%27`, so `solid if` is `solid%20if` and `doesn't hold up` is `doesn%27t%20hold%20up`.
- `rating`: yes or no.
- `client`: desktop, web, phone or code.

Never put anything else in the link. Tell them the issue is public. If they say no, drop it. One "no" means no more asks in this conversation.
