from rest_framework import serializers

from offices.models import Office

from .models import Announcement

CONTENT_MAX_LENGTH = 5000


class AnnouncementSerializer(serializers.ModelSerializer):
    created_by = serializers.PrimaryKeyRelatedField(read_only=True)
    content = serializers.CharField(max_length=CONTENT_MAX_LENGTH)
    # Only the Super Admin chooses (or clears) the office; an Office Admin's
    # announcements always belong to their own office.
    office = serializers.PrimaryKeyRelatedField(queryset=Office.objects.all(), required=False, allow_null=True)
    office_name = serializers.CharField(source="office.name", read_only=True, default=None)

    class Meta:
        model = Announcement
        fields = ["announcement_id", "title", "content", "office", "office_name", "created_by", "created_at", "updated_at"]
        read_only_fields = ["announcement_id", "office_name", "created_by", "created_at", "updated_at"]

    def validate_title(self, value):
        value = " ".join(value.split())
        if not value:
            raise serializers.ValidationError("Title can't be empty.")
        return value

    def validate_content(self, value):
        if not value.strip():
            raise serializers.ValidationError("Content can't be empty.")
        return value.strip()

    def _scope_office(self, validated_data):
        user = self.context["request"].user
        if user.role != user.Role.SUPERADMIN:
            validated_data["office"] = user.office
        return validated_data

    def create(self, validated_data):
        validated_data["created_by"] = self.context["request"].user
        return super().create(self._scope_office(validated_data))

    def update(self, instance, validated_data):
        return super().update(instance, self._scope_office(validated_data))