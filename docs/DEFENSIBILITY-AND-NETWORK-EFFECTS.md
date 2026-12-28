# Defensibility and network effects

Written 2026-12-28. This note sits under [STRATEGY.md](STRATEGY.md) and [PRINCIPLES.md](PRINCIPLES.md). If it ever disagrees with either file, those files win. It does not change the kill threshold, the dates, or the policy rules in STRATEGY.md.

## Why cloning the single-call verdict is not the moat

Grill is open source. A single-call verdict can be copied in an afternoon. The verdict is the free sample. It is not the defensible asset.

Do not slow outreach to influencers or savvy users out of clone fear. Cloning risk matters after retention and willingness to pay are proven. Keep lightweight weekly monitoring of lookalike plugins and copied positioning.

Busy founders and teams pay for zero-setup cross-assistant convenience (ChatGPT, Claude, Cursor), a persistent decision log across tools, and outcome look-backs they do not have to maintain themselves.

## Four behavior-gated stages

Later stages wait on behavior, not on a calendar alone. A later stage does not start because an earlier stage felt promising.

### Stage 1. Now through 15 March 2027: retention and direct payment test

Keep zero-setup hosted convenience across assistants, auto-saved decision drafts, and Friday high-stakes look-backs as the sole engineering priority.

The keep, change, or stop rule for the solo record bet stays the kill threshold in [STRATEGY.md](STRATEGY.md). That threshold already names the cohort (the first 30 look-backs by due day), the observation window (14 days after each due day, read on the read day), and the keep, change, or stop rules. Stage 1 does not replace that reading. At today's reach the expected reading on 2027-02-28 is still "not tested: the constraint is reach".

Alongside that reading, run ongoing user-feedback outreach independently, and run structured user testing:

- Present a direct, specific paid offer to repeat users and record conversions and objections. Use channels Grill already has: in-chat after a repeat grill, the account page where prepaid check packs are already sold, and Friday look-back conversations. Any new price or plan still needs the owner, as STRATEGY.md already says.
- Test sharing demand manually without accessing any user's stored private verdicts. Format only a verdict a user explicitly pastes or supplies.
- Ask the first paying user and the next three repeat users whether they want a revocable external link for a real high-stakes decision, to keep that decision private, or to share it inside a private team or project space.

A completed outside payment is a Stage 1 willingness-to-pay signal. It does not by itself open Stage 2.

### Stage 2. Shareable read-only verdict links

**Behavior gate:** 3 or more outside users or influencers share a verdict, with verified recipient engagement under the evidence standard below.

Public posts count when the post is public and recipient engagement is visible without logging into anyone's private account. Private forwards and direct messages count only when the sharer and at least one recipient each independently confirm, in their own words, that the recipient received the verdict and engaged with it, for example by replying, asking a follow-up, or acting on the cheap test. Do not ask for screenshots of private threads. Do not read stored records or private messages. Do not require anyone to post a confidential decision publicly. A user may paste a redacted verdict they choose to supply. If fewer than 3 such verified shares exist by 15 March 2027, Stage 2 does not open.

If the gate is met, ship opt-in, per-decision, revocable read-only verdict links. These sharing-threat controls are required before launch:

- Every decision stays private by default.
- Unguessable high-entropy URLs.
- `noindex, nofollow` and `Referrer-Policy: no-referrer` headers.
- A mandatory pre-share preview that redacts personal information and secrets before a link is created.
- Default 30-day expiry.
- Instant uncached server-side revocation and one-click deletion.
- Updated public privacy and data-flow docs before code ships.

Stage 2 validation includes structured user testing alongside autonomous feedback outreach. Share links can help influencers pass a verdict on. They are one path into later collaboration. They are not the only path.

### Stage 3. Fluid project and team decision spaces

**Behavior gate:** 2 or more real teams or project groups are actively using Grill together across 3 or more decisions each, including private collaboration that never generates a public link, or one or more of those groups commits in writing to a paid team or project pilot.

Teams are often fluid. Freelancers, fractional leaders, consultants, and advisors work across multiple client organizations. Other groups form around one project and then dissolve. Stage 3 is lightweight per-project or per-decision collaboration across organization boundaries. It does not require a single corporate tenant.

The space holds a shared decision log, teammate co-sign and notes on calls, and shared Friday look-backs on high-stakes group decisions. Access is invite-only. A decision stays private to the people invited to that project or decision. Crossing an organization boundary is an explicit invite, never a default. This creates a same-side multiplayer network effect and a switching cost. It also unlocks cross-organization spread: a freelancer or advisor can bring Grill from one client or project to the next.

### Stage 4. Anonymized outcome calibration benchmarks

**Validity gate:** 200 or more opt-in completed look-backs across 30 or more distinct users, with at least 50% cohort completion to guard against self-selection bias, standardized outcome tags, and visible sample-size and confidence floors.

The published figures cover only people who opted in and completed a look-back. They are not inferred from people who never answered. Each published cell shows its sample size and stays unpublished below the stated floor. This is a cross-user data network effect showing how similar high-confidence calls turned out. STRATEGY.md still says not to sell calibration, and not to ship a calibration view, until that file's own rules allow it.

## Revisit triggers

| Piece | Signal or date that triggers a revisit | Action when triggered |
|---|---|---|
| Stage 1 payment and sharing tests | 15 March 2027, or earlier if a paid offer converts or is refused with a recorded objection. The solo-record keep, change, or stop reading stays the STRATEGY.md kill threshold, with its own read day. | Decide whether to keep, change, or stop the payment and sharing tests. Do not treat a payment as proof of sharing demand. |
| Stage 2 shareable links | The Stage 2 evidence standard is met, or 15 March 2027 arrives with fewer than 3 verified shares. | Ship links only if the gate and the sharing-threat controls are met, and only after the public privacy and data-flow docs are updated. Otherwise keep sharing manual. |
| Stage 3 fluid project and team spaces | The Stage 3 gate is met, or structured user testing shows people want private collaboration without public links. | Start invite-only project and team spaces. Do not wait for public share links if private collaboration is the demand. |
| Stage 4 anonymized calibration benchmarks | The Stage 4 validity gate is met. | Publish anonymized benchmarks only for opted-in completed look-backs, with the stated sample-size and confidence floors. |

## Grill status

This plan was grilled 3 times on 2026-12-28. The final verdict was **Solid if**. After 3 checks it is not recorded as solid.

The first check was Shaky. Two challenges were adopted: Stage 1 now names the payment and feedback channels Grill already has, and a completed payment no longer opens Stage 2 by itself. A later challenge was also adopted: Stage 3 no longer depends on public share links.

The second check was Solid if. Its caveat was adopted: Stage 2 now has an evidence standard for recipient engagement that does not require a public post, a screenshot of a private thread, or a reading of stored records.

The third check was Solid if. Its caveats were written into this note after that check, so they have not been grilled again: Stage 1 points at the existing kill threshold for the retention cohort, window, and keep, change, or stop rule; Stage 3 states invite-only access and no default cross-organization sharing; Stage 4 is limited to opted-in completed look-backs. Stage 1 sharing tests stay restricted to user-supplied text. Stored private records are not read.
