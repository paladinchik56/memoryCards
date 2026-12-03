from django.urls import path

from . import views

app_name = 'importer'

urlpatterns = [
    path('import/', views.new, name='new'),
    path('import/<uuid:uuid>/', views.job, name='job'),
    path('import/<uuid:uuid>/status/', views.status, name='status'),
    path('import/<uuid:uuid>/select/', views.draft_select_all, name='select_all'),
    path('import/<uuid:uuid>/add/', views.add, name='add'),
    path('import/<uuid:uuid>/delete/', views.delete, name='delete'),
    path('import/<uuid:uuid>/source/<int:number>/', views.source, name='source'),
    path('import/<uuid:uuid>/d/<int:pos>/', views.draft_update, name='draft_update'),
    path('import/<uuid:uuid>/d/<int:pos>/action/', views.draft_action, name='draft_action'),
    path('profile/ai/', views.ai_settings, name='settings'),
]
