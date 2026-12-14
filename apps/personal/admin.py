from django.contrib import admin

from .models import Artifact, FileActivity


@admin.register(FileActivity)
class FileActivityAdmin(admin.ModelAdmin):
    list_display = [
        'user', 'day', 'action', 'subject_type', 'subject_key', 'subject_name',
    ]


@admin.register(Artifact)
class ArtifactAdmin(admin.ModelAdmin):
    list_display = ['owner', 'kind', 'display_name', 'size_bytes', 'created_at']
