"""Round-robin reviewer rotation for PRs, driven by .github/workflows/review_rotation.yml.

When the rotation label is added to a PR, the next available pool member is requested as a
reviewer, a bot comment records the pick, and Slack is pinged. The PR author can comment
/reroll to drop the current pick and move to the next available person.

"Available" means: not the PR author, not already picked for this PR, and not off today on the
team calendar. Picks for a PR are stored in a hidden marker inside the bot comment, so the
rotation needs no state outside GitHub.
"""

import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

MARKER_RE = re.compile(r"<!-- review-rotation: (\{.*?\}) -->")
OFF_WORDS = ("ooo", "pto", "off", "out", "leave", "sick", "holiday", "vacation")
BOT_LOGIN = "github-actions[bot]"
OFF_WORDS_RE = re.compile(r"\b(" + "|".join(OFF_WORDS) + r")\b", re.IGNORECASE)


@dataclass(frozen=True)
class Member:
    github: str
    calendar_names: tuple[str, ...]
    # Pure "ux" members are skipped on PRs that touch nothing visual (see eligible_pool);
    # a member with "engineering" in their roles is always eligible. Defaults to engineering-only
    # so a pool entry with no "roles" key behaves the same as before roles existed.
    roles: tuple[str, ...] = ("engineering",)


def load_pool(config: dict) -> list[Member]:
    return [
        Member(m["github"].lower(), tuple(m["calendar_names"]), tuple(m.get("roles", ["engineering"])))
        for m in config["pool"]
    ]


def touches_visual_path(paths: list[str], prefixes: tuple[str, ...]) -> bool:
    return any(path.startswith(prefix) for path in paths for prefix in prefixes)


def eligible_pool(pool: list[Member], visual: bool) -> list[Member]:
    """UX-only reviewers (no "engineering" role) are skipped on a PR with nothing visual to review."""
    if visual:
        return pool
    return [m for m in pool if "engineering" in m.roles]


def is_off_event(summary: str, calendar_names: tuple[str, ...]) -> bool:
    """An event marks someone off when its title has one of their names and an off word."""
    if not OFF_WORDS_RE.search(summary):
        return False
    return any(re.search(rf"\b{re.escape(name)}\b", summary, re.IGNORECASE) for name in calendar_names)


def off_hours(intervals: list[tuple[datetime, datetime]], day_start: datetime, day_end: datetime) -> float:
    """Hours of `day_start..day_end` covered by `intervals`, counting overlapping events once."""
    clipped = sorted((max(s, day_start), min(e, day_end)) for s, e in intervals if s < day_end and e > day_start)
    total = timedelta()
    cur_start, cur_end = None, None
    for s, e in clipped:
        if cur_end is None or s > cur_end:
            if cur_end is not None:
                total += cur_end - cur_start
            cur_start, cur_end = s, e
        else:
            cur_end = max(cur_end, e)
    if cur_end is not None:
        total += cur_end - cur_start
    return total.total_seconds() / 3600


def people_off(ics_text: str, pool: list[Member], today: date, tz: ZoneInfo, min_off_hours: float) -> set[str]:
    """GitHub logins of pool members who are off on `today` (in `tz`).

    An all-day off event always counts. Timed off events count only once they add up to
    `min_off_hours` that day, so a short appointment doesn't take someone out of the rotation.
    """
    # Imported here so the pure rotation logic stays importable without the calendar deps.
    import icalendar
    import recurring_ical_events

    calendar = icalendar.Calendar.from_ical(ics_text)
    day_start = datetime.combine(today, time.min, tz)
    day_end = day_start + timedelta(days=1)
    events = recurring_ical_events.of(calendar).between(day_start, day_end)

    off = set()
    for member in pool:
        timed = []
        for event in events:
            if not is_off_event(str(event.get("SUMMARY", "")), member.calendar_names):
                continue
            start = event["DTSTART"].dt
            if not isinstance(start, datetime):  # all-day event
                off.add(member.github)
                break
            end = event["DTEND"].dt if "DTEND" in event else start
            # Floating times (no timezone) are read as the team's timezone.
            timed.append((start if start.tzinfo else start.replace(tzinfo=tz), end if end.tzinfo else end.replace(tzinfo=tz)))
        else:
            if off_hours(timed, day_start, day_end) >= min_off_hours:
                off.add(member.github)
    return off


def choose_reviewer(
    pool: list[Member], pr_number: int, author: str, already_picked: list[str], off: set[str]
) -> str | None:
    """Walk the pool from the PR's rotation slot, returning the first available member."""
    if not pool:  # e.g. a non-visual PR when every engineering-role member is filtered out elsewhere
        return None
    excluded = {author.lower(), *already_picked, *off}
    start = pr_number % len(pool)
    for i in range(len(pool)):
        candidate = pool[(start + i) % len(pool)].github
        if candidate not in excluded:
            return candidate
    return None


def parse_history(comment_body: str) -> list[str]:
    """Picks recorded in the marker; a missing or malformed marker counts as no history."""
    match = MARKER_RE.search(comment_body or "")
    if not match:
        return []
    try:
        picked = json.loads(match.group(1))["picked"]
    except (ValueError, KeyError, TypeError):
        return []
    return [p for p in picked if isinstance(p, str)] if isinstance(picked, list) else []


def render_comment(picked: list[str], off: set[str], current: str | None, repo: str, reroll_found_nobody: bool = False) -> str:
    marker = f"<!-- review-rotation: {json.dumps({'picked': picked})} -->"
    lines = [marker]
    if current:
        lines.append(f"**Reviewer:** @{current} (picked by rotation)")
        if reroll_found_nobody:
            lines.append(f"The last `/reroll` found nobody else available, so @{current} stays the reviewer.")
    else:
        lines.append("**Reviewer:** nobody in the rotation is available right now. Please pick a reviewer manually.")
    # Points at the same checklist for every pick, so the reviewer doesn't have to guess what's
    # left for them to do on top of (or instead of) the AI review.
    review_role_url = f"https://github.com/{repo}/blob/main/docs/REVIEW.md#the-human-reviewers-role"
    lines.append(
        f"**What to check:** intent — does this meet the linked issue's acceptance criteria? — and risk. "
        f"Not a re-review of CI or AI findings. See [docs/REVIEW.md]({review_role_url})."
    )
    # Backticks, not @, so skipped people don't get a GitHub notification.
    previous = [p for p in picked if p != current]
    if previous:
        lines.append(f"Previously picked: {', '.join(f'`{p}`' for p in previous)}")
    if off:
        lines.append(f"Off today per the team calendar: {', '.join(f'`{p}`' for p in sorted(off))}")
    lines.append("")
    lines.append("Not the right person? The PR author can comment `/reroll` to pick the next available reviewer.")
    return "\n".join(lines)


def slack_id_for(login: str | None, slack_map: dict) -> str:
    return slack_map.get(login.lower(), "") if login else ""


def slack_fields(mode: str, actor: str, pr: dict, repo: str, new_pick: str | None, old_pick: str | None) -> dict:
    """The fields sent to the Slack Workflow Builder trigger, besides `reviewer_id`.

    Deliberately atomic facts, not a pre-composed sentence: the trigger's own "Send a
    message" step builds the single sentence it posts from these, so wording changes
    happen in Slack, not in a code change here. No <url|label> or <@id> syntax -- that
    doesn't survive Workflow Builder's variable substitution (shows up as literal text,
    not a working link or mention), which is also why the PR link is its own field
    (`pr_url`, used for a button) rather than embedded in text. `pr_title` is sent raw,
    unescaped: the HTML-entity escaping used when the title went inside that mrkdwn link
    syntax would, by the same "not re-parsed" reasoning, just show up literally (e.g.
    "&amp;" instead of "&") now that it's a plain substituted field.

    `new_pick` is a plain-text fallback for the picked reviewer's login, shown when
    `reviewer_id` is empty (unmapped in slack_user_map.json) so the Slack message isn't
    missing who was picked -- mirroring the plain "@login" fallback the old slack_mention()
    had. `mode`, `old_pick` and `author` aren't used by the current single-template message --
    the account's Slack plan doesn't support Workflow Builder's branch step, so the
    message can't vary on mode or whether a reviewer was previously picked. Sent anyway
    in case a plan upgrade or another use for them comes up later; negligible cost (a few
    short strings, none sensitive -- all already visible on the PR itself), and Slack
    ignores payload fields a trigger has no matching variable for.
    """
    return {
        "mode": mode,
        "actor": actor,
        "author": pr["user"]["login"],
        "repo": repo,
        "pr_number": str(pr["number"]),
        "pr_title": pr["title"],
        "pr_url": pr["html_url"],
        "new_pick": new_pick or "",
        "old_pick": old_pick or "",
    }


def open_https(req: urllib.request.Request | str, timeout: int):
    """urlopen, but only for https:// URLs, so a misconfigured secret can't read file:// or hit http://.

    Every URL here comes from a constant (the GitHub API) or a repo secret (calendar, Slack), never
    from PR content, so Semgrep's dynamic-urllib alert is a false positive once the scheme is pinned.
    """
    url = req.full_url if isinstance(req, urllib.request.Request) else req
    if urllib.parse.urlsplit(url).scheme != "https":
        raise ValueError("refusing a non-https URL")
    # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected
    return urllib.request.urlopen(req, timeout=timeout)


class GitHub:
    def __init__(self, token: str, repo: str):
        self.token = token
        self.base = f"https://api.github.com/repos/{repo}"

    def request(self, method: str, path: str, body: dict | None = None):
        req = urllib.request.Request(
            self.base + path,
            method=method,
            data=json.dumps(body).encode() if body is not None else None,
            headers={
                "Authorization": f"Bearer {self.token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
            },
        )
        with open_https(req, timeout=15) as resp:
            raw = resp.read()
        return json.loads(raw) if raw else None

    def bot_comment(self, pr_number: int) -> dict | None:
        page = 1
        while True:
            comments = self.request("GET", f"/issues/{pr_number}/comments?per_page=100&page={page}")
            for comment in comments:
                # Only the bot's own comment holds the history; a marker anyone else posts is ignored.
                if comment["user"]["login"] == BOT_LOGIN and MARKER_RE.search(comment["body"] or ""):
                    return comment
            if len(comments) < 100:
                return None
            page += 1

    def pr_file_paths(self, pr_number: int) -> list[str]:
        paths = []
        page = 1
        while True:
            files = self.request("GET", f"/pulls/{pr_number}/files?per_page=100&page={page}")
            paths.extend(f["filename"] for f in files)
            if len(files) < 100:
                return paths
            page += 1


def fetch_calendar_off(pool: list[Member], tz: ZoneInfo, min_off_hours: float) -> set[str]:
    """Fail open: a missing or broken calendar means nobody is treated as off."""
    url = os.environ.get("TEAM_CALENDAR_ICS_URL")
    if not url:
        print("::warning::TEAM_CALENDAR_ICS_URL is not set; picking without checking the team calendar.")
        return set()
    try:
        with open_https(url, timeout=15) as resp:
            ics_text = resp.read().decode()
        return people_off(ics_text, pool, datetime.now(tz).date(), tz, min_off_hours)
    except Exception as exc:  # noqa: BLE001 -- any calendar failure must not block a review pick
        print(f"::warning::Could not read the team calendar ({type(exc).__name__}); picking without it.")
        return set()


def post_slack(fields: dict, reviewer_id: str = "") -> None:
    """Posts to the review-rotation Slack Workflow Builder trigger.

    `fields` (see slack_fields) plus `reviewer_id` (the picked reviewer's Slack member ID,
    or "" when unmapped or nobody was picked) are the trigger's input variables. This is
    NOT the {"text": ...} shape a classic Incoming Webhook expects -- Workflow Builder
    triggers are keyed by their own variable names, declared when the trigger was built.
    """
    req = urllib.request.Request(
        os.environ["SLACK_WEBHOOK_URL"],
        method="POST",
        data=json.dumps({**fields, "reviewer_id": reviewer_id}).encode(),
        headers={"Content-Type": "application/json"},
    )
    open_https(req, timeout=10).close()


def main() -> int:
    mode = os.environ["MODE"]  # "label" or "reroll"
    repo = os.environ["REPO"]
    pr_number = int(os.environ["PR_NUMBER"])
    actor = os.environ["ACTOR"]
    with open(os.environ.get("CONFIG_PATH", ".github/review_rotation.json")) as f:
        config = json.load(f)
    with open(os.environ.get("SLACK_MAP_PATH", ".github/slack_user_map.json")) as f:
        slack_map = json.load(f)

    gh = GitHub(os.environ["GITHUB_TOKEN"], repo)
    pr = gh.request("GET", f"/pulls/{pr_number}")
    if config["label"] not in {label["name"] for label in pr["labels"]}:
        print(f"PR is not labeled {config['label']}; nothing to do.")
        return 0

    comment = gh.bot_comment(pr_number)
    picked = parse_history(comment["body"]) if comment else []
    if mode == "label" and picked:
        print(f"A reviewer was already picked ({picked[-1]}); re-adding the label does not reroll.")
        return 0

    # Skip the file-list fetch entirely when nothing is configured to match -- it would always
    # come back "not visual" anyway, and this is the one call on every run with no local fallback.
    visual_path_prefixes = tuple(config.get("visual_path_prefixes", []))
    visual = touches_visual_path(gh.pr_file_paths(pr_number), visual_path_prefixes) if visual_path_prefixes else False
    pool = eligible_pool(load_pool(config), visual)
    tz = ZoneInfo(config["timezone"])
    off = fetch_calendar_off(pool, tz, config.get("min_off_hours", 4))
    old_pick = picked[-1] if picked else None
    new_pick = choose_reviewer(pool, pr_number, pr["user"]["login"], picked, off)

    if new_pick:
        # Add the new reviewer before removing the old one, so a failed POST never leaves the
        # PR with nobody requested -- worst case on a failed DELETE is both staying requested.
        gh.request("POST", f"/pulls/{pr_number}/requested_reviewers", {"reviewers": [new_pick]})
        requested = {r["login"].lower() for r in pr["requested_reviewers"]}
        if mode == "reroll" and old_pick in requested:
            gh.request("DELETE", f"/pulls/{pr_number}/requested_reviewers", {"reviewers": [old_pick]})
        picked = [*picked, new_pick]
    # With no replacement available, a reroll keeps the current pick rather than leaving nobody.
    current = new_pick or old_pick

    body = render_comment(picked, off, current, repo, reroll_found_nobody=mode == "reroll" and not new_pick)
    if comment:
        gh.request("PATCH", f"/issues/comments/{comment['id']}", {"body": body})
    else:
        gh.request("POST", f"/issues/{pr_number}/comments", {"body": body})

    # A reroll that finds nobody changes nothing for the team, so it only updates the PR comment.
    # This also caps Slack posts per PR at the pool size, however many times /reroll is sent.
    # A real label event (ACTOR is the person who labeled it) always notifies, even with nobody
    # available, so the team knows a review was requested. But review_rotation_fallback.yml's
    # scheduled re-checks (ACTOR=scheduled-fallback) shouldn't repeat that notification every
    # time they find nothing new (no new_pick) -- without this check, every 15-minute recheck of
    # a PR nobody's available for would re-post the same "nobody available" notification.
    if new_pick or (mode == "label" and actor != "scheduled-fallback"):
        try:
            post_slack(
                slack_fields(mode, actor, pr, repo, new_pick, old_pick), reviewer_id=slack_id_for(new_pick, slack_map)
            )
        except Exception as exc:  # noqa: BLE001 -- the reviewer pick and PR comment already succeeded
            print(f"::warning::Could not post to Slack ({type(exc).__name__}); the pick and PR comment stand.")
    print(f"Picked {new_pick or 'nobody'} (history: {picked}, off today: {sorted(off)})")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except urllib.error.HTTPError as exc:
        print(f"::error::{exc.code} from {exc.url}: {exc.read().decode(errors='replace')[:500]}")
        sys.exit(1)
