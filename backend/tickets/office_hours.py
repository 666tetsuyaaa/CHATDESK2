"""Office hours note for tickets made when the offices are closed.

When a question goes to staff outside office hours (by default 8:00 AM to
5:00 PM, Monday to Saturday, Philippine time), ChatDesk tells the student
when a reply is likely: later today, tomorrow, or on the next working day.
Holidays aren't known, so a holiday counts as a working day.
Settings: OFFICE_OPEN_HOUR, OFFICE_CLOSE_HOUR, OFFICE_WORK_DAYS (0 = Monday).
"""

from datetime import timedelta

from django.conf import settings
from django.utils import timezone

DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def _hour_label(hour):
    suffix = "AM" if hour < 12 else "PM"
    return f"{(hour - 1) % 12 + 1}:00 {suffix}"


def _days_label(days):
    days = sorted(days)
    if days == list(range(days[0], days[-1] + 1)) and len(days) > 2:
        return f"{DAY_NAMES[days[0]]} to {DAY_NAMES[days[-1]]}"
    return ", ".join(DAY_NAMES[d] for d in days)


def office_hours_note(now=None):
    """The note to add to a staff-ticket reply, or None during office hours."""
    open_hour, close_hour = settings.OFFICE_OPEN_HOUR, settings.OFFICE_CLOSE_HOUR
    work_days = set(settings.OFFICE_WORK_DAYS)
    if not work_days:
        return None
    local = timezone.localtime(now or timezone.now())
    is_work_day = local.weekday() in work_days
    if is_work_day and open_hour <= local.hour < close_hour:
        return None

    hours = (
        f"Our offices are open {_hour_label(open_hour)} to {_hour_label(close_hour)}, "
        f"{_days_label(work_days)}"
    )
    if is_work_day and local.hour < open_hour:
        when = f"later today, once the office opens at {_hour_label(open_hour)}"
    else:
        day = local.date() + timedelta(days=1)
        while day.weekday() not in work_days:
            day += timedelta(days=1)
        when = "tomorrow" if day == local.date() + timedelta(days=1) else f"on {DAY_NAMES[day.weekday()]}"
    return f"{hours}, so a staff member will likely reply {when}."


def with_office_hours_note(reply, now=None):
    note = office_hours_note(now)
    return f"{reply}\n\n{note}" if note else reply
