# Analytics loop: what PostHog (and friends) are for

Set on 9 Nov 2026. PostHog project capture is **off** live until `GRILL_POSTHOG_KEY` is set on the Vercel project from Grill's own PostHog org (support@grillyour.ai). Never use Kindo's PostHog.

## Question

Where does the funnel leak, and which reversible fix should Monday work pick?

## Five decisions only

1. **Which channel drives visits?** Vercel Web Analytics referrers (readable today) + `/start?ref=` and `/?ref=` Redis tags, one counter per label.
2. **Homepage → Connect?** Redis `start_ref:home` (Connect links to `/start/?ref=home`). Pageview `/` vs `/start` from Vercel is a backup proxy.
3. **/start reach?** Redis `grill:metric:start_views` (every browser view; crawlers, link-preview fetches and non-GET requests are not counted) vs tagged refs. The weekly line lists every start ref label with a count, the fixed labels first. The series breaks at the merge of the 2026-11-13 branch: views before it include crawler and HEAD traffic, and seven more automated clients stop being counted at the same time. A request with no User-Agent is still counted.
4. **Pro interest?** Redis paid-intent (`pricing` / `checkout` / `notify`). `/pricing` has no client analytics (CSP); keep it that way.
5. **Activation / repeat?** For outside accounts, `node scripts/outside-loop.mjs`: people who grilled, who came back, records answers, choices, first grills by app, verdicts a chat collected, follow-ups, second grills, decisions-page visits, the records question shown, sign-ups with no grill call, quick picks, and the kill threshold for the record bet (the usage ladder in [STRATEGY.md](../STRATEGY.md)). It has counted since 2026-11-14, the day after `GRILL_INTERNAL_EMAILS` was set in production, and counts nobody if that setting is ever unset. The Redis funnel and email-test lines from `weekly-metrics.mjs` still include maintainer accounts. Cross-page person funnels are not PostHog's job: the site uses a one-page-load ID on purpose.

## Why PostHog at all

Vercel Hobby can read pageviews, but **custom events return 402**. PostHog (Grill-owned, EU by default, cookieless, no person profile) is the free way to count allowlisted `grillTrack` events once the project key is on. It does **not** replace Redis for activation or Pro interest.

## Monday readout

1. Vercel `aggregate_pageviews` by path and referrer (last 7 days).
2. `node scripts/weekly-metrics.mjs` (paid-intent, start views/refs, funnel, email test). The line `opt-in install pings: N` sits just above the JSON line; it counts only installs whose owner turned usage stats on. The JSON line now carries `date` (the UTC day) and `installPings`.
3. `node scripts/outside-loop.mjs` (outside accounts only). Check the line on the last day the server counted before reading the rest.
4. `node scripts/posthogReadout.mjs` when `GRILL_POSTHOG_PERSONAL_API_KEY` + `GRILL_POSTHOG_PROJECT_ID` exist on the box (none today). Prints pageviews and allowlisted events for 7 days, or exits quietly when not configured.

## Thresholds (directional, low N is fine)

- **Awareness leak:** homepage visitors mostly direct/empty referrer and start views flat → try one channel experiment, not a redesign.
- **Connect leak:** `/` visitors >> `start_ref:home` for a week → grill the homepage CTA copy before adding pages.
- **Activation leak:** start views rise but `funnel_grills` / outside evidenced users do not → fix connect steps, not ads.
- **Pro interest:** paid-intent pricing flat while visits rise → leave pricing alone until activation moves.

5. Most of what moves reach now is waiting on the owner.

## Queued experiments (not shipped; each needs the owner's yes)

One change per week. Revert it if its measure does not move in two weeks. At about one real user, a week of data may not separate signal from noise, so act only on a gap of several counts.

1. **"See a grill first" under the homepage button.** Trigger: the connect leak above (`/` visitors far above `start_ref:home`) for a week. Change: one plain text link under the button, to `/demo/`. Measure: `start_ref:home` plus `start_ref:demo`. It changes the one-button homepage the owner chose, and breaks the site test that keeps `/demo/` off the homepage.

## Shipped experiments

2. **A work decision as the starter prompt.** Shipped 2026-11-19 under the owner's delegation. Trigger: start views rise while outside first grills do not (the activation leak). Change: the fantasy-football starter on /start is a work decision in the person's own words. Measure: `First grills by app` in `node scripts/outside-loop.mjs`. Revert if that measure does not move in two weeks.

3. **A grilled-plan starter on /start.** Shipped 2026-11-22 on the owner's yes (it lands inside experiment 2's two weeks, so the owner's yes overrides one change per week). Change: a second starter under the work-decision one: "Make a plan to hit our launch date, grill it until it's solid, and show me what Grill changed." The work-decision starter stays first and unchanged. Measure: grills per account per day and the share of grills followed by a changed call (grill_decided after or supersedes), from counts only. Read experiment 2's measure with this in mind. Revert if neither moves in two weeks.

## Grill of this plan (9 Nov 2026)

Verdict: **Solid if**.
- Challenge: with PostHog off, a client `cta_connect` event cannot feed the weekly click rate. Fixed: Redis `ref=home` + `start_views` are the source of truth; `page.html` stays free of `grillTrack` (Claude artifact).
- Challenge: a `/start` pageview must not send sensitive query values. Fixed: no client analytics on the `/start` API page; PostHog (when on) already strips the query string on static pages.

## Changes

- 2026-11-22: experiment 3 shipped. /start gains a grilled-plan starter under the work-decision one.
- 2026-11-19: experiment 2 shipped. The /start starter is a work decision. Measure: `First grills by app` in `node scripts/outside-loop.mjs`. Revert if that measure does not move in two weeks.
- 2026-11-13: start views count browser GET views only, so the series breaks at merge. The weekly JSON line gains `date` and `installPings`, and five ref labels. The outside readout is added for activation and repeat. Two experiments are queued, not shipped.
