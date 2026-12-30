#!/usr/bin/env bash
# publish-site.sh DIST SOURCE_SHA: put one built site on the `site-dist` branch.
#
# Run by CI (.github/workflows/ci-cd.yml) after the checks passed, from a checkout with
# full history. Servers never run this. Each commit on site-dist holds one build:
#
#   SOURCE_SHA   the commit on main that was built, 40 hex digits and a newline
#   site/        the contents of dist/, which is what nginx serves
#
# History only moves forward: a plain push, one parent, and never an older main commit
# on top of a newer one. If main was rewritten this stops instead of guessing.
set -Eeuo pipefail

readonly BRANCH=site-dist
readonly REMOTE=origin

fail() { echo "::error::$*" >&2; exit 1; }

[ $# = 2 ] || { echo "usage: publish-site.sh DIST SOURCE_SHA" >&2; exit 2; }
dist=$1
sha=$2
[[ $sha =~ ^[0-9a-f]{40}$ ]] || fail "not a full commit SHA: '$sha'"
git cat-file -e "$sha^{commit}" || fail "$sha is not a commit in this checkout"
for page in index.html products/index.html; do
  [ -s "$dist/$page" ] || fail "$dist/$page is missing: this is not a complete build"
done

parent=()
found=0
git ls-remote --exit-code --heads "$REMOTE" "refs/heads/$BRANCH" >/dev/null || found=$?
case $found in
  0)
    git fetch --quiet "$REMOTE" "+refs/heads/$BRANCH:refs/remotes/$REMOTE/$BRANCH"
    tip=$(git rev-parse "refs/remotes/$REMOTE/$BRANCH")
    published=$(git show "$tip:SOURCE_SHA")
    if git merge-base --is-ancestor "$sha" "$published"; then
      echo "$BRANCH already holds a build of $published, which includes $sha."
      exit 0
    fi
    git merge-base --is-ancestor "$published" "$sha" ||
      fail "$BRANCH was built from $published, which main does not contain; refusing to replace it."
    parent=(-p "$tip")
    ;;
  2) echo "$BRANCH does not exist yet: creating it." ;;
  *) fail "cannot read $REMOTE" ;;
esac

# A separate index, so the checkout itself is not touched.
index=$(mktemp -d)
trap 'rm -rf "$index"' EXIT
export GIT_INDEX_FILE=$index/index
git --work-tree="$dist" add --all --force .
if git ls-files --stage | grep -v '^100'; then fail "the build contains links; only plain files can be served"; fi
site=$(git write-tree)
source_file=$(git hash-object -w --stdin <<<"$sha")
tree=$(printf '100644 blob %s\tSOURCE_SHA\n040000 tree %s\tsite\n' "$source_file" "$site" | git mktree)

export GIT_AUTHOR_NAME="github-actions[bot]" GIT_AUTHOR_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
commit=$(git commit-tree "$tree" "${parent[@]}" -m "Site built from $sha")
# A plain push: GitHub rejects anything that is not a fast-forward.
git push --quiet "$REMOTE" "$commit:refs/heads/$BRANCH"
echo "Published the build of $sha to $BRANCH as $commit."
