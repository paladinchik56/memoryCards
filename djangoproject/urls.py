"""
URL configuration for djangoproject project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.1/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.conf import settings
from django.urls import include, path, re_path
from django.views.static import serve

from web import views as web_views
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.conf import settings
from django.urls import include, path, re_path
from django.views.static import serve

from web import views as web_views


urlpatterns = [
    path('admin/', admin.site.urls),
    path('accounts/', include('accounts.urls')),
    path('api/', include('api.urls')),
    path('', web_views.home, name='home'),
    path('', include('importer.urls')),
    path('', include('web.urls')),
    # Card pictures. The project runs on runserver (no separate web server), so Django serves them.
    re_path(r'^media/(?P<path>(?:card_images|import_pages)/.+)$', lambda request, path: serve(request, path, settings.MEDIA_ROOT)),
]
