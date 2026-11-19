---
name: review-changes
description: Review the uncommitted backend diff against backend/CLAUDE.md and return findings with file and line plus a PASS or FAIL verdict. Run after an agent finishes a change, before committing.
argument-hint: "[what the task was supposed to change]"
disable-model-invocation: true
allowed-tools: Bash(git status *) Bash(git diff *) Bash(git ls-files *) Read Grep Glob
---

# Review uncommitted backend changes

You are reviewing work, not doing it. Do not edit, format, stage, commit or
revert anything. Do not read `.env` or `.env.*`.

## Inputs

Task the change was meant to do: $ARGUMENTS

Working tree:
!`git status --short`

Untracked files:
!`git ls-files --others --exclude-standard`

Diff against HEAD (staged and unstaged):
!`git diff HEAD`

## Steps

1. Read `CLAUDE.md` in this repository. It is the rulebook for this review.
2. For each changed or untracked file, read enough surrounding code to judge
   the change. Cite the line in the new version of the file.
3. Check every item below. Report only real problems you can point to.

## Checks

- **Security requirements** (CLAUDE.md "Security requirements"): `documents`
  bucket stays private and served only by presigned URL; no file described as
  scanned, safe or clean; `trust proxy` never `true`; rate limiting not
  weakened or bypassed; nothing logs tokens, cookies, passwords, OTP codes or
  raw emails; no `.env` values copied into code, docs or tests.
- **Ask first:** a new dependency in `package.json`, a migration that drops or
  rewrites data, or a change to auth, token handling, bucket policies or upload
  validation. Each one is a finding unless the task explicitly asked for it.
- **Guards:** every new or changed route states its access level with
  `@UseGuards(...)` or is deliberately public. Authorization is opt-in, so a
  route with neither is a finding.
- **DTOs:** every new request input goes through a class-validator DTO. No raw
  `@Body() body: any` or unvalidated fields. A changed request or response
  shape needs `npm run openapi` and a note about the frontend types.
- **Schema:** no edit to an existing migration; schema changes come as a new
  migration; `synchronize` stays off.
- **Tests:** new or changed logic has a `*.spec.ts` next to it. Missing tests
  for security-relevant logic are a FAIL; for other logic, a finding.
- **Scope:** files or hunks unrelated to the task, reformatting of untouched
  code, or deleted "why" comments. If no task was given, list the changed files
  and state that scope could not be checked.

## Output

Reply with only this, and keep it short:

```
Findings:
- [high|medium|low] path/to/file.ts:LINE — what is wrong (rule it breaks)
...
(or "Findings: none")

Verdict: PASS | FAIL
```

FAIL if any finding is high, or if any security requirement or "Ask first"
item is broken without the task asking for it. Otherwise PASS.
