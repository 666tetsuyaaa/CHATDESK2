from rest_framework.permissions import SAFE_METHODS, BasePermission


class IsAdminOrReadOnly(BasePermission):
    """Everyone logged in can read. The Super Admin can write any
    announcement; an Office Admin only their own office's (the office is set
    for them, see AnnouncementSerializer)."""

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        if request.method in SAFE_METHODS:
            return True
        role = request.user.role
        if role == request.user.Role.SUPERADMIN:
            return True
        return role == request.user.Role.OFFICE_ADMIN and request.user.office_id is not None

    def has_object_permission(self, request, view, obj):
        if request.method in SAFE_METHODS or request.user.role == request.user.Role.SUPERADMIN:
            return True
        return obj.office_id is not None and obj.office_id == request.user.office_id
