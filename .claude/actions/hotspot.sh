#!/usr/bin/env bash
# Print the tech-debt hotspot score for one or more paths (see docs/TECH_DEBT.md).
#
# Counts commits in the last 6 months that changed any of the paths, so every
# score is counted the same way: no merge commits, and changes that only touch
# test files don't count.
#
# Usage: .claude/actions/hotspot.sh <path> [<path> ...]
# Override the window with SINCE, e.g. SINCE="3 months ago".

set -euo pipefail

if [ "$#" -eq 0 ]; then
    echo "Usage: $0 <path> [<path> ...]" >&2
    exit 1
fi

since="${SINCE:-6 months ago}"
excludes=(
    ':(exclude,glob)**/*.test.*'
    ':(exclude,glob)**/*.spec.*'
    ':(exclude,glob)**/test_*.py'
    ':(exclude,glob)**/tests/**'
    ':(exclude,glob)**/cypress/**'
)

count() {
    git log --since="$since" --no-merges --format=%H -- "$@" "${excludes[@]}" | sort -u | wc -l | tr -d ' '
}

for path in "$@"; do
    if [ ! -e "$path" ] && [ -z "$(git log -1 --format=%H -- "$path")" ]; then
        echo "warning: $path not found in the working tree or history" >&2
    fi
    printf '%6s  %s\n' "$(count "$path")" "$path"
done

total=$(count "$@")
if [ "$total" -ge 30 ]; then score=3
elif [ "$total" -ge 15 ]; then score=2
elif [ "$total" -ge 5 ]; then score=1
else score=0
fi

echo "Commits since $since (any of the paths, no merges, tests excluded): $total"
echo "Hotspot score: $score"
