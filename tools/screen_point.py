"""Tells the AI how to point at places on the screen the person is looking at.

The small chat window on the Today screen sends {"route": "today", "day": "YYYY-MM-DD"} with a question. The reply can then
link words to places, and app/js/features/screen-point.js lights them up. Place names must match PLACES in that file.
"""
import datetime as dt


STEP = 15   # minutes. A clock that changed every minute would spoil the prompt cache of follow-up questions


def clock(now: dt.datetime, language: str = "ja") -> str:
    """The current time, to the quarter of an hour. Without it the AI takes a slot that is long over for the current one."""
    start = now.replace(minute=now.minute // STEP * STEP, second=0, microsecond=0)
    span = f"{start:%H:%M}", f"{start + dt.timedelta(minutes=STEP):%H:%M}"
    if language == "en":
        return f"It is now between {span[0]} and {span[1]} on {now:%Y-%m-%d}. Slots that ended before this are over. "
    return f"いまは {now:%Y-%m-%d} の {span[0]}〜{span[1]} の間。これより前に終わった枠は過ぎたものとして答える。"


def guidance(screen, language: str = "ja", now: dt.datetime | None = None) -> str:
    if not isinstance(screen, dict) or screen.get("route") != "today":
        return ""
    try:
        day = dt.date.fromisoformat(str(screen.get("day"))).isoformat()
    except ValueError:
        return ""
    time = clock(now or dt.datetime.now(), language)
    if language == "en":
        return (f"{time}The person is asking from a small chat window on the Today screen, which shows {day}. "
                "Whenever the answer mentions a slot, a task or a panel visible there, link its first mention to the place, in follow-up answers too; it lights up on their screen when the reply arrives. "
                f"Write [the 13:00 slot](#point:{day}/13:00). After the slash use a timetable slot's start time, a task ID, or one of: "
                "now (current slot), goals, timeline, focus (Today's focus), load (workload), waiting, over (overdue count). "
                "Link at most 3 places, the most important first. Always say the answer in words too, "
                "and do not link a place that is not on the screen or does not help. This only points; it changes nothing.")
    return (f"{time}本人は「今日」の画面（表示中の日は {day}）を見ながら、右下の小窓で話している。"
            "答えに、画面に見えている枠・タスク・欄が出てくるときは、続きの質問への返事でも毎回、最初に触れた言葉を場所へのリンクにする。返事が届くと、画面のその場所が光る。"
            f"書き方は [13:00 の枠](#point:{day}/13:00)。/ の後に書けるのは、時間割の枠の開始時刻、タスクの番号、"
            "now（いまの枠）・goals（今日のゴール）・timeline（時間割）・focus（今日のフォーカス）・load（負荷）・waiting（待ち）・over（期限超過の数）。"
            "1つの返事に3か所まで、先に見てほしい順に付ける。答えは文章だけでも分かるように書き、"
            "画面に無いものや、示しても役に立たない場所には付けない。場所を示すだけで、データは変わらない。")
