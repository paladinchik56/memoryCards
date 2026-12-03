from django.urls import path

from importer import api as import_api

from . import views

app_name = 'api'

urlpatterns = [
    path('auth/token/', views.auth_token, name='token'),
    path('auth/logout/', views.auth_logout, name='logout'),
    path('me/', views.me, name='me'),
    path('scheduler/', views.scheduler, name='scheduler'),
    path('library/', views.library, name='library'),
    path('shared/<uuid:token>/', views.shared_collection, name='shared'),
    path('shared/<uuid:token>/take/', views.take, name='take'),
    path('shared/<uuid:token>/subscribe/', views.subscribe, name='subscribe'),
    path('shared/<uuid:token>/blitz/', views.add_to_blitz, name='add_to_blitz'),
    path('shared/<uuid:token>/copy/', views.copy_to_topic, name='copy'),
    path('authors/<str:nickname>/', views.author, name='author'),
    path('account/', views.account, name='account'),
    path('images/', views.upload_image, name='images'),
    path('sync/', views.sync, name='sync'),
    path('import/', import_api.jobs, name='import_jobs'),
    path('import/<uuid:uuid>/', import_api.job_detail, name='import_job'),
    path('import/<uuid:uuid>/pages/', import_api.job_pages, name='import_pages'),
    path('import/<uuid:uuid>/select/', import_api.select_all, name='import_select'),
    path('import/<uuid:uuid>/add/', import_api.add, name='import_add'),
    path('import/<uuid:uuid>/d/<int:pos>/', import_api.draft_update, name='import_draft'),
    path('import/<uuid:uuid>/d/<int:pos>/action/', import_api.draft_action, name='import_draft_action'),
    path('ai-settings/', import_api.ai_settings, name='ai_settings'),
]
