import json
from io import StringIO
from pathlib import Path

from django.core.management import call_command
from django.test import TestCase

from faqs.models import Faq
from inquiry_logs.management.commands.cleanup_junk import junk_reason
from inquiry_logs.models import InquiryLog
from tickets.models import Ticket, TicketMessage
from tickets.services import create_ticket_from_log
from users.models import User


class JunkReasonTests(TestCase):
    def test_junk(self):
        for text in ["test", "Testing 123", "TEST!!", "asdf", "hello", "Hi", "ok", "x", "12345", "???",
                     "hahaha", "aaaa", "sdfghjk", "this is a test", "dummy question"]:
            self.assertIsNotNone(junk_reason(text), text)

    def test_real_questions_kept(self):
        for text in ["COR", "TOR", "NSTP", "ROTC", "Registrar", "Paano mag enroll?", "how to enroll",
                     "Where is the clinic?", "ID", "LOA", "Hi, how do I get my COR?", "test schedule for USTAT?"]:
            self.assertIsNone(junk_reason(text), text)


class CleanupJunkTests(TestCase):
    def setUp(self):
        self.real = User.objects.create_user(email="real@gmail.com", password="x-Strong-2026", role=User.Role.STUDENT)
        self.tester = User.objects.create_user(
            email="zz.browser.student@example.com", password="x-Strong-2026", role=User.Role.STUDENT
        )
        self.team = User.objects.create_user(email="team@gmail.com", password="x-Strong-2026", role=User.Role.STUDENT)

    def ask(self, user, text, ticket=True):
        log = InquiryLog.objects.create(user=user, user_message=text, detected_intent="x", chatbot_response="y",
                                        is_escalated=ticket)
        return create_ticket_from_log(log) if ticket else log

    def run_cmd(self, *args):
        out = StringIO()
        call_command("cleanup_junk", *args, stdout=out)
        return out.getvalue()

    def test_dry_run_lists_and_apply_deletes_only_junk(self):
        real = self.ask(self.real, "How do I get my COR?")
        real_short = self.ask(self.real, "NSTP", ticket=False)
        junk = self.ask(self.real, "asdf")
        TicketMessage.objects.create(ticket=junk, sender=self.real, sender_role="student", body="hello")
        from_tester = self.ask(self.tester, "How do I enroll?")
        from_team = self.ask(self.team, "How do I enroll?")

        out = self.run_cmd("--email", "team@gmail.com")
        self.assertIn("'asdf'", out)
        self.assertIn("zz.browser.student@example.com", out)
        self.assertIn("Dry run", out)
        self.assertEqual(Ticket.objects.count(), 4)

        self.run_cmd("--email", "team@gmail.com", "--apply")
        self.assertEqual(set(Ticket.objects.values_list("pk", flat=True)), {real.pk})
        self.assertTrue(InquiryLog.objects.filter(pk=real_short.pk).exists())
        for gone in (junk, from_tester, from_team):
            self.assertFalse(InquiryLog.objects.filter(pk=gone.log_id).exists())
        self.assertFalse(TicketMessage.objects.exists())
        self.assertEqual(User.objects.count(), 3)  # accounts are never deleted

    def test_exclude_keeps_items(self):
        log_junk = self.ask(self.real, "test", ticket=False)
        ticket_junk = self.ask(self.real, "hello")
        self.run_cmd("--exclude", str(log_junk.pk), f"T:{ticket_junk.pk}", "--apply")
        self.assertTrue(InquiryLog.objects.filter(pk=log_junk.pk).exists())
        self.assertTrue(Ticket.objects.filter(pk=ticket_junk.pk).exists())
        self.assertTrue(InquiryLog.objects.filter(pk=ticket_junk.log_id).exists())


class OfficeFaqFileTests(TestCase):
    FILE = Path(__file__).resolve().parents[1] / "faqs" / "data" / "office_faqs_nov2026.json"

    def test_file_imports(self):
        rows = json.loads(self.FILE.read_text(encoding="utf-8"))
        self.assertEqual(len(rows), 40)
        call_command("import_faqs", "--file", str(self.FILE), "--apply", stdout=StringIO())
        self.assertEqual(Faq.objects.count(), 40)
        self.assertTrue(Faq.objects.filter(intent_keyword="what_is_ustat").exists())
