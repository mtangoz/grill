# Grill pull request review

Grill is an independent judge that isn't grading its own work. This action posts that review as one comment on a pull request. A later push updates the same comment. The action does not add labels, and the check does not fail, so it does not block a merge.

The risk classes are the same ones Grill uses on its own pull requests. A small diff on a safe path is low risk and is not sent to the judge. Anything else is medium, or high when the path or the size is high risk. A diff that is too large is skipped. Strings that look like secrets are removed first. The pull request branch is not checked out, and its code is not run.

A diff that fits in one read is one judge call. A larger diff is reviewed in up to 6 parts. Each part includes the title, the description, and the full file list. Higher-risk code is reviewed before tests, docs, and generated files. The comment names any file that was not reviewed. Set `chunked-diff` to `0` for a single read that cuts the diff.

The judge is OpenRouter's Auto Router, `openrouter/auto`. No model is pinned. If the pull request names the company that wrote it, that company is left out. The login `claude[bot]` means Anthropic. The login `chatgpt-codex-connector[bot]` means OpenAI. A head branch that starts with `claude/` or `codex/` is read the same way. Anyone else can add one line to the pull request body:

```
Written-by-model: vendor/model
```

If no company is named, nobody is excluded, and the comment says independence isn't verified.

The default is a Grill account key. Create one on your account page, store it as the GitHub secret `GRILL_KEY`, and pass it as `grill-key`. The action calls Grill. Grill runs the judge and counts the review on that account. The pull request text is sent to Grill for that call. It is not stored.

An OpenRouter key is the fallback. Pass `openrouter-key` only when `grill-key` is empty. Then the pull request text goes to the judge on that key, and Grill's server does not see it.

Fork pull requests are skipped, so the key is not handed to a fork. Draft pull requests are skipped.

The author allowlist in this repository is for its own auto-merge. It is not applied to your pull requests. Path and size rules still are. A path containing auth, key, secret, stripe, or payment is high risk, and so is a diff over 800 lines. The labels `needs-review` and `do-not-merge` keep a small safe diff in the medium class, so the judge still runs.

The comment uses the marker `<!-- grill-ci -->`. One workflow should post it. A second workflow that uses the same marker would overwrite that comment.

Give the job about 15 minutes. A concurrency group on the pull request number lets a new push cancel the older run. The runner needs Node.js 20 or newer and the GitHub CLI. GitHub-hosted runners already include both.

## Example

Save this as `.github/workflows/grill.yml`. The same file is `example.yml` in this folder. Pin a full commit SHA in place of `<sha>`. Do not use `@main`.

```yaml
name: grill
on: {pull_request: {types: [opened, synchronize, ready_for_review, reopened]}}
permissions: {contents: read, pull-requests: write}
jobs:
  grill:
    if: github.event.pull_request.draft == false && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: mtangoz/grill/pr-review@<sha>
        with: {grill-key: "${{ secrets.GRILL_KEY }}"}
```

## Inputs

`grill-key`. A Grill account key, from the GitHub secret `GRILL_KEY`. This is the default. When it is empty, the action can use `openrouter-key` instead. When both are empty, the judge does not run, and the action posts one comment that says so.

`openrouter-key`. Advanced. Your own OpenRouter API key. Used only when `grill-key` is empty.

`github-token`. Used to read the pull request and to post the comment. It defaults to the workflow token. The job needs `contents: read` and `pull-requests: write`.

`chunked-diff`. Optional. Defaults to `1`, which reviews a large diff in up to 6 parts. Set to `0` for one read that cuts the diff. A workflow pinned to an older commit keeps that commit's default.
