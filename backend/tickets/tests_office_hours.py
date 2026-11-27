from datetime import datetime
from unittest import mock
from zoneinfo import ZoneInfo

from django.test import SimpleTestCase, override_settings

from config.testing import BaseAPITestCase, FakeOpenAI
from faqs.models import Faq
from inquiry_logs import services as chat_services

from .office_hours import office_hours_note

MANILA = ZoneInfo("Asia/Manila")


def at(day, hour, minute=0):
    """Manila time in the week of Mon Nov 23 2026 (23 = Monday ... 29 = Sunday)."""
    return datetime(2026, 11, day, hour, minute, tzinfo=MANILA)


class OfficeHoursNoteTests(SimpleTestCase):
    def test_no_note_during_office_hours(self):
        for when in (at(23, 8), at(25, 12, 30), at(28, 16, 59)):  # Mon 8:00, Wed noon, Sat 4:59 PM
            self.assertIsNone(office_hours_note(when), when)

    def test_after_5pm_on_a_weekday_says_tomorrow(self):
        note = office_hours_note(at(24, 17))  # Tuesday 5:00 PM
        self.assertEqual(note, "Our offices are open 8:00 AM to 5:00 PM, Monday to Saturday, "
                               "so a staff member will likely reply tomorrow.")

    def test_before_8am_says_later_today(self):
        self.assertTrue(office_hours_note(at(25, 6)).endswith("reply later today, once the office opens at 8:00 AM."))

    def test_saturday_evening_says_monday_and_sunday_says_tomorrow(self):
        self.assertTrue(office_hours_note(at(28, 19)).endswith("reply on Monday."))  # Saturday 7 PM
        self.assertTrue(office_hours_note(at(29, 10)).endswith("reply tomorrow."))  # Sunday 10 AM (Monday is tomorrow)

    def test_friday_evening_says_tomorrow_because_saturday_is_open(self):
        self.assertTrue(office_hours_note(at(27, 20)).endswith("reply tomorrow."))

    @override_settings(OFFICE_WORK_DAYS=[0, 1, 2, 3, 4], OFFICE_OPEN_HOUR=9, OFFICE_CLOSE_HOUR=16)
    def test_hours_and_days_come_from_settings(self):
        note = office_hours_note(at(27, 16))  # Friday 4 PM
        self.assertEqual(note, "Our offices are open 9:00 AM to 4:00 PM, Monday to Friday, "
                               "so a staff member will likely reply on Monday.")


class OfficeHoursInChatTests(BaseAPITestCase):
    def setUp(self):
        super().setUp()
        Faq.objects.create(intent_keyword="scholarship_requirements", question_text="What are scholarship requirements?",
                           answer_content="Submit your COR, a 2x2 ID picture, and your grades.", category="General")
        self.client = self.client_for(self.make_user("student@example.com"))

    def ask(self, message, decision, when):
        with mock.patch.object(chat_services, "_client", FakeOpenAI(decision)), \
                mock.patch("tickets.office_hours.timezone.now", return_value=when):
            return self.client.post("/api/v1/chat/ask/", {"message": message}, format="json")

    def test_ticket_after_hours_gets_the_note(self):
        response = self.ask("my math grade was encoded wrong", {"message_type": "needs_staff"}, at(24, 19))
        self.assertTrue(response.data["is_escalated"])
        self.assertIn("staff member will likely reply tomorrow.", response.data["reply"])

    def test_ticket_during_hours_has_no_note(self):
        response = self.ask("my math grade was encoded wrong", {"message_type": "needs_staff"}, at(24, 10))
        self.assertTrue(response.data["is_escalated"])
        self.assertNotIn("Our offices are open", response.data["reply"])

    def test_repeat_ticket_after_hours_gets_the_note(self):
        self.ask("my math grade was encoded wrong", {"message_type": "needs_staff"}, at(24, 10))
        response = self.ask("my math grade was encoded wrong", {"message_type": "needs_staff"}, at(28, 21))
        self.assertEqual(response.data["detected_intent"], "duplicate_ticket")
        self.assertIn("likely reply on Monday.", response.data["reply"])

    def test_faq_answer_never_gets_the_note(self):
        response = self.ask("What are scholarship requirements?", {}, at(24, 22))
        self.assertTrue(response.data["is_answer"])
        self.assertNotIn("Our offices are open", response.data["reply"])

    def test_still_need_help_returns_the_note(self):
        ticket_id = self.ask("What are scholarship requirements?", {}, at(24, 10)).data["ticket_id"]
        with mock.patch("tickets.office_hours.timezone.now", return_value=at(24, 18)):
            late = self.client.post(f"/api/v1/tickets/{ticket_id}/follow-up/")
        self.assertEqual(late.status_code, 200)
        self.assertIn("likely reply tomorrow.", late.data["office_hours_note"])

    def test_still_need_help_during_hours_has_no_note(self):
        ticket_id = self.ask("What are scholarship requirements?", {}, at(24, 10)).data["ticket_id"]
        with mock.patch("tickets.office_hours.timezone.now", return_value=at(24, 11)):
            response = self.client.post(f"/api/v1/tickets/{ticket_id}/follow-up/")
        self.assertIsNone(response.data["office_hours_note"])
