from rest_framework import generics

from .models import Announcement
from .permissions import IsAdminOrReadOnly
from .serializers import AnnouncementSerializer


class AnnouncementListCreateView(generics.ListCreateAPIView):
    """GET all logged-in users (every office's announcements, labeled with
    the office). POST: Super Admin, or an Office Admin for their own office.
    ?mine=true limits an Office Admin's list to their office's announcements."""

    queryset = Announcement.objects.select_related("office")

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if self.request.query_params.get("mine") in ("true", "1") and user.role == user.Role.OFFICE_ADMIN:
            qs = qs.filter(office_id=user.office_id)
        return qs
    serializer_class = AnnouncementSerializer
    permission_classes = [IsAdminOrReadOnly]


class AnnouncementDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = Announcement.objects.select_related("office")
    serializer_class = AnnouncementSerializer
    permission_classes = [IsAdminOrReadOnly]
    lookup_url_kwarg = "announcement_id"