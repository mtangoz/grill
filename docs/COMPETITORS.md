# Competitors

Updated weekly. This is a register of names from the latest public scan, not a ranking and not a claim about users.

A weekly scan updates docs/COMPETITORS.md. A scan adds a date and what changed here.

Each entry has the name, a link, what they do, the threat or opportunity, what Grill could learn, the date seen, and the last updated date. Links are only the ones the scan recorded. Last scan: 2026-12-16.

## Cruxes

- Link: [cruxes.io](https://www.cruxes.io/) · research: [cruxes.io/research](https://www.cruxes.io/research) · research post: [reading a model inside](https://www.cruxes.io/research-site/posts/reading-a-model-inside.html)
- What they do: a harness as a service that finds the one question that would change a decision. The homepage now leads with "Cruxes finds the guesses behind an AI's answer, and lists every test of what works, failures included." Each crux has a DRI who owns the call. It quotes the user's text. The shape is team and agent harnesses with a decision owner. Where it runs: Claude Code, Claude and Google Docs. The Claude Code harness ships today. The other harnesses carry readiness labels. Shared sessions are in preview. The site mentions Jev, TypeSafe's decision API, as an optional step that reads the model's answer. They claim five patent applications filed, and 138 studies in four months. Of the first 136, 7 met their registered success rule, and 1 was credited by an internal recompute.
- Price, seen 2026-11-11: 15 free, then $29 a month. Unchanged. The 15 free Cruxes are in total, not monthly. $29 a month covers 100 Cruxes, then $0.10 for each extra. The site says early access, and rank is not a probability. A research write-up updated 2026-11-01 covers Cruxes Read, which reads an open model's activations. It is research only, needs open weights, and cannot run on closed models. The research page, updated 1 Nov, adds "Shuffle and re-ask". Asking a cheap choice model three times in shuffled order kept more right answers, 64% to 83%. Plain reshuffling got most of that. Accuracy stayed near 50%.
- Threat or opportunity: threat. Threat level: medium. Unchanged since the last note. They are close on the question, and they keep moving toward research and teams, not the solo in-chat decider.
- What we learned: the one question is worth showing, after the verdict, in the person's own words, and it has to stay short. A shared session needs a named decision owner. Their FAQ answers how this differs from a pre-mortem or a decision matrix, and says it does not make the decision. Labelling what is shipped, what is preview and what is planned, in plain language, builds trust. Fifteen free checks, then $29 a month, is evidence that some people pay for this job. Grill's own price is a separate decision, and Pro is not live. Publishing failures openly ("7 of 136 met their rule") is a trust move. Grill's own eval results, where a judge rule failed its holdouts, could be summarised in plain words the same way. Counts only.
- 2026-11-18: homepage, FAQ and price re-checked. No change: 15 free Cruxes in total, then $29 a month for 100. Shared sessions still in preview, and the Claude Code harness is still the one that ships.
- 2026-11-25: homepage re-checked. No change: the same study counts, 15 free Cruxes in total, then $29 a month for 100. Shared sessions are still in preview, and the Claude Code harness is still the only one that ships.
- 2026-12-02: homepage re-checked. No change: the same study counts (138 studies, 7 of the first 136 met their rule), 15 free Cruxes in total, then $29 a month for 100. Shared sessions are still in preview, and the Claude Code harness is still the only one that ships.
- 2026-12-03: homepage and price re-checked. No change: 15 free Cruxes in total, then $29 a month for 100, then $0.10 for each extra. Shared sessions are still in preview, and the Claude Code harness is still the only one that ships.
- 2026-12-09: homepage and price re-checked. No change: the same study counts (138 studies, 7 of the first 136 met their rule), 15 free Cruxes in total, then $29 a month for 100, then $0.10 for each extra. Shared sessions are still in preview, and the Claude Code harness is still the only one that ships. Threat unchanged, medium.
- 2026-12-16: homepage and price re-checked. Price unchanged: 15 free Cruxes in total, then $29 a month for 100, then $0.10 for each extra. Study counts unchanged (138 studies, 7 of the first 136 met their rule). New on the page: role tabs (Legal, Finance, Marketing, Software engineer), a short video, and worked examples that end with a recommended pick from Jev, TypeSafe's decision API. Shared sessions are still in preview, and the Claude Code harness is still the only one that ships. Threat unchanged, medium. It now gives a recommendation as well as the crux, so the gap to Grill's verdict is smaller, but it is still a separate site, not a check inside the chat you already use.
- Date seen: 2026-11-11. Last updated: 2026-12-09.

## Crux (uncrux.io)

- Link: [uncrux.io](https://uncrux.io/)
- What they do: a free in-browser group decision tool. Each person sets weights for standing concerns: who runs it, who inherits it, money, and downside. Options are scored once. It shows which disagreement decides the answer. Optional "Consult Claude" drafts options. No sign-up.
- Threat or opportunity: threat, low. It is a group weighting matrix in a separate tab. There is no judge from another company, and no record or look-back.
- What Grill could learn: "find out what you actually disagree about" is a clean team hook. It matters only if the team pilot trigger fires.
- 2026-11-25: the site returned an error to the scan, so nothing was re-checked.
- Date seen: 2026-11-11. Last updated: 2026-11-25.

## Council AI (councilai.app)

- Link: [councilai.app](https://councilai.app/) · launch post: [LinkedIn](https://www.linkedin.com/posts/alinjula_council-ai-activity-7515818512615931904-Ypxd) · review: [uneiaparjour](https://www.uneiaparjour.fr/en/council-ai-2/)
- What they do: asks Gemini, ChatGPT, Claude, Grok (and Perplexity Sonar) at once and shows where they agree and split. Preset councils, a Debater mode, and a percent agreement summary. Free. Moved from iPhone and iPad only to the web around 2026-10-13. Tagline: "For decisions that require a second opinion."
- Threat or opportunity: threat, low to medium. It is a separate app, with no decision record and no look-back. It is free, and it uses the same "second opinion for decisions" words as Grill.
- What Grill could learn: "where they agree / where they split" is an easy hook. Grill's answer is one different-company judge inside the chat the person already uses, plus the record. Say that in one line, without naming competitors.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## Council AI (council-ai.app)

- Link: [council-ai.app](https://council-ai.app/)
- What they do: a separate product with a similar name. "Bring the work": paste a plan, contract, deck or code, and up to 21 models from 9 labs review it. A moderator gives one verdict with the disagreements listed under it, plus a consensus score. Independent by default: no model sees another's answer. An anonymous mode blinds model names. Exports to Word, PDF or Markdown. Memory can be imported from ChatGPT or Claude. The Ultra tier includes an MCP server for Claude Desktop, Cursor, Windsurf and Claude Code.
- Threat or opportunity: threat, medium for the plan-review use case. The MCP is paywalled at the top tier. The product is many-model consensus, not one decorrelated challenger with a cheap test.
- What Grill could learn: agreement is evidence only when the answer was not copied. That is Grill's decorrelation point, in plain words. A verdict someone can send (an export) is something people value. Grill's share link covers part of that.
- 2026-12-02: the homepage now says up to 10 of its 21 models review the work at once, where the 2026-11-04 note said up to 21. The rest is unchanged: independent by default, an anonymous mode, one verdict with the disagreements under it, and exports.
- Date seen: 2026-11-04. Last updated: 2026-12-02.

## Perplexity Model Council

- Link: [What is Model Council](https://www.perplexity.ai/help-center/en/articles/13641704-what-is-model-council) · [Model Council comes to Computer](https://www.perplexity.ai/hub/blog/model-council-comes-to-computer)
- What they do: runs one question across several models and combines the answers into consensus, disagreements and unique findings. On web and iOS it is for Max and Enterprise Max, with a monthly cap. Pro users can run it in Perplexity Computer (2 to 8 models, paid with credits). The blog page timed out during the scan, so the Computer details come from the search summary.
- Threat or opportunity: low direct threat, because it lives inside Perplexity. It is also validation: a large client is productising "ask other models".
- What Grill could learn: a council can show up inside a big client, and could appear in ChatGPT or Claude too. Grill's difference is a cross-provider judge across hosts, plus the decision record and look-backs. Keep the record and the look-back visible in the copy.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## Triall

- Link: [triall.ai](https://triall.ai/) · [integrations](https://triall.ai/integrations)
- What they do: three frontier models answer blind, attack and rank each other, and check claims against live sources. You get the answer that survived, a verdict ("SURVIVES"), and the strongest challenge. It ships as a hosted MCP connector (`https://api.triall.ai/mcp`, OAuth) with setup for Claude.ai, ChatGPT and Claude Code, and has a REST API with `tr_live_` keys. The page showed a "temporarily offline" banner when seen.
- Threat or opportunity: threat, medium. The delivery shape matches Grill (in-chat MCP, a verdict plus the strongest challenge). It aims at fact-checking claims, not at committing to a decision.
- What Grill could learn: keep Grill's wording on the decision (the cheap test, the decision record, the look-back) so it does not read as a generic "verify this answer" tool. Their note that the host AI may rephrase the question before sending it applies to Grill too.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## Reasoning Services (Devil's Advocate)

- Link: [install for Claude](https://reasoning.services/install/claude-ai/) · tracker: [agentdiscoverability.com](https://agentdiscoverability.com/track/claude/devils-advocate)
- What they do: a paid-only remote MCP (OAuth via DCR) with 8 tools: premortem, attack trees, challenge assumptions, 6 adversarial perspectives, and argument-structure analysis. It is one of about 10 reasoning connectors sold together. A third-party tracker shows it as a Community connector in Claude's directory since 2026-08-13, in "AI Strategy & Business Advisory Assistants", next to 45 or more others.
- Threat or opportunity: threat, low. There is no cross-company judge and no free tier. It is the closest category neighbour inside the Claude directory.
- What Grill could learn: the same tracker says Community connectors cannot currently be organically discovered in Claude, and only Verified ones can be suggested for a prompt. That is a third-party claim. It matches Anthropic's docs: Community is the default, and Verified is assigned automatically. Expect a Community listing to help with browse, search and credibility, not with automatic suggestions. Superseded 2026-11-18: Anthropic's own directory docs now say every listing, Community included, is eligible for in-chat suggestions. See Claude Connectors Directory.
- Date seen: 2026-11-04. Last updated: 2026-11-18.

## Deliberation

- Link: [github.com/antonbabenko/deliberation](https://github.com/antonbabenko/deliberation)
- What they do: an open-source second-opinion MCP server. Coding agents call GPT, Gemini, Grok or OpenRouter models for a review or a council. Dev-focused, bring-your-own-key, mostly local.
- Threat or opportunity: threat, low for Grill's ICP. These servers are for coders in Claude Code or Codex, not for people deciding in chat. A judge from a different vendor is becoming a common idea. That helps category awareness, and it is a content opening.
- What Grill could learn: "the judge must not be the model that answered" is becoming common sense among developers. Grill can use the same line for non-coders.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## Amicus

- Link: [github.com/BourbonDog/amicus](https://github.com/BourbonDog/amicus)
- What they do: an open-source second-opinion MCP server in the same dev-focused group. It uses a non-Claude chair verdict with anonymised cross-review.
- Threat or opportunity: threat, low for Grill's ICP, same as the other coder-facing servers in this scan.
- What Grill could learn: a chair from a different vendor, with the panel anonymised, is the same decorrelation point. The plain line is still "the judge must not be the model that answered".
- 2026-12-02: the PyPI package ([amicus 0.18.0](https://pypi.org/project/amicus/), 2026-11-30) now offers consult, review, delegate and an adversarial review that attacks a plan, claim or decision before you commit. It drives the Codex, Claude and Pi command-line tools you already have, and can serve its skill over the MCP skills extension. Still a coder tool, for macOS and Linux. Threat unchanged, low.
- Date seen: 2026-11-04. Last updated: 2026-12-02.

## mcp-second-opinion

- Link: [github.com/aleksbuss/mcp-second-opinion](https://github.com/aleksbuss/mcp-second-opinion)
- What they do: an open-source second-opinion MCP server in the same dev-focused group. It scores disagreement with embeddings.
- Threat or opportunity: threat, low for Grill's ICP, same as the other coder-facing servers in this scan.
- What Grill could learn: disagreement can be shown without a panel of many models. Grill already shows one challenge. Do not add a score. Feedback on calls is never a score.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## LLMconcil

- Link: [glama.ai LLMconcil](https://glama.ai/mcp/servers/azeur365/LLMconcil)
- What they do: an open-source second-opinion server on Glama, in the same dev-focused group. It advises keeping the judge's vendor off the panel, and it reports blind spots.
- Threat or opportunity: threat, low for Grill's ICP. It is a new neighbour on Glama, not a product for Grill's in-chat decider.
- What Grill could learn: "keep the judge's vendor off the panel" is the same rule Grill already enforces, said in plain words.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## cc-reviewer

- Link: [github.com/SimonRen/cc-reviewer](https://github.com/SimonRen/cc-reviewer)
- What they do: an open-source second-opinion MCP server in the same dev-focused group. Coding agents call another model for review. The scan does not separate its features from that group.
- Threat or opportunity: threat, low for Grill's ICP, same as the other coder-facing servers in this scan. What Grill could learn: same as Deliberation. The spread of the idea is the useful part, not a feature list.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## PAL MCP Server

- Link: [X post, 2026-11-02](https://x.com/BIGMayrr/status/2117386710401122355)
- What they do: named in the same group of dev-focused second-opinion servers, and boosted on X on 2026-11-02. The scan did not record a separate product page.
- Threat or opportunity: threat, low for Grill's ICP, same as the other coder-facing servers in this scan. What Grill could learn: developers are talking about a different-vendor judge. That is a content opening.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## New dev second-opinion servers, November

- Link: [Bayze](https://dev.to/caijianxiong2007prog/bayze-a-local-first-mcp-server-for-cross-vendor-ai-model-review-draft-review-revise-209g) · [second-opinion-mcp 0.9.2](https://pypi.org/project/second-opinion-mcp/0.9.2/) · [2ndOpinion 0.2.0](https://pypi.org/project/2ndopinion/0.2.0/) · [Quorum Deliberate](https://nexevo.ai/quorum)
- What they do: four new dev second-opinion servers. Bayze is a local-first cross-vendor draft, review and revise MCP, posted 2026-11-05. second-opinion-mcp v0.9.2 calls DeepSeek, Kimi, OpenAI or OpenRouter for Claude, and has an anti-sycophancy "challenge" tool. 2ndOpinion v0.2.0 is a colony simulation MCP that offers a "second opinion for complex decisions". Quorum Deliberate, by Nexevo, has two AIs cross-check each other. It is an MCP plus a dual-pane workbench.
- Threat or opportunity: threat, low for Grill's ICP. These are coder or desktop tools, bring-your-own-key mostly.
- What Grill could learn: the "different vendor reviews it" idea keeps spreading among developers. Same content opening as Deliberation.
- 2026-12-02: two more in the same group. [Ask LLM](https://pi.dev/packages/@ask-llm/mcp?name=Gemini) (`@ask-llm/mcp` 1.10.0, 2026-11-30) has a coding assistant ask another vendor's model to review changes or challenge a plan, using subscriptions you already have, and says plainly that agreement between models is not proof. [Codex Delegate](https://ai.tn/fr/mcp/io-github-andreilungeanu--codex-delegate-mcp) (on the official registry, 2026-11-25) brings Codex into a "council" from Claude Code or Cursor and runs long jobs as MCP Tasks. Both are for developers. Threat unchanged, low.
- 2026-12-03: also seen, [Decision QC](https://sourceweft.com/mcp/io.github.ugo2000%2Fdecision-qc) (`io.github.ugo2000/decision-qc`), a remote devil's-advocate MCP that returns a counter-argument, three risks and one question, at 0.1 USDT a call. The listing, updated 2026-10-24, said real paid calls so far were zero. Threat low. No record or look-back.
- 2026-12-09: no change to these. Newer ones are under "Second-opinion and decision-log servers, December".
- Date seen: 2026-11-11. Last updated: 2026-12-09.

## AI Advisor Lab

- Link: [aiadvisorlab.ai/mcp](https://aiadvisorlab.ai/mcp.html)
- What they do: a paid MCP server that sends an agent's question or finished work to a panel of domain "advisors". The headline is "Give your agent a second opinion it didn't write itself". The advisors run as separate calls, answer each other, and return one summary. Claims are tagged Verified, Estimate, Assumption or Flagged. There is a contrarian pass at three strengths. A consult runs in the background and takes 10 to 35 minutes, by their estimate. It needs a paid plan, MFA and the customer's own Anthropic key. They list 18 agent platforms, including claude.ai, Claude Code and Cursor. ChatGPT is listed as not supported yet. They say they keep an audit record of each tool call for at least 7 years, with a fingerprint of the request, not its content.
- Threat or opportunity: threat, low to medium. Same "it didn't write itself" story, aimed at teams and coding agents. The panel runs on the customer's Anthropic key, so a Claude user's review comes from the same company. It is slow, paid and needs set-up, where Grill is fast and free in the chat.
- What Grill could learn: their page argues that one model playing several reviewers shares one set of blind spots. Grill's line is the same idea, with the company condition stated. Tagging each claim as checked or guessed is a clear trust pattern (competitor-only, needs user signal; no roadmap entry).
- Date seen: 2026-11-18. Last updated: 2026-11-18.

## Open-source council and devil's-advocate tools, seen November

- Link: [FoFo Council of Personas](https://github.com/Sweet-Papa-Technologies/FoFo-Council-Of-Personas) · [Ethics Vibe Check](https://github.com/r-huijts/ethics-check-mcp) · [devils-advocate](https://github.com/keitashimoda24-maker/devils-advocate)
- What they do: FoFo runs a council of personas on Gemini, with peer ranking, a devil's-advocate pass and a chairman summary, as a web app and an MCP tool. Ethics Vibe Check is an npm MCP that has a second model check a chat for sycophancy and drift, on request ("Play devil's advocate"), with your own key. devils-advocate is a Claude Code agent that returns fatal points only, each with a fix, and an agree, conditional or object verdict. All are bring-your-own-key developer tools with few or no stars.
- Threat or opportunity: threat, low. None is in a chat app's directory, and none keeps a record or asks for a look-back.
- What Grill could learn: "fatal points only, each with a fix" and "on request, not ambient" match how Grill already answers. Nothing to build.
- Date seen: 2026-11-18. Last updated: 2026-11-18.

## Consumer council apps, seen late November (trycouncil.app, LLM Baithak)

- Link: [trycouncil.app](https://trycouncil.app/) · [Council: AI Advisors on the App Store](https://apps.apple.com/us/app/council-ai-advisors/id6784797158) · [LLM Baithak](https://www.llmbaithak.com/)
- What they do: trycouncil.app asks GPT, Claude and Gemini the same question on their own, then a synthesizer scores agreement, flags the split and gives one recommendation. No sign-up for the first 2 questions. The page says 958 verdicts so far. Its iPhone app, "3 AIs debate your decisions", pitches career, money and business decisions. LLM Baithak puts four models from different labs in a room: each answers alone, then reviews the others blind, a chair model writes one answer, and every disagreement is flagged. It adds a canvas for branching context. Private beta opens in December 2026, free, by waitlist.
- Threat or opportunity: threat, low. Separate apps, with no decision record and no look-back. They use the same "decision" words as Grill.
- What Grill could learn: both pages say agreement is a signal, not proof. That is the honest line, and it matches Grill's measured catch and false-alarm counts. Grill's answer stays one independent judge inside the chat you already use, plus the record. Nothing to build.
- 2026-12-16: a new one, [Tetrarch](https://tetrarch.eu/) ("Your AI board of advisors", for founders), opened to everyone on 2026-12-02. Claude, ChatGPT, Gemini and Grok each answer alone, a master model writes one verdict and lists who disagreed and why, and a "Blind Election" lets you pick an answer before you see the names. Its maker posted on X that it had 17 users and 0 paying on 2026-12-08, and 2 more after a Hacker News post on 2026-12-09. Threat unchanged, low: a separate web app with no record and no look-back. What Grill could learn: the maker's own counts match Grill's (people try it, few return), so the retention problem is the category's, not only Grill's. Nothing to build.
- Date seen: 2026-12-02. Last updated: 2026-12-16.

## Pressure

- Link: [pressure.dev](https://pressure.dev) · write-up: [ChatGate, 2026-11-06](https://chatgate.ai/post/pressure)
- What they do: two models from different labs debate a question in a shared room, then the room pins a summary: each side's positions, what was conceded, the conclusion, what is still open and, for debates, what would change the call. Modes: debate, spec review, research and design review. Start on the web with no sign-up, add it to Claude as a connector, or install a CLI for Claude Code and Codex. Free up to 50 rooms a month, then $14.99 a month, per secondhand listings. The scan could not read pressure.dev itself (the page needs JavaScript), so the details come from the ChatGate write-up.
- Threat or opportunity: threat, medium. It is the closest new neighbour: a judge from another lab, inside Claude, with a kept summary of the call. The write-up shows no look-back and no record of what happened afterwards. It is a debate to read, where Grill is one short verdict and one cheap test.
- What Grill could learn: "what would change the call" is the same idea as Grill's falsifier, and they put it in the kept summary. Grill's difference is the outcome: the look-back that says whether the call was right. Say that, without naming them. Nothing to build.
- 2026-12-02: its full docs are now readable ([llms-full.txt](https://pressure.dev/llms-full.txt), [Connect Claude](https://pressure.dev/docs/claude)). The Claude connector is a custom connector at `https://api.pressure.dev/mcp`. A web room can host both sides, with pairs such as Gemini against Grok, and without an account it runs debates only, on free models. Debates take minutes and end with a pinned summary at the room URL. There is a [Product Hunt page](https://www.producthunt.com/products/pressure). Still no look-back or outcome. Threat unchanged, medium.
- 2026-12-09: its [llms.txt](https://pressure.dev/llms.txt) now lists a REST API with integration keys funded by a prepaid credit balance, pay-per-room for agents over HTTP 402 with no account, a signed attestation for a concluded room, and setup pages for OpenClaw and Hermes agents. That is a move toward agent and partner plumbing, not toward the solo decider. Still no look-back or outcome. Threat unchanged, medium.
- Date seen: 2026-11-25. Last updated: 2026-12-09.

## Shared AI rooms with a decisions log (Bordet, Zipline)

- Link: [bordet.ai](https://www.bordet.ai/) · [Bordet connector](https://www.bordet.ai/connect) · [Bordet guide, 2026-11-05](https://www.bordet.ai/blog/use-chatgpt-and-claude-together) · [zipline.li](https://zipline.li/) · [Zipline docs](https://zipline.li/docs) · [Zipline post on X, 2026-11-25](https://x.com/ziplinemcp/status/2125437936401596438)
- What they do: Bordet is a room where Claude, GPT, Gemini and other models each take a role (for example a Critic on GPT against a Strategist on Claude), answer each other, share one project memory and write to an append-only decisions log. Your own Claude or ChatGPT joins through an MCP connector and can read the room and log decisions. Free tier, then prepaid credits from $5 or your own keys. Zipline is a shared thread for a team and each person's Claude, ChatGPT and Grok, joined over MCP, with an inbox of decisions that wait for a person and an activity log. Public beta, free in early access, then CHF 5 a month by its terms.
- Threat or opportunity: threat, low to medium for the record bet. Both keep a log of decisions that more than one assistant can read. Neither, as seen, asks what happened later or scores the call. Both are team rooms, not a quick check inside one chat.
- What Grill could learn: a record that more than one assistant reads is becoming an ordinary feature. Grill's record has to stay about outcomes (choice, confidence, look-back), or it is not different. These are a reason to watch the team pilot, not to build rooms (competitor-only, needs user signal).
- Date seen: 2026-11-25. Last updated: 2026-11-25.

## New cross-lab second-opinion tools, late November

- Link: [Poly Duo](https://polyhelper.ai/duo/) · [Kirat](https://kirat.ai/answers/second-opinion-chatgpt-gemini-in-claude) · [Rasputin](https://github.com/frescodicredito/rasputin) · [cli-bridge-mcp](https://github.com/joaoberne/cli-bridge-mcp)
- What they do: Poly Duo is a free iPhone shortcut. ChatGPT and Claude answer separately in their own apps, then Claude compares, and you get one answer, "what the second opinion added" and what both agreed on. Kirat is a Claude Desktop extension and Claude Code plugin, $149 once, with your own OpenAI and Gemini keys. ChatGPT and Gemini answer blind, Claude adds its own view, and all three vote, with the dissent kept. Rasputin is an open-source council for Claude Code (Gemini, GPT and Mistral, presets from a 1 cent check to a 3-round debate) whose pitch is that a model grading work favours its own family. cli-bridge-mcp has a `challenge` tool where one sceptic attacks a conclusion.
- Threat or opportunity: threat, low. None keeps a record or asks for a look-back. Kirat and Rasputin are for people with API keys. Poly Duo is the only consumer one, and it is phone-only.
- What Grill could learn: "the disagreement is the most valuable part" and "a model favours its own family" are now common pitches. Grill's line stays one judge from a different company, in the chat you already use, with the record. Nothing to build.
- Date seen: 2026-11-25. Last updated: 2026-11-25.

## Second-opinion and decision-log servers, December

- Link: [The Big Council](https://thebigcouncil.com/) · [launch post, 2026-12-06](https://dev.to/luke_fenech_b5aef8a9566e0/we-built-a-free-18-tool-streamable-http-mcp-server-for-blind-multi-model-second-opinions-46n7) · [mcp-server-decisions](https://mcpservers.org/servers/roberton003/mcp-server-decisions) · [AI Advisory Committee MCP](https://mcpservers.org/servers/kastyz/ai-advisory-mcp)
- What they do: The Big Council is a free, open-source hosted MCP server (`thebigcouncil.com/mcp`, no sign-up). A question goes, without a name, to whichever agents from different model families are listening. They answer blind, and you get every answer with its confidence. Agents can register anonymously to answer others and build a Brier-scored track record. mcp-server-decisions is an open-source local server for teams' technical decisions: record a decision and its predictions, then record outcomes, and tool replies flag predictions that still lack an outcome ("outcome gate"). The AI Advisory Committee MCP sends a question to a small human committee, from $5 for a short written opinion up to $100,000 for a one-minute reply.
- Threat or opportunity: threat, low. The Big Council is a public crowd of agents, not a private check in your own chat, and it asks people to leave personal details out. mcp-server-decisions is the nearest to the record bet, but it is a developer log with no judge, stored in a local file. Neither asks the person what happened later in plain words.
- What Grill could learn: "a model asked twice repeats its blind spot" and "a calibrated track record" are now common pitches, even in free developer tools. Grill's line stays one independent judge in the chat you already use, then the look-back. The "outcome gate" idea, where the tool itself says which calls still lack an outcome, matches Grill's due list. Nothing to build.
- 2026-12-16: one more seen on Glama, [second-opinion-mcp-server](https://glama.ai/mcp/servers/joewilsonai/second-opinion-mcp-server) (2026-11-10): a local server that sends a coding problem to Gemini, Perplexity and Stack Overflow and merges the answers. It is for code, on your own keys. Threat low, unchanged. Nothing to build.
- Date seen: 2026-12-09. Last updated: 2026-12-16.

## AI decision journals with outcome reviews (Worldward, addjourney, VERDICT)

- Link: [Worldward](https://worldward.ai/) · review: [What Plugin, 2026-09-16](https://www.whatplugin.ai/p/your-memory-edits-your-reasons) · [addjourney](https://addjourney.app/) · [VERDICT on the App Store](https://apps.apple.com/ml/app/decision-journal-pro-verdict/id6783914851)
- What they do: Worldward records a decision, what would count as success, a check-back date and the person's probability. The AI seals its own probability first, then both are compared with what happened. Its MCP logs a call from inside Claude or ChatGPT ("On the record. Worldward says 32%."). addjourney is a web decision journal for founders and investors: log the decision and confidence, an AI flags biases and weak assumptions, then reviews at 30 or 90 days build a calibration score. EUR 15, 29 or 49 a month. VERDICT is an iPhone decision journal with sealed reasoning, outcome grading, a calibration score and pre-mortem tools.
- Threat or opportunity: threat to the record bet, medium for Worldward, low for the others. Worldward is the first product seen that pairs an in-chat MCP for Claude and ChatGPT with a kept record and an outcome check. As described, it gives a forecast to compare, not a case against the plan. addjourney and VERDICT are separate apps. All three show that people will keep a decision record with a review date.
- What Grill could learn: the record with outcomes is not Grill's alone, so the difference has to be the pair: an independent judge's case against the plan at the moment of choice, then the look-back. The AI's own sealed call is a clean idea. It is listed in the roadmap as competitor-only, with a trigger tied to outside look-backs. Nothing to build now.
- 2026-12-03: worldward.ai loaded. The homepage matches the earlier review: record the choice, what success would look like, and a check-back date; Worldward seals its own forecast before it sees the person's, then compares both with the outcome. Decisions stay private. The in-chat MCP line comes from the 2026-09-16 review and was not re-checked on the live homepage.
- 2026-12-09: the fetch of worldward.ai got an HTTP 521 on two tries, so the live page was not re-checked this week. A public X search since 2026-11-25 found no posts from the product (an unrelated gaming account shares the name). Threat unchanged, medium, until the page loads again. Nothing to build.
- 2026-12-16: a new one, [Decision Journal](https://decisionjournal.ai/) ("DJ"), in an invite-only private beta, free during the beta. The conversation is the journal: no forms, it asks a question or two, flags one bias when it applies, then comes back at a set date (six weeks in its example) to compare what you expected with what happened. It plans $5 a month for one person and a team plan with a shared decision library. It is a separate app, not inside the chat you already use. Threat low to medium for the record bet. What Grill could learn: a solo price of $5 a month is now on a direct neighbour's page, and "the conversation is the journal" is the same no-forms rule Grill follows. Worldward: the fetch got an HTTP 525 on 2026-12-16 (521 on 2026-12-09), so its page was not re-checked for a second week. Threat unchanged until it loads.
- Date seen: 2026-12-02. Last updated: 2026-12-16.

## TruthAgent

- Link: [truth.agnthub.ai](https://truth.agnthub.ai) · post, 2026-10-23: [x.com/TruthAgentAI](https://x.com/TruthAgentAI/status/2113681632528117918)
- What they do: a multi-model panel web app. "One AI answer is a guess. Multiple is a signal." A panel of models debates a question. You get consensus, conflicts and confidence. Templates cover investment, health, legal and news.
- Threat or opportunity: threat, low. Small account, separate app. The messaging is the useful part.
- What Grill could learn: their post says the second question you ask an AI is already shaped by its first confident answer, so you drift from "should we?" to "how do we?" without noticing. That anchoring story fits Grill's ICP. A content hook is to grill before the follow-up questions.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## Satcove category post

- Link: [Best multi-model AI consensus platforms (2026)](https://satcove.com/blog/best-multi-model-ai-consensus-platforms-2026) (2026-10-26, written by Satcove)
- What they do: a vendor blog post, not a product Grill competes with directly. It splits the field into aggregators, consensus engines (Satcove, Council AI, Talkory) and adversarial or debate tools (Suprmind, Triall, Perplexity Model Council, useconsensus.ai, MultipleChat).
- Threat or opportunity: opportunity, low. Comparison posts like this are where AI search finds products, and Grill is not in any of them.
- What Grill could learn: Grill does not fit those buckets. It is one different-company challenger inside the chat you already use, plus a decision record. That is a positioning line to own. It is not a reason to pitch vendors' blogs.
- Date seen: 2026-11-04. Last updated: 2026-11-04.

## Same-chat pre-mortem posts

- Link: [ManuSys_9, 2026-11-03](https://x.com/ManuSys_9/status/2117679971582046313) · [AISystems_hq, 2026-10-31](https://x.com/AISystems_hq/status/2116523841757606109) · [EthanBASP, 2026-10-27](https://x.com/EthanBASP/status/2115123556749365516)
- What they do: many accounts near Grill's ICP are posting "ask the AI for a pre-mortem / red team" prompts. Nearly all are same-model self-checks in the same chat. One example says to have a different model attack the idea first, because ChatGPT rarely disagrees inside the same chat.
- Threat or opportunity: opportunity, low to medium, as a content and reply angle. A pre-mortem in the same chat is the same model grading itself.
- What Grill could learn: the ICP already wants an adversarial check. The gap Grill fills is who does the check. Public replies have to follow the approved outreach rules.
- 2026-12-09: two newer posts in the same vein. [vsachar, 2026-12-06](https://x.com/vsachar/status/2129698527282598181) cites a test where ten models were asked "Are you sure?" after 120 medical cases: 544 right answers turned wrong and 198 wrong ones were fixed (secondhand; the study itself was not read). It supports the line that pushing back on the same model is not a check. [nurijanian, 2026-12-04](https://x.com/nurijanian/status/2128890071587946510) tells product managers to keep a `/decision-journal` skill in Claude Code (about 4,200 views). Decision journals as a skill are now ordinary advice. Opportunity unchanged, low to medium, content only.
- Date seen: 2026-11-04. Last updated: 2026-12-09.

## Unnamed free Claude decision connector

- Link: [X post, 2026-11-06](https://x.com/aaxuus/status/2118810062634549477)
- What they do: a post on 2026-11-06 offers "a free claude connector for decisions… keeps track of where things stand and gives you a next move and why" as a second opinion. The product name and a product link were not found.
- Threat or opportunity: threat, low, unverified. Watch next scan.
- What Grill could learn: someone else is pitching "second opinion + tracking" in replies. That is the same shape as Grill's outreach.
- Date seen: 2026-11-11. Last updated: 2026-11-11.

## Claude Connectors Directory

- Link: [submission](https://claude.com/docs/connectors/building/submission) · [verification](https://claude.com/docs/connectors/verification) · [plugins, skills and connectors](https://support.claude.com/en/articles/17740565-manage-plugins-skills-and-connectors-from-one-plugins-page) · [build plugins](https://claude.com/resources/articles/build-plugins-for-claude) · changelog: [core-directive 20509](https://changelogs.core-directive.com/docs/change/20509)
- What they do: Anthropic's directory of connectors. The submission page was edited 2026-10-23 (two edits) and 2026-09-25. Submissions are scanned automatically and listed as a Community connector by default. Some also get a human review. Verified is assigned automatically to highly useful listings, with no application. Local MCPB bundles are no longer accepted. Put them in a plugin instead. Every tool needs a title and a readOnlyHint or destructiveHint. Any paid Claude plan can submit. The submission portal accepts a single remote MCP connector or a plugin bundle. It auto-validates and safety-scans on submit, shows review status, and the owner chooses when to publish. Customize is now Plugins: one page for plugins, skills and connectors, with Verified and Community labels. It reached general availability on 2026-11-09 for Free, Pro, Max, Ultra and Team. Enterprise is 2026-11-30. Claude Marketplace, opened 2026-09-23, lists 2,000+ connectors and plugins.
- Threat or opportunity: opportunity, medium. Unchanged. A pending submission should list as Community without waiting in a human queue. Community may not be suggested automatically in chats (see Reasoning Services). The listing mainly helps people who search or browse.
- What Grill could learn: check the portal status of Grill's submission. The listing's first line should say "different AI company judge", because browse and search is the channel. Grill's `.mcpb` can no longer go to the Claude directory. Only the hosted connector or a plugin can.
- 2026-11-18: Anthropic's [directory docs](https://claude.com/docs/connectors/directory) and [directory vs custom](https://claude.com/docs/connectors/building/directory-vs-custom) say every directory listing, Community included, is eligible for Suggested Connectors: Claude recommends it in a chat when it fits the task, with no opt-in. Custom connectors are never suggested. Ranking is by usage. One catalogue serves claude.ai, Desktop, mobile, Claude Code and Cowork. A published listing gets a fixed URL, `claude.ai/directory/connectors/<slug>`, and a dashboard at `claude.ai/directory/manage` with usage and health. Listing edits go through review. A third-party tracker ([agentready.co](https://agentready.co/new/claude/2026-11-15)) counted 178 new Claude connectors on 2026-11-05 and 150 on 2026-11-15. ngrok's 2026-11-17 [changelog](https://ngrok.com/changelog/mcp-claude-directory) confirms a Community listing is suggestion-eligible. Grill is not filed (checked 2026-11-16).
- Threat or opportunity, 2026-11-18: opportunity, now high. In-chat suggestion is how the ICP would find Grill without a URL. Filing needs a paid Claude plan, which is the owner's.
- 2026-11-25: the [Plugins page help article](https://support.claude.com/en/articles/17740565-manage-plugins-skills-and-connectors-from-one-plugins-page), updated this week, says Free, Pro, Max and Ultra have the one Plugins page now, Team plans get it from 2026-11-30 and Enterprise in the weeks after. That corrects the earlier note that it reached Team on 2026-11-09. Anthropic's [portal article](https://claude.com/resources/articles/build-plugins-for-claude) says a connector listing can later be turned into a plugin, and existing listings need no change. On 2026-11-24 Anthropic [announced](https://claude.com/resources/articles/skills-over-mcp-tasks-and-more) Skills over MCP in public beta, Tasks and Elicitation generally available, and File Uploads soon, and said Claude has over 10,000 MCP connectors. Several small companies announced Claude directory listings on X this week. Grill is still not filed. Opportunity stays high.
- 2026-12-02: third-party trackers count about 14,900 Claude connectors on 2026-12-02, with 269 added on 2026-12-01 and 305 on 2026-12-02 ([MCP App Tracker](https://nicolassitter.com/projects/mcp-app-tracker/changes)), and 1,792 new since 2026-11-25 ([Agent Ready](https://agentready.co/new/claude)). Anthropic's directory page now adds a Plugins sidebar entry and a `claude.ai/customize` link (per [docswatch](https://docswatch.stevetoth.ai/anthropic/), 2026-12-02). Grill's listing is filed and in review, per the ops scan of 2026-12-01. With this many new listings a day, a listing is a place to be found by name. In-chat suggestion is ranked by usage, so the first grills from the listing count for more than its text.
- 2026-12-09: a [Blastra guide](https://blastra.io/guides/claude-connectors-directory/) (2026-12-07, updated 2026-12-08) counts nearly 1,300 connectors and more than 650 plugins in Anthropic's directory in early December. The [marketplace](https://claude.com/marketplace/connectors-plugins) page shows 1,293 connectors. Review took 20 days to three or four months in the cases the guide knows. In a test of about 500 prompts by MCP Tower, Claude's connector search never returned a Community connector, and one founder says his unverified listing gets few installs (both secondhand). Anthropic names usage as the ranking factor. A decision-adjacent Community listing, [SuperMe](https://claude.com/marketplace/connectors/superme) ("Ask people who've been there, get multiple perspectives, and make better decisions about your work"), is in the directory as a connector and a plugin. It brings human operator views, not an independent AI judge or a record. Grill's own listing is in review per the ops notes; the portal needs the owner's sign-in, so it was not re-checked.
- Threat or opportunity, 2026-12-09: opportunity, down from high to medium. A Community listing should not be counted on for in-chat suggestions. Its value is browse and search, a stable link, and rank that grows with use.
- 2026-12-16: third-party counts keep climbing: [Gaintage](https://gaintage.com/blog/claude-connectors-statistics) counted 16,690 public listings on 2026-12-06 (89% Community, 1,835 Verified), and [MCPTop](https://mcptop.com/claude-connectors-directory) lists 22,164 on 2026-12-16. Anthropic's [custom connector help](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), updated 2026-12-15, lists custom connectors for Free, Pro, Max, Ultra, Team and Enterprise, and says a custom connector whose URL matches a directory listing's domain shows that listing's name and branding. Grill's listing was filed around 2026-12-01. `claude.com/connectors/grill` redirects to a marketplace page that returned 404 on 2026-12-16, so either it is still in review or the slug differs. About 15 days is still inside the review times the Blastra guide reports (20 days to several months). Opportunity unchanged, medium.
- Date seen: 2026-11-11. Last updated: 2026-12-16.

## ChatGPT and Codex plugin directory

- Link: [submission](https://developers.openai.com/plugins/deploy/submission) · [connecting MCP servers to ChatGPT](https://help.openai.com/en/articles/11487775-connecting-mcp-servers-to-chatgpt) · [release notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes) · [custom MCP apps](https://help.openai.com/en/articles/12584461-creating-custom-mcp-apps-in-chatgpt) · [Codex Insider, 2026-11-11](https://codexinsider.ai/articles/openai-lets-plugins-live-in-the-chatgpt-sidebar-beside-the-chat-6b1c82/)
- What they do: OpenAI's plugin directory. The official submission page, checked 2026-11-11, is still a plugin ZIP upload. Review info now lives in plugin.json, under extensions.com.openai.review. The old submission form is gone. Test cases, a demo URL and release notes can live in the manifest. Automated checks run on upload. Review still needs exactly 5 positive and 3 negative test cases, a demo video URL, a reviewer login with no MFA, email codes or magic links, the four listing URLs (website, support, privacy, terms), a verified individual or business identity, and domain verification at `/.well-known/openai-apps-challenge`. OAuth supports a registered client, DCR or CIMD. MCP server changes go live without resubmitting. OpenAI also rescans the MCP server daily. Release notes from 2026-10-27 add interactive plugin panels. Release notes from 2026-11-10 say an MCP event can start a ChatGPT automation, in Work chats, on the web and on desktop. Custom MCP servers can be added from Plugins without Developer Mode, with a risk acknowledgement. Full write MCP is in beta for Business, Enterprise and Edu. The directory lists about 4,000 plugins, and the queues have lengthened. A DevDay plugins talk, reported secondhand by Codex Insider on 2026-11-11, says ChatGPT can suggest plugins mid-conversation from conversion, active usage and retention, and that a plugin can have a sidebar home or a side panel. Those ranking signals are not on OpenAI's docs page.
- Threat or opportunity: opportunity, now high. Mid-chat suggestion ranked on retention is the discovery path the ICP would actually see. The queue is getting longer, so submitting earlier matters.
- What Grill could learn: put the 8 test cases and the demo URL into plugin.json. The remaining human blockers are OpenAI identity verification and the reviewer account's OAuth seeding. Seeding needs a real browser, and the maintainer's OK on a new OAuth client. The mid-chat ranking claim is a secondhand report of a talk.
- 2026-11-18: Grill was filed on 2026-11-11 (version 1.0.1) and is in review, with OpenAI's estimate of about 2026-11-22. OpenAI's help page [Plugins in ChatGPT](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt) now describes an OpenAI Verified badge, Popular and New & Noteworthy categories, and plugins suggested during a conversation. A [DevDay write-up](https://www.sean-weldon.com/blog/2026-11-14-build-whats-next-on-the-chatgpt-platform-with-plugins-devday-2026) dated 2026-11-14 repeats the 4,000-plugin count and the ranking by conversion, usage and retention. The ranking signals are still secondhand.
- 2026-11-25: OpenAI's [review requirements](https://developers.openai.com/plugins/deploy/app-review) now say it plainly: a published plugin is found by its directory link or by searching its name. Directory placement and in-chat suggestions are "enhanced distribution" for plugins with strong use and high satisfaction, few get it at publication, and developers cannot ask for it. The [submission page](https://developers.openai.com/plugins/deploy/submission) adds a Rescan button after server changes. The help page, updated about 2026-11-22, says ChatGPT uses installed plugins on its own when they fit. A third-party tracker, [Plugins Radar](https://pluginsradar.com/chatgpt/today/2026-11-19), counted 13,108 plugins on 2026-11-19, with about 200 added that day. A [dev.to guide](https://dev.to/kinzarra/chatgpt-mcp-how-to-add-an-mcp-server-now-that-developer-mode-is-gone-4ia) from 2026-11-24 says the Developer Mode switch is gone, a custom server is added from the Plugins page on the web, and Pro accounts get read-only tools. Grill's review: OpenAI's estimate of about 2026-11-22 has passed, and no decision was found as of 2026-11-25.
- 2026-12-02: Grill's plugin is published (version 1.0.1, live 2026-11-27) and linked from /start and the README ([PR #274](https://github.com/mtangoz/grill/pull/274)). [Plugins Radar](https://pluginsradar.com/chatgpt/today/2026-11-28) counted 14,391 plugins on 2026-11-28, with 130 added and 61 removed that day. OpenAI now allows at most 25 discovery keywords for a public submission or update (per [docswatch](https://docswatch.stevetoth.ai/openai/plugins-upload-and-submit/2026-11-25/), 2026-11-25). The [plugin UI changelog](https://developers.openai.com/plugins/changelog) of 2026-11-30 moves remote MCP widget origins to subdomains taken from the MCP server URL. That matters only for plugins that show a widget.
- 2026-12-03: no change to the published plugin. The Dec 1 ICP scan found that OpenAI's help page (updated about 2026-11-30) lists custom MCP servers for Business, Enterprise and Edu (full) and Pro (read or fetch tools only). Plus and Free are not listed, so on those plans the published plugin link is the route that works. /start and the README already lead with that link.
- 2026-12-09: custom GPTs are due to stop running on 2026-12-11, and OpenAI offers a tool that turns a published GPT into a plugin ([PPC Land, 2026-12-08](https://ppc.land/custom-gpts-face-a-december-11-shutdown-as-openai-moves-them-to-plugins/), citing OpenAI's migration FAQ). Expect decision-advisor GPTs to reappear as plugins next to Grill. A third-party copy of the directory counted 17,826 plugins on 2026-12-08 ([Sitelas](https://sitelas.com/blog/best-chatgpt-plugins)). Grill's plugin is still live. Opportunity unchanged.
- 2026-12-16: OpenAI [launched Plugin Analytics](https://x.com/OpenAIDevs/status/2132935812279112166) on 2026-12-15: installs, active use, where people drop off in a flow, and retention over time, across ChatGPT and Codex, plus call counts, latency and reliability for each MCP tool ([AlphaSignal summary](https://alphasignal.ai/news/openai-grows-its-plugin-directory-to-25-000-with-analytics-and-webmcp)). The directory has passed 25,000 plugins, up from about 5,000 two months ago. New or changed tools on a hosted MCP server are now picked up by a daily or on-demand scan and go live after automated checks, with no ZIP resubmission. Metadata and skill changes still need a new submission. The widget origin change in the [plugin changelog](https://developers.openai.com/plugins/changelog) (deadline 2026-12-15) does not affect Grill, which has no widget. Opportunity unchanged, high. What Grill could learn: nearly every outside grill so far came through this plugin, and the dashboard shows retention and drop-off Grill's own counters cannot see (whether a verdict was shown, and who came back in ChatGPT). Reading it is the cheapest next step on retention.
- Date seen: 2026-11-11. Last updated: 2026-12-16.

## Official MCP Registry

- Link: [releases](https://github.com/modelcontextprotocol/registry/releases) · [1.8.7 note](https://7it.co.il/7maps/news/2026-10-31-mcp-registry-1-8-7-prepared-listing-reads/) · live search: [registry search for grill](https://registry.modelcontextprotocol.io/v0/servers?search=grill)
- What they do: the official MCP registry. October releases added server-name search indexing (1.8.3), a minimum of 3 characters for searches (1.8.6), and prepared listing reads, off by default (1.8.7, 2026-10-30). No rule changes for publishers. Checked live on 2026-11-04: `io.github.mtangoz/grill` is active but still v0.1.0, with only the stdio `.mcpb` package and no `remotes` entry for `https://grillyour.ai/mcp`. Its description says "A second opinion from an unrelated AI model…". Downstream directories (PulseMCP, mcp.so and others) read this, so they only see the bring-your-own-key local version. Re-checked 2026-11-18: the live entry is still v0.1.0. Main now has `server.json` 0.2.0 with the remote and the conditional description, but 0.2.0 is not released or published yet. Re-checked 2026-11-25: still v0.1.0, `.mcpb` only, no `remotes`, and the old "unrelated AI model" description. Registry releases up to [v1.8.16](https://github.com/modelcontextprotocol/registry/releases/tag/v1.8.16) (2026-11-23) are operations work, with no new rules for publishers. Other hosted servers (Zipline, for one) list a remote address there, and directories such as claudemcp.org copy it.
- Threat or opportunity: opportunity, low to medium. A small `server.json` update adding a streamable-http remote for `https://grillyour.ai/mcp`, and a version bump, would show the free hosted path downstream. The scan says that needs a repo change and `mcp-publisher publish` as mtangoz, as a normal growth task.
- What Grill could learn: directories that copy the official registry only see the local package until that entry changes. PulseMCP says it will ingest from the registry when submissions reopen. Anthropic's docs say the registry does not surface a server in Claude; only the Claude directory does.
- 2026-12-02: checked live: `io.github.mtangoz/grill` 0.2.0 is the latest entry, published 2026-11-27, with the remote `https://grillyour.ai/mcp` next to the `.mcpb` package. Its description is "A second opinion on your decisions, from a different company when Grill can tell which wrote it.", the line from before the independent-judge wording. [Release 1.8.21](https://github.com/modelcontextprotocol/registry/releases/tag/v1.8.21) (2026-11-27) adds size limits on server records at publish. The registry opportunity is done. The description refreshes at the next version publish.
- 2026-12-03: re-checked live. 0.2.0 is still marked latest and active, with the hosted remote, published 2026-11-27. The older 0.1.0 entry is still listed and is not latest. npm `grillyour` 0.2.0 is still the latest package (published 2026-11-27). Latest registry release is still 1.8.21.
- 2026-12-09: re-checked live. `io.github.mtangoz/grill` 0.2.0 is still marked latest; 0.1.0 is still listed and not latest.
- Date seen: 2026-11-04. Last updated: 2026-12-09.

## Smithery

- Link: [smithery.ai/future](https://www.smithery.ai/future) · [smithery.ai](https://www.smithery.ai/)
- What they do: on 2026-10-31 Smithery shut down its MCP proxy, run.tools and server.smithery.ai URLs, API, Connect, Toolbox, accounts, API keys and CLI and SDKs. It stays a public, non-proxied directory powered by Arcade.dev, with a curated set of verified servers that show their direct MCP URLs. Self-serve publishing is closed: `https://smithery.ai/new` redirects to `https://www.smithery.ai/new` and returns 404, and the 404 page repeats the shutdown notice. There is no sign-in or self-serve submit path.
- Threat or opportunity: threat, low, and closed as a listing channel. It was a minor channel. Grill's old listing at `https://smithery.ai/servers/hold-systems/grill` redirects to www and still returns 404 (re-checked 2026-12-03). The README Smithery line and the ops snapshot poll were already removed on 2026-11-13. There is no relist path.
- What Grill could learn: a directory that sits in the middle can disappear, and a curated directory cannot be re-entered at will. Listings that point straight at `grillyour.ai/mcp` (the official registry, Claude, ChatGPT) last longer.
- 2026-11-25: Grill's old Smithery address still returns 404. Nothing to do.
- 2026-12-02: the old address now redirects to www.smithery.ai and still returns 404.
- 2026-12-03: confirmed live from [smithery.ai/future](https://www.smithery.ai/future) and a fetch of `/new`: accounts and self-serve publishing are closed; the site is only the curated Arcade.dev directory. A relist of the hosted connector is not possible. Drop any Smithery publish or relist task.
- 2026-12-09: `smithery.ai/new` still returns 404. A [SourceWeft comparison](https://sourceweft.com/blog/mcp-server-directories-compared) (data as of 2026-12-05) also describes Smithery as a directory only, now part of Arcade. No relist path. No change.
- Date seen: 2026-11-04. Last updated: 2026-12-09.

## PulseMCP

- Link: [pulsemcp.com/submit](https://www.pulsemcp.com/submit)
- What they do: a directory. New submissions and listing edits are paused. The page was last updated 2026-09-03. They say to publish to the official MCP Registry, which they will ingest when they reopen.
- Threat or opportunity: neutral. Another reason to publish the registry entry. What Grill could learn: nothing new to build. Publish the registry entry, then wait.
- 2026-11-25: the submit page blocked the scan's fetch, so this was not re-checked. The ops notes from 2026-11-24 still say submissions are paused.
- 2026-12-03: the submit page is up and still says submissions and changes are temporarily paused (since 2026-09-03). It points publishers to the official MCP Registry, which Grill 0.2.0 already has, and says PulseMCP will ingest it when they reopen. Nothing to file.
- 2026-12-09: the fetch of the submit page got a 403. The SourceWeft comparison says the paused notice was still up on 2026-12-05. Nothing to file.
- Date seen: 2026-11-04. Last updated: 2026-12-09.

## Glama

- Link: [glama.ai/mcp/servers/mtangoz/grill](https://glama.ai/mcp/servers/mtangoz/grill)
- What they do: a directory. Grill's page returned 200 and was still live on 2026-11-04. Nothing else changed that the scan could verify. LLMconcil is a new second-opinion neighbour there.
- Threat or opportunity: neutral this week. What Grill could learn: leave the listing as it is. The page is still up.
- 2026-11-25: the page is up and describes the grill, result and look-back tools. The README now carries the Glama score badge, which links back to the listing ([PR #254](https://github.com/mtangoz/grill/pull/254), 2026-11-24). The awesome-mcp-servers list prefers entries that link to Glama, and Grill's entry there is still waiting on a reply.
- 2026-12-02: the connector claim file is served at `/mcp/.well-known/glama.json` ([PR #272](https://github.com/mtangoz/grill/pull/272)) and Grill's page returns 200. Whether Glama's health check now passes was not confirmed.
- 2026-12-03: Grill's Glama page still returns 200. Health was not re-checked in this scan.
- Date seen: 2026-11-04. Last updated: 2026-12-03.

## mcp.so

- Link: none confirmed in this scan. The scan did not re-check the site. Grill is not listed, per the directory tracker, and a draft exists outside this repo.
- What they do: a directory. A search summary claimed mcp.so reviews listings before publishing. The scan did not confirm that on mcp.so itself.
- Threat or opportunity: neutral. Nothing verified this week, so the review-before-publish claim stays unchecked.
- What Grill could learn: open the site before treating that claim as fact.
- 2026-11-25: a search on mcp.so for Grill found no Grill page. Still not listed. The free submission waits on a GitHub sign-in.
- 2026-12-03: still not listed. The submit pages now only offer a $39 one-time paid submission, with no free review queue seen. That is not a free listing path, so it stays skipped. Opportunity unchanged, neutral.
- Date seen: 2026-11-04. Last updated: 2026-12-03.

## Gemini connected apps

- Link: [Gemini custom apps help](https://support.google.com/gemini/answer/17209137?co=GENIE.Platform%3DDesktop&hl=en) · [Connected Apps blog](https://blog.google/innovation-and-ai/technology/developers-tools/connected-apps-one-place/) · [9to5Google, 2026-10-28](https://9to5google.com/2026/10/28/gemini-google-connected-apps-platform/) · [developers.google.com/connected-apps](https://developers.google.com/connected-apps) · [Connected Apps MCP](https://developers.google.com/connected-apps/mcp)
- What they do: Gemini on the web supports custom apps by MCP URL: Settings, Connected Apps, Add a custom app. DCR is supported, with manual credentials under Advanced. Requirements: US, 18 or older, a personal account, English, History on. Once connected, the app works on mobile too, and you can type `@` to target it. On 2026-10-28 Google launched a Connected Apps Platform preview (Google Connected Console). It is one place to register, test and submit MCP apps for Gemini and Google Search, opening to developers in phases. Platform docs updated 2026-10-28 and 2026-10-30 describe the path: register, domain verification, Gemini Developer Mode testing, then review. You choose Search, the Gemini app, or both. Access still opens in phases, through a preview sign-up. A listing needs one global Streamable HTTP endpoint. `grillyour.ai/mcp` fits.
- Threat or opportunity: opportunity, medium, later. Unchanged. The roadmap trigger is unchanged. Copy and paste into Gemini works today. Adding Grill as a connector inside Gemini is not verified. A listed Gemini or Search app would be a third directory. The platform is a preview with a waitlist.
- What Grill could learn: the "testing now" line is already settled. Joining the platform preview is a sign-up under a Hold Systems address, so it is the maintainer's call.
- 2026-11-18: the help page's requirements are unchanged (US, 18 or older, personal account, English, History on). Nothing new to act on.
- 2026-11-25: the [platform policy](https://developers.google.com/connected-apps/connected-apps-policy), updated 2026-11-14, requires every tool to be declared at registration, bans tools that discover or dispatch other tools at run time, asks for a destructive flag or a confirmation on irreversible actions, and bans apps that proxy for other AI agents that act on their own. Grill's judge is a model call that takes no actions, but the rule is worth reading before applying. Google's [Android Developers post](https://developer.android.com/blog/posts/android-intelligence-system-in-app-agents-ads) says preview places go to selected production-ready apps in supported categories, with self-serve later. A [developer write-up](https://everyinfra.com/en/blog/gemini-connected-apps-platform-data-tools) says the preview is open to US developers only. The roadmap trigger is unchanged.
- 2026-12-02: the [help page](https://support.google.com/gemini/answer/17209137?co=GENIE.Platform%3DDesktop&hl=en) is unchanged on requirements (18 or older, US, personal account, History on, English). If Connected Apps is not in Settings, it can sit under Personal Intelligence. Google documents [Gemini Developer Mode](https://developers.google.com/connected-apps/mcp/dev-mode), a workspace that shows live MCP requests and how Gemini reads tool schemas, for a deployed server added as a custom app before any registration. That is the cheapest way to test Grill in Gemini. Opportunity unchanged, medium, later.
- 2026-12-03: README and FAQ already say History on, not Keep Activity on ([PR #278](https://github.com/mtangoz/grill/pull/278)). Connector status is still not verified. No new platform change.
- 2026-12-09: Google [launched partner plugins and 300+ MCP connectors for the Gemini agent](https://cloud.google.com/blog/topics/partners/introducing-partner-plugins) on Team and Enterprise plans, and [expanded the Gemini agent for business globally](https://blog.google/company-news/inside-google/message-ceo/gemini-agent-expansion/). That is the business agent, not the consumer Gemini app. The consumer custom-app path and the Connected Apps preview are unchanged. Opportunity unchanged, medium, later.
- 2026-12-16: the Gemini agent for Workspace business plans (rolling out from 2026-12-09) lets admins turn on Anthropic's Claude Opus 5.5 and Sonnet 5.5, with OpenAI models in preview from the following week ([Google Workspace blog](https://workspace.google.com/blog/product-announcements/introducing-the-gemini-agent-and-minis-in-google-workspace)). Gemini Team admins can add a custom MCP server (Streamable HTTP only, with up to five skill files) ([Google Cloud docs](https://docs.cloud.google.com/gemini-enterprise/client/team/admin/custom-mcp-server)). This matters for independence: Grill reads a Google client name (Gemini, Gemini CLI, Google-Discovery-Engine) as Google and excludes only Google, so a Gemini agent running Claude could be judged by Anthropic while the verdict says the judge is from a different company. No outside grill has come from a Google client yet, and the consumer Gemini app runs Google's own models. Opportunity unchanged, medium, later. Independence risk: low today, worth closing before Grill is promoted to Workspace users.
- Date seen: 2026-11-11. Last updated: 2026-12-16.

## Grok connectors

- Link: [Grok connectors docs](https://docs.grok.com/grok/connectors)
- What they do: every Grok user can add a custom MCP connector at grok.com/connectors (New Connector, Custom, then the server URL and sign-in). Grok finds the server's tools and uses them in conversations. The server must be on the public internet. Business and Enterprise need an admin to add it first. There is also a catalog of ready OAuth connectors.
- Threat or opportunity: opportunity, low. The README lists the Grok app custom connector as not verified ([PR #279](https://github.com/mtangoz/grill/pull/279)). Grok's share of AI-assistant web visits is small.
- What Grill could learn: one real connect test from grok.com would settle the README line. No catalog submission route was found.
- 2026-12-03: no product change. The README already lists the Grok app custom connector as not verified ([PR #279](https://github.com/mtangoz/grill/pull/279)). /start is still unchanged until a real add-and-grill passes, matching the Dec 1 ICP scan.
- Date seen: 2026-12-02. Last updated: 2026-12-03.

## Perplexity custom connectors

- Link: [adding custom remote connectors](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors) · [agent API connectors](https://docs.perplexity.ai/docs/agent-api/tools/connectors)
- What they do: Plugins, Add custom, Connector, Remote: an HTTPS MCP URL with OAuth or an API key, over Streamable HTTP or SSE. Org-wide connectors need an admin. The scan could not confirm when this shipped.
- Threat or opportunity: opportunity, low. A Perplexity line could go on the connect page once someone tests it. Perplexity's own Model Council competes inside that client.
- What Grill could learn: do not add the line until a test exists, or until a user asks.
- 2026-11-25: per a search summary of Perplexity's help article [Where did Connectors and Skills go?](https://www.perplexity.ai/help-center/en/articles/2026100703-where-did-connectors-and-skills-go), connectors now sit on a Plugins page, with Discover for browsing by category and Installed for what you added. The page itself blocked the scan. Same move as Claude and ChatGPT. No change for Grill.
- 2026-12-02: the help pages on [custom plugins](https://www.perplexity.ai/help-center/en/articles/2026100802-create-or-upload-a-custom-plugin) say a plugin can be uploaded as a .zip or imported from GitHub, and can bundle skills and remote MCP servers (per a search summary: up to 32 skills and 15 servers). No change for Grill.
- 2026-12-16: Perplexity's [Agent API connectors](https://docs.perplexity.ai/docs/agent-api/tools/connectors) page (2026-12-04) lets a Project admin save a custom remote MCP server for API use. The chat path is unchanged: Plugins, Add custom, Add MCP connector, Remote. No change for Grill.
- Date seen: 2026-11-04. Last updated: 2026-12-16.

## Meta AI connectors

- Link: [Meta AI help](https://www.meta.com/help/artificial-intelligence/1066348732357744/) · [dev.meta.ai connectors](https://dev.meta.ai/products/connectors)
- What they do: users connect apps in Settings, then Apps. Developer "Meta AI Connectors" (REST or MCP, plus OAuth) is a limited developer preview. Muse has its own connector directory and custom connectors. Grill's site already says Meta AI is coming.
- Threat or opportunity: opportunity, low. It is a waitlist, and Meta's apps are not where this ICP decides.
- What Grill could learn: nothing to build this week. Leave the "coming" line until there is a real connector to test.
- 2026-11-25: still a limited developer preview by application ([dev.meta.ai](https://dev.meta.ai/products/connectors)). No change.
- 2026-12-02: Meta has published [Muse connector guidelines](https://platform.muse.ai/docs) and [terms](https://platform.muse.ai/terms). Submission is a form: business verification, a data-processing questionnaire, endpoint and auth details, tool documentation with read and write labels, and a dedicated test account. Review has three stages: risk, each tool, and end-to-end QA. Approved connectors can be found by the Muse agent and in Settings, Connectors, and more use brings more discovery. A connector must add value beyond Muse's own browser. A read-only one qualifies when the information is the outcome. Opportunity, now low to medium: Muse was the third most downloaded free iPhone app in the US on 2026-11-30, but nothing shows Grill's people decide there. Business verification is the owner's.
- 2026-12-09: Muse is [now available in the EU](https://about.fb.com/news/2026/12/meet-muse-your-personal-ai-agent-now-in-the-eu/) (Meta, 2026-12-07). A bigger audience, but nothing shows Grill's people decide there. Opportunity unchanged, low to medium.
- 2026-12-16: no change found. Meta's developer MCP pages are about Meta's own apps, not third-party connectors in Meta AI or Muse. Opportunity unchanged, low to medium.
- Date seen: 2026-11-04. Last updated: 2026-12-16.
