# Pull request automation

Two workflows watch pull requests into `main`. Auto-merge squash-merges a low-risk diff after the required checks pass. Grill CI sends every other diff from an allowlisted author to this repo's own judge and posts the result as one comment.

Both jobs check out the base commit and read the pull request through the GitHub API. Neither checks out the pull request branch, and neither runs that branch's code.

## Auto-merge when green

A low-risk pull request gets the `automerge` label. GitHub then squash-merges it after the required checks pass. Any other pull request loses that label, and auto-merge is turned off.

`scripts/automergeCore.mjs` makes the decision. `.github/workflows/automerge.yml` runs it when a pull request targeting `main` is opened, pushed to, reopened, marked ready for review, labeled, or unlabeled.

A follow-up push runs the check again. If the pull request no longer qualifies, the workflow disables auto-merge.

### When a pull request qualifies

Every rule has to hold.

- It is not a draft.
- The author is listed in `.github/automerge.json`. The list is `mtangoz`, `cursor[bot]` (the Cursor GitHub App, which opens automation and service-account pull requests), `cursoragent` (the Cursor cloud agent account, when it is the pull request author), `claude[bot]` (the Claude GitHub App at `github.com/apps/claude`, which is the login `anthropics/claude-code-action` uses), and `chatgpt-codex-connector[bot]` (OpenAI's ChatGPT Codex Connector at `github.com/apps/chatgpt-codex-connector`, the login that opens Codex pull requests). A pull request Claude Code or Codex opens under `mtangoz` is already covered by that login. Add another agent by appending its GitHub login to `authors` in that file. The classifier reads the file and does not keep its own copy of the list.
- It has neither the `do-not-merge` label nor the `needs-review` label.
- Every changed path is on the safe list below, and no blocked path is touched. A rename counts the old path and the new path.
- The diff is at most 300 changed lines and at most 15 files. Additions and deletions both count.
- Nothing in the diff is high risk. A high-risk path blocks auto-merge even when a safe pattern would also match.

### Safe paths

- `README.md`
- `LEARNING.md`
- `docs/**`, except the privacy note
- New files under `evals/cases/**`. An edit or a deletion of a case does not qualify.
- `site/page.html` only. That file is the onboarding page: the words and the styles, with no script and no request. `site/terms.html` is the terms page. `scripts/build-site.mjs` reads billing settings from `api/_pro.mjs`. `vercel.json` routes `/checkout`, `/pro/auth`, and the other account pages. None of those are copy.
- `.github/ISSUE_TEMPLATE/**`

### Paths that block auto-merge

These block even when a safe pattern would also match. Matching ignores case. `stripe`, `auth`, `key`, and `secret` match anywhere in the path, so `docs/author-guide.md` is blocked because it contains `auth`.

- `api/**`
- `scripts/judge*.mjs` and `scripts/checkCore*`
- `prompts/**`
- `manifest.json` and `server.json`
- `.claude-plugin/**` and `.mcp.json`
- `package.json` and lockfiles (`package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock`, `bun.lockb`), in any directory
- `.github/workflows/**` and `.github/automerge.json`
- `SECURITY.md` and `docs/PRIVACY.md`
- `LICENSE` and `TRADEMARKS.md`, so a license change always waits for a person
- Terms and privacy pages: a file whose name is `terms` or `privacy`, or a folder with that name, including `site/terms.html`

Changes to these workflows and to the classifier are outside the safe list, so a pull request cannot loosen these rules and then merge itself.

### Opt out, or ask for a review

Add the `do-not-merge` label. The workflow removes `automerge` and disables auto-merge. Add `needs-review` for the same stop when you want a person to look. Grill CI also adds `needs-review` when a verdict is shaky or does not hold up. Take the label off and the next run can arm the pull request again, if the diff still qualifies.

A later solid grill clears `needs-review`. Use `do-not-merge` when that pull request should stay unmerged anyway.

Marking a pull request as a draft does not itself start the auto-merge workflow. GitHub will not squash-merge a draft. The next push, label change, or ready-for-review event runs the classifier again.

### What auto-merge writes

On a qualifying pull request it ensures the `automerge` label exists, enables squash auto-merge with `gh pr merge --auto --squash`, and posts one comment that says why the diff qualified. Otherwise it removes `automerge`, runs `gh pr merge --disable-auto` when auto-merge might be on, and updates that same comment with the rule that failed. The comment starts with `<!-- grill-automerge -->`.

## Risk tiers

`classify` returns `low`, `medium`, or `high`.

- **Low.** Every auto-merge rule holds. These pull requests are not grilled.
- **High.** The diff touches a high-risk path, or it changes more than 800 lines. High risk wins over every other signal, including a draft.
- **Medium.** Everything else that is not low: a draft, an unknown author, a blocking label, a path that is merely off the safe list (`package.json`, `.mcp.json`, the classifier, this policy file), or a diff of 301 to 800 lines.

High-risk paths, matched case-insensitively:

- `api/**`
- `scripts/judge*` and `scripts/checkCore*`
- `prompts/**`
- `manifest.json`, `server.json`, and `.claude-plugin/**`
- `.github/workflows/**`
- `SECURITY.md`, `docs/PRIVACY.md`, and terms or privacy pages
- `LICENSE` and `TRADEMARKS.md`
- A path containing `stripe`, `auth`, `key`, `secret`, or `payment`. `docs/author-guide.md` is high because it contains `auth`. `docs/payments.md` is high because it contains `payment`, and it does not auto-merge even though `docs/**` is otherwise safe.

A diff over 4,000 changed lines, or a diff body over 500,000 characters, is still high or medium, and Grill CI skips the judge. The caps live in `.github/automerge.json` (`highChangedLines`, `grillSkipChangedLines`, `grillSkipDiffChars`, `diffCharBudget`).

## Grill CI

`.github/workflows/grill-pr.yml` runs on `opened`, `synchronize`, `ready_for_review`, and `reopened` for a pull request into `main`. The job runs only when the pull request is not a draft and its head repository is this one. Forks are skipped because secrets are not available to them. Authors outside the allowlist are skipped with no comment.

The job checks out `github.event.pull_request.base.sha` and runs `scripts/grillPr.mjs` from that commit. The script reads the title, body, and changed-file list with `gh`, and the diff with `Accept: application/vnd.github.diff`. It writes a subject file under the runner temp directory and deletes it after the judge returns.

The subject tells the judge what the pull request claims (title and body), the risk tier and why, the changed files, and the diff. A diff that fits in 24,000 characters is one judge call. A longer diff is split on file boundaries into parts of about 24,000 characters, at most 6 parts. Each part includes the title, the description, and the full changed-file list. Higher-risk code is sent before tests, docs, and generated files. If the diff needs more than 6 parts, the comment names the files that were not reviewed. Set `chunkedDiff` to false in `.github/automerge.json`, or set `GRILL_CHUNKED_DIFF=0`, to use one read that cuts the diff at 24,000 characters. Secret-shaped strings and contact details are stripped before the judge sees the text. The question passed to `scripts/judge.mjs` is: "Should this PR be merged as is? What could break, what's untested, and what's the cheapest check before merging?" When the diff is split, each part is asked about that part instead, because one part can't answer for the whole pull request. The judge is told that code or tests that may live in another part, or CI test output not pasted into the diff, are not problems on their own. If the full changed-file list shows no test files, and tests would normally be expected for the change in that part, missing tests are still a real finding. The judge is also told to rate a real defect as severely as it would in a full review.

The judge runs with `OPENROUTER_API_KEY` set from the repository secret `GRILL_CI_OPENROUTER_KEY`. If that secret is missing, the job posts one comment that Grill CI is not configured and exits successfully. That comment does not record the head SHA, so the next push grills the pull request once the secret exists.

### Who is excluded from judging

Grill CI does not pin a judge model. It asks OpenRouter's Auto Router, `openrouter/auto`, and tells that router which one company to keep out. The excluded company is only the company of the model that wrote the pull request. The login map is `authorFamilies` in `.github/automerge.json`.

| Author | Writing model | Excluded |
| --- | --- | --- |
| `claude[bot]` | Anthropic | Anthropic only. A Grok or other non-Anthropic judge is fine. |
| `chatgpt-codex-connector[bot]` | OpenAI | OpenAI only. |
| `mtangoz`, `cursor[bot]`, `cursoragent`, or any other login, with a `Written-by-model` line | The vendor in that line | That vendor only. |
| A login that does not name a company, and no `Written-by-model` line | Unknown | Nothing. `--author none` excludes nothing, and does not fall back to excluding Anthropic. |

A login that does not name a vendor can say which model wrote the pull request with one line in the body. The line is honoured for every such author, including `mtangoz`, `cursor[bot]`, and `cursoragent`:

```
Written-by-model: anthropic/claude-opus-4
```

That vendor is then excluded. A `Written-by-model` line does not override `claude[bot]` or `chatgpt-codex-connector[bot]`, because those logins already name the writing company.

`--author` names one family, and it replaces judge.mjs's default Anthropic exclusion. When the author company is known, that company is the family passed to `--author`. When it is unknown, Grill CI passes `--author none`, which excludes nothing.

The judge asks `openrouter/auto` with that company excluded. If the router still serves the excluded company, the judge retries that same router and then exits with an error instead of returning the verdict.

After the run, Grill CI reads the model that actually answered, when a verdict did come back. When a company was excluded, the comment shows `Author model vendor: X, judge: Y (different company ✓)`. If that vendor is the excluded company, the comment is marked NOT decorrelated, the pull request gets `needs-review`, and the job fails. A failed check is not treated as already grilled, so a later run tries again. When the author model is unknown, the comment says so, independence isn't verified, and it suggests adding a `Written-by-model` line. That case does not fail the job.

### What Grill CI writes

One comment, marked `<!-- grill-ci -->`. A later push updates that comment instead of posting another. The comment carries the verdict (`solid`, `solid if`, `shaky`, or `doesn't hold up`), the challenges and the cheapest check for each, the model that answered, the cost, and the risk tier.

A finished grill, a size skip, and a low-risk follow-up that replaces an older grill comment record the head SHA. The same SHA is not sent to the judge again. A degraded run is posted as "no review" and changes no labels.

Labels:

- `shaky` or `doesn't hold up` adds `needs-review` and removes `grill-solid`. `needs-review` is a blocking label, so auto-merge turns off.
- `solid` or `solid if` adds `grill-solid` and removes `needs-review`, when the review was a single part and every file was reviewed. `grill-solid` does not make the pull request low risk. A review split into more than one part, or one that left files unread, removes `grill-solid` and does not clear `needs-review`. A shaky result still adds `needs-review`.
- A low-risk follow-up does not clear labels. Remove `needs-review` yourself if that diff should auto-merge.

The verdict is advisory. The job passes for a solid verdict and for a shaky one. It fails when the judge run errors, and it fails when the model that answered is from an excluded company. It does not block merging unless branch protection is later told to require it. `needs-review` still blocks auto-merge.

## What the pull request template asks for

`.github/pull_request_template.md` asks the author for two things that no workflow can do.

- **The writing model.** The template has a line `Written-by-model: <vendor>/<model>`. Replace the placeholder with the model that wrote the change, such as `anthropic/claude-opus-4`. Grill CI uses it to keep that company out of the judge. The rules are under "Who is excluded from judging" above. Left as the placeholder, or deleted, the line names no model. Grill CI then knows the company only when the login names it, or when the head branch starts with `claude/` (Anthropic) or `codex/` (OpenAI). Otherwise it excludes nothing, and its comment says independence isn't verified. An agent that opens a pull request through the API does not get the template, so it has to add the line itself.
- **IndexNow, after a page change.** Once a change to a public page is merged and live, run `node scripts/indexnow.mjs` by hand. It reads the live sitemap and prints what it would send. `--send` posts it. No workflow runs it.

## Repository settings

1. In **Settings → General → Pull Requests**, turn on **Allow auto-merge** and **Allow squash merging**.
2. On `main`, require status checks before merging. From `.github/workflows/ci.yml`, require these check names:
   - `test (20)`
   - `test (22)`
   The `test` job's matrix is `node: [20, 22]`, and GitHub publishes each cell under that name. Do not require the `automerge` job (`gate`) or the Grill CI job (`grill`).
3. Leave required reviews off if low-risk pull requests should merge with nobody approving. A required review holds auto-merge until someone approves.
4. Add a repository secret named `GRILL_CI_OPENROUTER_KEY` with an OpenRouter API key. Grill CI reads it as `OPENROUTER_API_KEY` for `scripts/judge.mjs`.

Fork pull requests run with a read-only token, so auto-merge cannot arm them, and Grill CI does not start. Until `scripts/automerge.mjs` or `scripts/grillPr.mjs` exists on `main`, a pull request that introduces it finds nothing to run on the base commit and leaves the pull request alone.
