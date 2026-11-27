"""
python manage.py cleanup_junk                         # list what would be deleted
python manage.py cleanup_junk --exclude 12 T:40       # ...leaving these out
python manage.py cleanup_junk --email a@gmail.com     # also treat these accounts as test accounts
python manage.py cleanup_junk --apply [same options]  # really delete

Removes test and junk questions before the defense, so the Tickets,
Unanswered Questions, Inquiry Logs and Analytics show real student use only:
- everything from test accounts: emails ending in @example.com (the
  zz.* browser and load-test accounts) plus any --email given;
- from everyone else, only questions that are clearly not questions:
  "test", "testing 123", "asdf", "hello", "ok", a single letter, only
  numbers or symbols, one repeated letter, or a long keyboard mash.
Short real questions such as "COR", "TOR", "NSTP" or an office name are
kept. Accounts are never deleted. A log's ticket (and its messages) goes
with it. Nothing is deleted without --apply, and the whole change is one
transaction.
"""

import re

from django.core.management.base import BaseCommand
from django.db import transaction
from django.db.models import Q

from users.models import User

from inquiry_logs.models import InquiryLog
from tickets.models import ISSUE_PATTERN, Ticket

TEST_EMAIL_SUFFIX = "@example.com"

JUNK_WORDS = {
    "test", "tests", "testing", "tester", "sample", "dummy", "trial", "try",
    "asdf", "asd", "asdfg", "asdfgh", "qwe", "qwer", "qwerty", "zxc", "zxcv", "sdf", "jkl",
    "hello", "helo", "hi", "hii", "hey", "yo", "ok", "okay", "k", "kk", "lol", "hmm", "hm",
    "this is a test", "sample question", "dummy question", "test question", "test lang",
    "hello world", "test ticket", "dummy ticket",
}
JUNK_PATTERNS = [
    re.compile(r"^(test|testing|sample|dummy|trial)( ?\d+)*$"),  # "test 1", "testing 123"
    re.compile(r"^(ha|he|hi|hu)+h?$"),  # "hahaha"
    re.compile(r"^(.)\1+$"),  # "aaaa", "...."
    re.compile(r"^[a-z]$"),  # a single letter
]
VOWELS = set("aeiouy")


def junk_reason(text):
    """Why this question is junk, or None if it looks real."""
    raw = (text or "").strip()
    if not raw:
        return "empty"
    if not re.search(r"[A-Za-z]", raw):
        return "no letters"
    words = re.sub(r"[^a-z0-9 ]+", " ", raw.lower()).split()
    normal = " ".join(words)
    if normal in JUNK_WORDS:
        return "test/greeting word"
    if any(pattern.match(normal) for pattern in JUNK_PATTERNS):
        return "test/greeting word"
    # Keyboard mash: one lowercase word, 6+ letters, no vowels ("sdfghj").
    # Uppercase acronyms (NSTP, ROTC) are real questions and are kept.
    if len(words) == 1 and raw.islower() and len(normal) >= 6 and not set(normal) & VOWELS:
        return "keyboard mash"
    return None


def ticket_question(ticket):
    match = ISSUE_PATTERN.match(ticket.issue_description or "")
    return match.group(1) if match else ticket.issue_description


class Command(BaseCommand):
    help = "Delete test and junk questions (dry run unless --apply)."

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true", help="Really delete (default: only list).")
        parser.add_argument("--email", nargs="*", default=[], help="More test accounts (all their questions go).")
        parser.add_argument(
            "--exclude", nargs="*", default=[], metavar="ID",
            help="Keep these: a log id (e.g. 12) or a ticket id with T: (e.g. T:40).",
        )

    def handle(self, *args, **options):
        emails = [email.strip().lower() for email in options["email"] if email.strip()]
        keep_logs = {int(x) for x in options["exclude"] if x.isdigit()}
        keep_tickets = {int(x[2:]) for x in options["exclude"] if x.upper().startswith("T:") and x[2:].isdigit()}

        test_account = Q(email__iendswith=TEST_EMAIL_SUFFIX)
        for email in emails:
            test_account |= Q(email__iexact=email)
        test_users = set(User.objects.filter(test_account).values_list("pk", flat=True))

        logs, tickets = [], []
        for log in InquiryLog.objects.select_related("user").order_by("log_id"):
            if log.log_id in keep_logs:
                continue
            email = log.user.email if log.user else ""
            if log.user_id in test_users:
                logs.append((log, "test account", email))
            elif reason := junk_reason(log.user_message):
                logs.append((log, reason, email))
        log_ids = {log.log_id for log, _, _ in logs}
        for ticket in Ticket.objects.select_related("user").order_by("ticket_id"):
            if ticket.ticket_id in keep_tickets or ticket.log_id in log_ids:
                continue  # kept, or already going with its log
            email = ticket.user.email if ticket.user else ""
            if ticket.user_id in test_users:
                tickets.append((ticket, "test account", email))
            elif reason := junk_reason(ticket_question(ticket)):
                tickets.append((ticket, reason, email))
        # A kept ticket keeps its log too.
        kept_log_ids = set(
            Ticket.objects.filter(ticket_id__in=keep_tickets).exclude(log=None).values_list("log_id", flat=True)
        )
        logs = [row for row in logs if row[0].log_id not in kept_log_ids]

        going_with_logs = Ticket.objects.filter(log_id__in=[log.log_id for log, _, _ in logs])
        self.stdout.write(f"Inquiry logs to delete: {len(logs)} (with {going_with_logs.count()} ticket(s) of theirs)")
        # Test accounts: one line each (they can have thousands of rows).
        per_account = {}
        for log, reason, email in logs + tickets:
            if reason == "test account":
                per_account[email] = per_account.get(email, 0) + 1
        if per_account:
            self.stdout.write(f"  From {len(per_account)} test account(s) - everything they asked:")
            for email, count in sorted(per_account.items()):
                self.stdout.write(f"    {email:<40} {count} item(s)")
            self.stdout.write("  Junk questions from other accounts:")
        for log, reason, email in logs:
            if reason == "test account":
                continue
            code = f" [{log.ticket.ticket_code}]" if hasattr(log, "ticket") else ""
            self.stdout.write(f"  {log.log_id:>6}{code}  {reason:<18} {email or '-':<34} {log.user_message[:70]!r}")
        self.stdout.write(f"Other tickets to delete: {len(tickets)}")
        for ticket, reason, email in tickets:
            if reason == "test account":
                continue
            self.stdout.write(
                f"  T:{ticket.ticket_id:<5} [{ticket.ticket_code}]  {reason:<18} {email or '-':<34} "
                f"{ticket_question(ticket)[:70]!r}"
            )

        if not options["apply"]:
            self.stdout.write(self.style.WARNING(
                "Dry run - nothing was deleted. Check the list; keep anything real with --exclude, "
                "then run again with --apply."
            ))
            return
        with transaction.atomic():
            # Tickets first (their messages go with them), then the logs.
            Ticket.objects.filter(pk__in=[ticket.pk for ticket, _, _ in tickets]).delete()
            going_with_logs.delete()
            InquiryLog.objects.filter(pk__in=[log.pk for log, _, _ in logs]).delete()
        self.stdout.write(self.style.SUCCESS(
            f"Deleted {len(logs)} inquiry log(s) and {len(tickets)} other ticket(s), with their tickets and messages."
        ))
