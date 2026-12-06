# Screenshots on a PR

A PR with a visible change shows before and after screenshots, made with the same seed and dice. Take the "before" from `origin/main` in a temporary worktree. GitHub has no upload API, so the images go on the long-running `pr-screenshots` branch, one folder per PR number. After `gh pr create`, commit them with git plumbing, which leaves every checkout alone:

```zsh
n=<pr number>; dir=<folder of PNGs>
git fetch -q origin pr-screenshots
sub=$(for f in $dir/*.png; do printf '100644 blob %s\t%s\n' $(git hash-object -w $f) $(basename $f); done | git mktree)
tree=$( (git ls-tree origin/pr-screenshots; printf '040000 tree %s\t%s\n' $sub $n) | git mktree)
commit=$(git commit-tree $tree -p origin/pr-screenshots -m "chore: add PR #$n screenshots" -m "Agent-Model: <model id>")
git push -q origin "${commit}:refs/heads/pr-screenshots"   # braces: zsh reads $commit:r as a modifier
```

Then link each image in the PR body as `https://raw.githubusercontent.com/JeffreyHartman/solo-rpg-toolkit/pr-screenshots/<n>/<file>.png` and run `gh pr edit <n> --body-file`.
