from django.contrib import admin
from django.urls import path

from accounts.security import limit_admin_login
from config.api import api

urlpatterns = [
    path("admin/login/", limit_admin_login(admin.site.login)),
    path("admin/", admin.site.urls),
    path("api/", api.urls),
]
