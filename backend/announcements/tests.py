from config.testing import BaseAPITestCase
from users.models import User


class AnnouncementPermissionTests(BaseAPITestCase):
    def test_students_read_and_only_superadmins_post(self):
        student = self.client_for(self.make_user("student@example.com"))
        superadmin = self.client_for(self.make_user("super@example.com", role=User.Role.SUPERADMIN))
        payload = {"title": "Enrollment opens", "content": "Enrollment opens Monday."}

        self.assertEqual(student.post("/api/v1/announcements/", payload, format="json").status_code, 403)
        self.assertEqual(superadmin.post("/api/v1/announcements/", payload, format="json").status_code, 201)
        self.assertEqual(student.get("/api/v1/announcements/").data["count"], 1)

    def test_blank_title_or_content_is_rejected(self):
        superadmin = self.client_for(self.make_user("super@example.com", role=User.Role.SUPERADMIN))
        response = superadmin.post("/api/v1/announcements/", {"title": "   ", "content": "  "}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("title", response.data["details"])
        self.assertIn("content", response.data["details"])


class OfficeAnnouncementTests(BaseAPITestCase):
    """Each office posts its own announcements; students see them all, labeled."""

    def setUp(self):
        super().setUp()
        from offices.models import Office
        from users.models import User

        self.osa = Office.objects.get(code="OSA")
        self.reg = Office.objects.get(code="REG")
        self.osa_admin = self.client_for(self.make_user("osa@example.com", role=User.Role.OFFICE_ADMIN, office=self.osa))
        self.reg_admin = self.client_for(self.make_user("reg@example.com", role=User.Role.OFFICE_ADMIN, office=self.reg))
        self.student = self.client_for(self.make_user("student@example.com"))

    def test_office_admin_posts_for_own_office_only(self):
        r = self.osa_admin.post("/api/v1/announcements/", {"title": "Org fair", "content": "Friday at the gym.", "office": self.reg.office_id}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["office_name"], self.osa.name)
        listed = self.student.get("/api/v1/announcements/").data
        rows = listed["results"] if isinstance(listed, dict) else listed
        self.assertEqual(rows[0]["office_name"], self.osa.name)
        url = f"/api/v1/announcements/{r.data['announcement_id']}/"
        self.assertEqual(self.reg_admin.patch(url, {"title": "Hijack"}, format="json").status_code, 403)
        self.assertEqual(self.reg_admin.delete(url).status_code, 403)
        self.assertEqual(self.osa_admin.patch(url, {"title": "Org fair (moved)"}, format="json").status_code, 200)
        mine = self.reg_admin.get("/api/v1/announcements/", {"mine": "true"}).data
        self.assertEqual(len(mine["results"] if isinstance(mine, dict) else mine), 0)
