# Grill pull request review

Grill is an independent judge that isn't grading its own work. This action posts that review as one comment on a pull request. A later push updates the same comment. The action does not add labels, and the check does not fail, so it does not block a merge.

The risk classes are the same ones Grill uses on its own pull requests. A small diff on a safe path is low risk and is not sent to the judge. Anything else is medium, or high when the path or the size is high risk. A diff that is too large is skipped. Strings that look like secrets are removed first. The pull request branch is not checked out, and its code is not run.

The judge is OpenRouter's Auto Router, `openrouter/auto`. No model is pinned. If the pull request names the company that wrote it, that company is left out. The login `claude[bot]` means Anthropic. The login `chatgpt-codex-connector[bot]` means OpenAI. A head branch that starts with `claude/` or `codex/` is read the same way. Anyone else can add one line to the pull request body:

```
Written-by-model: vendor/model
```

If no company is named, nobody is excluded, and the comment says independence isn't verified.

Pass your own OpenRouter API key as `openrouter-key`. The pull request text goes only to that judge call. A Grill account key cannot be used from a CI runner today. The hosted API takes a short-lived sign-in token, not a key you can store, and it has no machine route that counts the review on an account.

Fork pull requests are skipped, so the key is not handed to a fork. Draft pull requests are skipped.

The author allowlist in this repository is for its own auto-merge. It is not applied to your pull requests. Path and size rules still are. A path containing auth, key, secret, stripe, or payment is high risk, and so is a diff over 800 lines. The labels `needs-review` and `do-not-merge` keep a small safe diff in the medium class, so the judge still runs.

The comment uses the marker `<!-- grill-ci -->`. One workflow should post it. A second workflow that uses the same marker would overwrite that comment.

Give the job about 15 minutes. A concurrency group on the pull request number lets a new push cancel the older run. The runner needs Node.js 20 or newer and the GitHub CLI. GitHub-hosted runners already include both.

## Example

Save this as `.github/workflows/grill.yml`. The same file is `example.yml` in this folder.

```yaml
name: grill
on: {pull_request: {types: [opened, synchronize, ready_for_review, reopened]}}
permissions: {contents: read, pull-requests: write}
jobs:
  grill:
    if: github.event.pull_request.draft == false && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: mtangoz/grill/pr-review@main
        with: {openrouter-key: "${{ secrets.OPENROUTER_API_KEY }}"}
```

## Inputs

`openrouter-key`. Your OpenRouter API key, from a repository secret. When it is empty, the judge does not run, and the action posts one comment that says so.

`github-token`. Used to read the pull request and to post the comment. It defaults to the workflow token. The job needs `contents: read` and `pull-requests: write`.
