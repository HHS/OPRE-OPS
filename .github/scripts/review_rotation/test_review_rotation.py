import json
from datetime import date
from typing import ClassVar
from zoneinfo import ZoneInfo

import pytest
import review_rotation as rr

TZ = ZoneInfo("America/New_York")
POOL = [
    rr.Member("alice", ("Alice",)),
    rr.Member("bob", ("Bob", "Robert")),
    rr.Member("carol", ("Carol",)),
]


def ics(*events: str) -> str:
    body = "".join(f"BEGIN:VEVENT\r\nUID:{i}@test\r\n{e}\r\nEND:VEVENT\r\n" for i, e in enumerate(events))
    return f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\n{body}END:VCALENDAR\r\n"


class TestIsOffEvent:
    @pytest.mark.parametrize("summary", ["Alice OOO", "alice - PTO", "Alice out sick", "Holiday: Alice"])
    def test_name_and_off_word(self, summary):
        assert rr.is_off_event(summary, ("Alice",))

    @pytest.mark.parametrize(
        "summary",
        [
            "Alice / Bob 1:1",  # name but no off word
            "Team offsite planning",  # off word only inside a longer word
            "Bob OOO",  # someone else
            "Malice OOO",  # name only inside a longer word
        ],
    )
    def test_not_off(self, summary):
        assert not rr.is_off_event(summary, ("Alice",))

    def test_any_calendar_name_matches(self):
        assert rr.is_off_event("Robert PTO", ("Bob", "Robert"))


class TestPeopleOff:
    def test_all_day_event_today(self):
        cal = ics("DTSTART;VALUE=DATE:20261029\r\nDTEND;VALUE=DATE:20261030\r\nSUMMARY:Alice OOO")
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == {"alice"}

    def test_all_day_event_other_day_ignored(self):
        cal = ics("DTSTART;VALUE=DATE:20261030\r\nDTEND;VALUE=DATE:20261031\r\nSUMMARY:Alice OOO")
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == set()

    def test_multi_day_event_covering_today(self):
        cal = ics("DTSTART;VALUE=DATE:20261026\r\nDTEND;VALUE=DATE:20261031\r\nSUMMARY:Bob vacation")
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == {"bob"}

    def test_short_appointment_does_not_count(self):
        # 3 hours, under the 4-hour minimum.
        cal = ics("DTSTART:20261029T180000Z\r\nDTEND:20261029T210000Z\r\nSUMMARY:Carol out - appointment")
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == set()

    def test_long_timed_absence_counts(self):
        cal = ics("DTSTART:20261029T130000Z\r\nDTEND:20261029T180000Z\r\nSUMMARY:Carol out - morning")
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == {"carol"}

    def test_overlapping_events_count_once(self):
        # 9-12 and 11-14 Eastern: 5 hours combined, not 6.
        cal = ics(
            "DTSTART;TZID=America/New_York:20261029T090000\r\nDTEND;TZID=America/New_York:20261029T120000\r\n"
            "SUMMARY:Reed OOO",
            "DTSTART;TZID=America/New_York:20261029T110000\r\nDTEND;TZID=America/New_York:20261029T140000\r\n"
            "SUMMARY:Reed out",
        )
        pool = [rr.Member("reed", ("Reed",))]
        assert rr.people_off(cal, pool, date(2026, 10, 29), TZ, 5) == {"reed"}
        assert rr.people_off(cal, pool, date(2026, 10, 29), TZ, 5.5) == set()

    def test_short_events_add_up(self):
        cal = ics(
            "DTSTART:20261029T130000Z\r\nDTEND:20261029T150000Z\r\nSUMMARY:Alice out",
            "DTSTART:20261029T180000Z\r\nDTEND:20261029T200000Z\r\nSUMMARY:Alice out again",
        )
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == {"alice"}

    def test_only_hours_inside_today_count(self):
        # 10pm-4am Eastern: only 2 of the 6 hours fall on Oct 29.
        cal = ics(
            "DTSTART;TZID=America/New_York:20261029T220000\r\nDTEND;TZID=America/New_York:20261030T040000\r\n"
            "SUMMARY:Bob out - travel"
        )
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == set()

    def test_recurring_event(self):
        # Weekly Thursday off, starting weeks before today.
        cal = ics("DTSTART;VALUE=DATE:20261001\r\nDTEND;VALUE=DATE:20261002\r\nRRULE:FREQ=WEEKLY\r\nSUMMARY:Bob off")
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == {"bob"}

    def test_non_off_event_ignored(self):
        cal = ics("DTSTART:20261029T150000Z\r\nDTEND:20261029T160000Z\r\nSUMMARY:Alice / Carol sync")
        assert rr.people_off(cal, POOL, date(2026, 10, 29), TZ, 4) == set()


class TestLoadPool:
    def test_defaults_to_engineering_role_when_omitted(self):
        pool = rr.load_pool({"pool": [{"github": "Alice", "calendar_names": ["Alice"]}]})
        assert pool[0].roles == ("engineering",)

    def test_uses_explicit_roles(self):
        pool = rr.load_pool({"pool": [{"github": "kim", "calendar_names": ["Kim"], "roles": ["ux"]}]})
        assert pool[0].roles == ("ux",)


class TestTouchesVisualPath:
    def test_matches_a_configured_prefix(self):
        assert rr.touches_visual_path(["frontend/src/App.jsx"], ("frontend/src/",))

    def test_no_matching_prefix(self):
        assert not rr.touches_visual_path(["backend/ops_api/foo.py"], ("frontend/src/",))

    def test_empty_file_list(self):
        assert not rr.touches_visual_path([], ("frontend/src/",))


class TestEligiblePool:
    MIXED_POOL: ClassVar = (
        rr.Member("eng", (), roles=("engineering",)),
        rr.Member("ux", (), roles=("ux",)),
        rr.Member("both", (), roles=("engineering", "ux")),
    )

    def test_visual_pr_keeps_everyone(self):
        assert rr.eligible_pool(list(self.MIXED_POOL), visual=True) == list(self.MIXED_POOL)

    def test_non_visual_pr_drops_ux_only_members(self):
        assert [m.github for m in rr.eligible_pool(list(self.MIXED_POOL), visual=False)] == ["eng", "both"]


class TestChooseReviewer:
    def test_empty_pool_returns_none(self):
        assert rr.choose_reviewer([], 4, "zed", [], set()) is None


    def test_starts_at_pr_rotation_slot(self):
        assert rr.choose_reviewer(POOL, 4, "zed", [], set()) == "bob"  # 4 % 3 == 1

    def test_skips_author_case_insensitively(self):
        assert rr.choose_reviewer(POOL, 4, "Bob", [], set()) == "carol"

    def test_skips_already_picked_and_off(self):
        assert rr.choose_reviewer(POOL, 4, "zed", ["bob"], {"carol"}) == "alice"

    def test_wraps_around_pool(self):
        assert rr.choose_reviewer(POOL, 5, "carol", [], set()) == "alice"

    def test_nobody_available(self):
        assert rr.choose_reviewer(POOL, 4, "alice", ["bob"], {"carol"}) is None


class TestComment:
    def test_history_round_trips(self):
        body = rr.render_comment(["bob", "carol"], {"alice"}, "carol", "o/r")
        assert rr.parse_history(body) == ["bob", "carol"]

    def test_only_current_pick_is_mentioned(self):
        body = rr.render_comment(["bob", "carol"], {"alice"}, "carol", "o/r")
        assert "@carol" in body
        assert "@bob" not in body and "@alice" not in body

    def test_includes_intent_and_risk_reminder_with_review_md_link(self):
        body = rr.render_comment(["bob"], set(), "bob", "HHS/OPRE-OPS")
        assert "intent" in body and "risk" in body
        assert "https://github.com/HHS/OPRE-OPS/blob/main/docs/REVIEW.md#the-human-reviewers-role" in body

    def test_no_marker_means_no_history(self):
        assert rr.parse_history("just a normal comment") == []

    @pytest.mark.parametrize(
        "marker",
        ["{not json}", '{"other": 1}', '{"picked": "bob"}'],
    )
    def test_malformed_marker_means_no_history(self, marker):
        assert rr.parse_history(f"<!-- review-rotation: {marker} -->") == []

    def test_non_string_picks_are_dropped(self):
        assert rr.parse_history('<!-- review-rotation: {"picked": ["bob", {"x": 1}, 3]} -->') == ["bob"]


class TestSlackFields:
    PR: ClassVar[dict] = {
        "html_url": "https://github.com/o/r/pull/7",
        "number": 7,
        "title": "Fix <script> & stuff",
        "user": {"login": "zara"},
    }

    def test_pr_title_is_sent_raw_unescaped(self):
        # No HTML-entity escaping: Workflow Builder doesn't re-parse it, so it would just
        # show up literally (e.g. "&amp;") now that pr_title is a plain substituted field.
        fields = rr.slack_fields("label", "dana", self.PR, "o/r", "bob", None)
        assert fields["pr_title"] == "Fix <script> & stuff"

    def test_includes_atomic_facts_for_slack_to_compose(self):
        fields = rr.slack_fields("reroll", "dana", self.PR, "o/r", "carol", "bob")
        assert fields["mode"] == "reroll"
        assert fields["actor"] == "dana"
        assert fields["author"] == "zara"
        assert fields["repo"] == "o/r"
        assert fields["pr_number"] == "7"
        assert fields["pr_url"] == "https://github.com/o/r/pull/7"
        assert fields["new_pick"] == "carol"
        assert fields["old_pick"] == "bob"

    def test_new_pick_and_old_pick_are_empty_string_not_none_when_absent(self):
        fields = rr.slack_fields("label", "dana", self.PR, "o/r", None, None)
        assert fields["new_pick"] == "" and fields["old_pick"] == ""

    def test_no_embedded_mrkdwn_link_or_mention_syntax(self):
        # Workflow Builder doesn't re-parse mrkdwn inside a substituted variable, so neither
        # <url|label> nor <@id> belongs in any field -- see slack_fields' docstring.
        fields = rr.slack_fields("label", "dana", self.PR, "o/r", "bob", "<!channel>")
        assert all("<@" not in str(v) for v in fields.values())


class TestOpenHttps:
    @pytest.mark.parametrize("url", ["file:///etc/passwd", "http://example.com/cal.ics", "ftp://example.com/x"])
    def test_rejects_non_https(self, url):
        with pytest.raises(ValueError):
            rr.open_https(url, timeout=1)

    def test_rejects_non_https_request(self):
        with pytest.raises(ValueError):
            rr.open_https(rr.urllib.request.Request("file:///etc/passwd"), timeout=1)


class TestPostSlack:
    """Exercises post_slack's real request-building, not a monkeypatched stand-in for it --
    the other tests replace post_slack entirely, so nothing else checks the actual HTTP body."""

    def test_sends_fields_and_reviewer_id_as_one_json_body(self, monkeypatch):
        captured = {}

        class FakeResponse:
            def close(self):
                pass

        def fake_open_https(req, timeout):
            captured["url"] = req.full_url
            captured["method"] = req.get_method()
            captured["content_type"] = req.get_header("Content-type")
            captured["body"] = json.loads(req.data)
            return FakeResponse()

        monkeypatch.setattr(rr, "open_https", fake_open_https)
        monkeypatch.setenv("SLACK_WEBHOOK_URL", "https://hooks.slack.com/triggers/x")

        # A colliding "reviewer_id" in fields must not win over the explicit argument.
        rr.post_slack({"pr_title": "hi", "reviewer_id": "SHOULD_NOT_WIN"}, reviewer_id="U999")

        assert captured["url"] == "https://hooks.slack.com/triggers/x"
        assert captured["method"] == "POST"
        assert captured["content_type"] == "application/json"
        assert captured["body"] == {"pr_title": "hi", "reviewer_id": "U999"}


class FakeGitHub(rr.GitHub):
    """Replaces only the HTTP call: records writes, serves the PR, its comments and its files."""

    def __init__(self, pr, comments, files=()):
        self.pr = pr
        self.comments = comments
        self.files = list(files)
        self.calls = []

    def request(self, method, path, body=None):
        self.calls.append((method, path, body))
        if method == "GET" and "/files" in path:
            return [{"filename": p} for p in self.files]
        if method == "GET" and path.startswith("/pulls/"):
            return self.pr
        if method == "GET" and "/comments" in path:
            return self.comments
        return {}


BASE_CONFIG = {
    "label": "ready-for-human-review",
    "timezone": "America/New_York",
    "visual_path_prefixes": ["frontend/src/"],
    "pool": [
        {"github": "alice", "calendar_names": ["Alice"]},
        {"github": "bob", "calendar_names": ["Bob"]},
        {"github": "carol", "calendar_names": ["Carol"]},
        {"github": "uxena", "calendar_names": ["Uxena"], "roles": ["ux"]},
    ],
}


@pytest.fixture
def run(tmp_path, monkeypatch):
    config = tmp_path / "rotation.json"
    slack_map_path = tmp_path / "slack.json"
    slack_posts = []  # each entry is the atomic-fields dict (see slack_fields) plus "reviewer_id"
    monkeypatch.setattr(
        rr, "post_slack", lambda fields, reviewer_id="": slack_posts.append({**fields, "reviewer_id": reviewer_id})
    )

    def _run(
        mode,
        pr,
        comments=(),
        off=frozenset(),
        files=(),
        visual_path_prefixes=None,
        fetch_calendar_off=None,
        slack_map=None,
        actor="dana",
    ):
        overrides = {} if visual_path_prefixes is None else {"visual_path_prefixes": visual_path_prefixes}
        config.write_text(json.dumps({**BASE_CONFIG, **overrides}))
        slack_map_path.write_text(json.dumps(slack_map or {}))
        fake = FakeGitHub(pr, list(comments), files)
        _run.last_fake = fake
        monkeypatch.setattr(rr, "GitHub", lambda token, repo: fake)
        if fetch_calendar_off is None:
            monkeypatch.setattr(rr, "fetch_calendar_off", lambda pool, tz, min_off_hours: set(off))
        else:
            monkeypatch.setattr(rr, "fetch_calendar_off", fetch_calendar_off)
        for key, value in {
            "MODE": mode,
            "REPO": "o/r",
            "PR_NUMBER": str(pr["number"]),
            "ACTOR": actor,
            "GITHUB_TOKEN": "t",
            "CONFIG_PATH": str(config),
            "SLACK_MAP_PATH": str(slack_map_path),
        }.items():
            monkeypatch.setenv(key, value)
        assert rr.main() == 0
        writes = [c for c in fake.calls if c[0] != "GET"]
        return writes, slack_posts

    return _run


def bot_comment(picked, current, comment_id=9):
    return {"id": comment_id, "user": {"login": rr.BOT_LOGIN}, "body": rr.render_comment(picked, set(), current, "o/r")}


def make_pr(number=4, author="dana", labels=("ready-for-human-review",), requested=()):
    return {
        "number": number,
        "title": "A PR",
        "html_url": f"https://github.com/o/r/pull/{number}",
        "user": {"login": author},
        "labels": [{"name": n} for n in labels],
        "requested_reviewers": [{"login": r} for r in requested],
    }


class TestMain:
    def test_label_requests_review_comments_and_pings(self, run):
        writes, slack = run("label", make_pr())
        assert ("POST", "/pulls/4/requested_reviewers", {"reviewers": ["bob"]}) in writes
        comment = next(body for method, path, body in writes if path == "/issues/4/comments")
        assert rr.parse_history(comment["body"]) == ["bob"]
        assert len(slack) == 1
        assert slack[0]["mode"] == "label" and slack[0]["new_pick"] == "bob" and slack[0]["reviewer_id"] == ""

    def test_relabel_does_not_reroll(self, run):
        existing = bot_comment(["bob"], "bob")
        writes, slack = run("label", make_pr(requested=["bob"]), comments=[existing])
        assert writes == [] and slack == []

    def test_unlabeled_pr_is_ignored(self, run):
        writes, slack = run("reroll", make_pr(labels=()))
        assert writes == [] and slack == []

    def test_reroll_swaps_reviewer_and_updates_comment(self, run):
        existing = bot_comment(["bob"], "bob")
        writes, slack = run("reroll", make_pr(requested=["bob"]), comments=[existing], off={"carol"})
        assert writes[0] == ("POST", "/pulls/4/requested_reviewers", {"reviewers": ["alice"]})
        assert writes[1] == ("DELETE", "/pulls/4/requested_reviewers", {"reviewers": ["bob"]})
        assert writes[2][0:2] == ("PATCH", "/issues/comments/9")
        assert rr.parse_history(writes[2][2]["body"]) == ["bob", "alice"]
        assert slack[0]["mode"] == "reroll" and slack[0]["new_pick"] == "alice" and slack[0]["old_pick"] == "bob"
        assert slack[0]["reviewer_id"] == ""

    def test_label_picks_engineering_only_when_pr_is_not_visual(self, run):
        # Pool order is alice, bob, carol, uxena (ux-only); pr_number=3 would land on uxena
        # (index 3) if she weren't filtered out, so this also proves the filtering, not just a pick.
        writes, _ = run("label", make_pr(number=3), files=["backend/ops_api/foo.py"])
        assert ("POST", "/pulls/3/requested_reviewers", {"reviewers": ["alice"]}) in writes

    def test_label_can_pick_a_ux_member_when_pr_touches_frontend_src(self, run):
        writes, _ = run("label", make_pr(number=3), files=["frontend/src/components/Foo.jsx"])
        assert ("POST", "/pulls/3/requested_reviewers", {"reviewers": ["uxena"]}) in writes

    def test_reroll_with_nobody_left_keeps_current_pick(self, run):
        existing = bot_comment(["bob"], "bob")
        writes, slack = run("reroll", make_pr(requested=["bob"]), comments=[existing], off={"alice", "carol"})
        assert [w[0] for w in writes] == ["PATCH"]
        assert "@bob stays the reviewer" in writes[0][2]["body"]
        assert slack == []

    def test_marker_from_a_human_is_ignored(self, run):
        forged = {"id": 5, "user": {"login": "mallory"}, "body": '<!-- review-rotation: {"picked": ["x"]} -->'}
        writes, slack = run("label", make_pr(), comments=[forged])
        assert ("POST", "/pulls/4/requested_reviewers", {"reviewers": ["bob"]}) in writes
        assert ("POST", "/issues/4/comments") in [w[0:2] for w in writes]
        assert not any(path == "/issues/comments/5" for _, path, _ in writes)
        assert len(slack) == 1

    def test_reroll_removes_old_reviewer_even_with_different_case(self, run):
        # GitHub's API can return a login in its own casing; history/config logins are lowercase.
        existing = bot_comment(["bob"], "bob")
        writes, _ = run("reroll", make_pr(requested=["Bob"]), comments=[existing], off={"carol"})
        assert ("DELETE", "/pulls/4/requested_reviewers", {"reviewers": ["bob"]}) in writes

    def test_label_with_nobody_available_posts_manual_pick_message(self, run):
        writes, slack = run("label", make_pr(), off={"alice", "bob", "carol"})
        assert not any(path == "/pulls/4/requested_reviewers" for _, path, _ in writes)
        comment = next(body for method, path, body in writes if path == "/issues/4/comments")
        assert "nobody in the rotation is available" in comment["body"]
        assert len(slack) == 1 and slack[0]["reviewer_id"] == ""

    def test_scheduled_fallback_with_nobody_available_does_not_post_to_slack(self, run):
        # review_rotation_fallback.yml's catch-up job re-invokes this in label mode every 15
        # minutes; without this guard it would re-send the same "nobody available" Slack
        # notification on every recheck, instead of just once from the real label event.
        writes, slack = run("label", make_pr(), off={"alice", "bob", "carol"}, actor="scheduled-fallback")
        comment = next(body for method, path, body in writes if path == "/issues/4/comments")
        assert "nobody in the rotation is available" in comment["body"]
        assert slack == []

    def test_scheduled_fallback_posts_when_it_finds_a_new_pick(self, run):
        writes, slack = run("label", make_pr(), actor="scheduled-fallback")
        assert ("POST", "/pulls/4/requested_reviewers", {"reviewers": ["bob"]}) in writes
        assert len(slack) == 1 and slack[0]["new_pick"] == "bob"

    def test_disabled_visual_prefixes_skips_the_file_list_fetch(self, run):
        run("label", make_pr(), visual_path_prefixes=[])
        assert not any(call[0] == "GET" and "/files" in call[1] for call in run.last_fake.calls)

    def test_slack_payload_includes_mapped_reviewer_id(self, run):
        _, slack = run("label", make_pr(), slack_map={"bob": "U123"})
        assert slack[0]["reviewer_id"] == "U123"

    def test_slack_payload_has_empty_reviewer_id_when_unmapped(self, run):
        _, slack = run("label", make_pr())
        assert slack[0]["reviewer_id"] == ""

    def test_slack_payload_has_empty_reviewer_id_when_nobody_picked(self, run):
        _, slack = run("label", make_pr(), off={"alice", "bob", "carol"})
        assert slack[0]["reviewer_id"] == ""

    def test_broken_slack_webhook_does_not_fail_the_run(self, run, monkeypatch):
        monkeypatch.setattr(
            rr, "post_slack", lambda fields, reviewer_id="": (_ for _ in ()).throw(KeyError("SLACK_WEBHOOK_URL"))
        )
        writes, _ = run("label", make_pr())
        assert ("POST", "/pulls/4/requested_reviewers", {"reviewers": ["bob"]}) in writes
