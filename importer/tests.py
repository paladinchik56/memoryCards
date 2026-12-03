import io
import tempfile
from datetime import timedelta
from unittest import mock

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.urls import reverse
from PIL import Image, ImageDraw

from accounts.models import Profile
from cards.models import Card, Collection

from . import keystore, pipeline, providers
from .models import AiSettings, DraftCard, ImportJob


class FakeProvider:
    name, model = 'anthropic', 'fake-model'

    def __init__(self, cards=None, error=None):
        self.cards = cards or []
        self.error = error
        self.calls = []

    def extract(self, system, parts, schema):
        self.calls.append(parts)
        if self.error:
            raise providers.ProviderError(self.error)
        if schema is pipeline.REWRITE_SCHEMA:
            return {'answer': 'Short.'}
        return {'cards': self.cards}

    def list_models(self):
        return ['claude-opus-5-5', 'claude-sonnet-5-5']


def card(**kw):
    base = {'kind': 'definition', 'question': 'Q', 'answer': 'A', 'page': 1, 'quote': '', 'confidence': 'high',
            'figure': [], 'labels': []}
    base.update(kw)
    return base


def screenshot():
    img = Image.new('RGB', (400, 300), 'white')
    d = ImageDraw.Draw(img)
    d.ellipse((120, 80, 280, 220), outline='green', width=4)
    d.text((10, 10), 'Nucleus', fill='black')
    out = io.BytesIO()
    img.save(out, 'PNG')
    return out.getvalue()


@override_settings(AI_IMPORT_SYNC=True, AI_SERVER_KEY='', PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])
class ImportTests(TestCase):
    def setUp(self):
        self.media = tempfile.TemporaryDirectory()
        self.override = override_settings(MEDIA_ROOT=self.media.name)
        self.override.enable()
        self.user = User.objects.create_user('alice@example.com', email='alice@example.com', password='pw12345')
        Profile.objects.create(user=self.user, nickname='alice')
        self.client.defaults['HTTP_ACCEPT_LANGUAGE'] = 'ru'
        self.client.force_login(self.user)
        AiSettings.objects.create(user=self.user, key_encrypted=keystore.encrypt('sk-test'), key_hint='…test')

    def tearDown(self):
        self.override.disable()
        self.media.cleanup()

    def upload(self, fake, name='notes.txt', data='Узел — точка соединения трёх и более ветвей.\n\nВторой абзац.'.encode(), **extra):
        files = [SimpleUploadedFile(name, data)] if not isinstance(data, list) else [SimpleUploadedFile(n, d) for n, d in data]
        with mock.patch.object(providers, 'for_user', return_value=providers.Choice(fake, False)):
            return self.client.post(reverse('importer:new'), {'files': files, 'language': 'ru', **extra})

    def test_text_file_becomes_drafts_and_cards(self):
        Card.objects.create(user=self.user, question='Ветвь', answer='old')
        fake = FakeProvider([
            card(question='Узел (Knoten)', answer='Точка соединения трёх и более ветвей.', quote='точка соединения трёх'),
            card(question='Ветвь', answer='Участок цепи'),
            card(question='', answer='dropped: no question'),
        ])
        res = self.upload(fake)
        job = ImportJob.objects.get()
        self.assertRedirects(res, reverse('importer:job', args=[job.uuid]))
        self.assertEqual(job.status, ImportJob.DONE)
        self.assertEqual(job.pages_total, 1)
        drafts = list(job.drafts.all())
        self.assertEqual([d.question for d in drafts], ['Узел (Knoten)', 'Ветвь'])
        self.assertTrue(drafts[1].duplicate)
        self.assertFalse(drafts[1].selected)
        # The page text and the system prompt went to the model.
        self.assertIn('=== Page 1 ===', fake.calls[0][0][1])

        page = self.client.get(reverse('importer:job', args=[job.uuid])).content.decode()
        self.assertIn('Узел (Knoten)', page)
        self.assertIn('<mark>точка соединения трёх</mark>', page)

        # Autosave an edit, then add the selected cards into a new topic and the blitz.
        r = self.client.post(reverse('importer:draft_update', args=[job.uuid, 0]), {'answer': 'Точка, где сходятся ≥ 3 ветви.'})
        self.assertEqual(r.json()['selected'], 1)
        self.client.post(reverse('importer:add', args=[job.uuid]), {'topic': 'new', 'new_name': 'ET1', 'blitz': '1'})
        added = Card.objects.get(question='Узел (Knoten)')
        self.assertEqual(added.answer, 'Точка, где сходятся ≥ 3 ветви.')
        self.assertEqual(added.collection.name, 'ET1')
        self.assertTrue(added.in_pool)
        self.assertFalse(Card.objects.filter(answer='Участок цепи').exists())
        # Adding again does not duplicate.
        self.client.post(reverse('importer:add', args=[job.uuid]), {'topic': str(added.collection.uuid)})
        self.assertEqual(Card.objects.filter(question='Узел (Knoten)').count(), 1)

    def test_screenshot_picture_card_crops_and_masks(self):
        fake = FakeProvider([card(kind='picture', question='Подпишите части клетки', answer='',
                                  figure=[0.0, 0.0, 0.8, 0.8], labels=[{'text': 'Nucleus', 'box': [0.0, 0.0, 0.2, 0.1]}])])
        self.upload(fake, data=[('a.png', screenshot()), ('b.png', screenshot())])
        job = ImportJob.objects.get()
        self.assertEqual((job.kind, job.pages_total), ('images', 2))
        d = job.drafts.get()
        self.assertEqual(d.kind, DraftCard.PICTURE)
        self.assertTrue(d.image.startswith(f'card_images/{self.user.id}/'))
        x, y, w, h = d.masks[0]
        self.assertAlmostEqual(w, (0.2 + 0.008) / 0.8, places=3)
        # The model saw the screenshots.
        self.assertTrue(any(p[0] == 'image' for p in fake.calls[0]))
        self.client.post(reverse('importer:add', args=[job.uuid]), {'topic': ''})
        c = Card.objects.get(question='Подпишите части клетки')
        self.assertEqual((c.image, c.masks), (d.image, d.masks))

    def test_pdf_source_and_viewer(self):
        from PIL import Image as I
        buf = io.BytesIO()
        I.new('RGB', (200, 100), 'white').save(buf, 'PDF')
        fake = FakeProvider([card(question='X', answer='Y')])
        self.upload(fake, name='doc.pdf', data=buf.getvalue())
        job = ImportJob.objects.get()
        self.assertEqual(job.status, ImportJob.DONE, job.error)
        self.assertTrue(job.pages.get().image)
        res = self.client.get(reverse('importer:source', args=[job.uuid, 1]))
        self.assertContains(res, 'X')

    def test_provider_error_is_shown(self):
        self.upload(FakeProvider(error='auth'))
        job = ImportJob.objects.get()
        self.assertEqual((job.status, job.error), (ImportJob.FAILED, 'auth'))
        self.assertContains(self.client.get(reverse('importer:job', args=[job.uuid])), 'Ключ ИИ не подходит')

    def test_wrong_format_and_no_key(self):
        self.upload(FakeProvider(), name='x.docx', data=b'zz')
        self.assertFalse(ImportJob.objects.exists())
        AiSettings.objects.all().delete()
        res = self.client.get(reverse('importer:new'))
        self.assertContains(res, 'Не задан ключ ИИ')

    def test_shorter_proposal_take_and_revert(self):
        fake = FakeProvider([card(question='Q1', answer='A long answer.')])
        self.upload(fake)
        job = ImportJob.objects.get()
        url = reverse('importer:draft_action', args=[job.uuid, 0])
        with mock.patch.object(providers, 'for_user', return_value=providers.Choice(fake, False)):
            self.client.post(url, {'op': 'shorter'})
        self.assertEqual(job.drafts.get().proposal, 'Short.')
        self.client.post(url, {'op': 'take'})
        self.assertEqual(job.drafts.get().answer, 'Short.')
        self.client.post(url, {'op': 'revert'})
        self.assertEqual(job.drafts.get().answer, 'A long answer.')

    def test_ai_settings_encrypts_the_key(self):
        with mock.patch.object(providers, 'make', return_value=FakeProvider()):
            self.client.post(reverse('importer:settings'), {'provider': 'anthropic', 'key': 'sk-ant-secret1234', 'model': ''})
        s = AiSettings.objects.get(user=self.user)
        self.assertNotIn('secret', s.key_encrypted)
        self.assertEqual(keystore.decrypt(s.key_encrypted), 'sk-ant-secret1234')
        self.assertEqual((s.key_hint, s.model), ('…1234', 'claude-opus-5-5'))
        page = self.client.get(reverse('importer:settings')).content.decode()
        self.assertNotIn('sk-ant-secret1234', page)

    @override_settings(AI_SERVER_KEY='server-key', AI_SERVER_DAILY_PAGES=1)
    def test_server_key_daily_limit(self):
        AiSettings.objects.all().delete()
        fake = FakeProvider([card()])
        with mock.patch.object(providers, 'make', return_value=fake):
            self.client.post(reverse('importer:new'), {'files': [SimpleUploadedFile('a.txt', b'one')]})
            self.client.post(reverse('importer:new'), {'files': [SimpleUploadedFile('b.txt', b'two')]})
        first, second = ImportJob.objects.order_by('created_at')
        self.assertEqual((first.status, first.used_server_key), (ImportJob.DONE, True))
        self.assertEqual((second.status, second.error), (ImportJob.FAILED, 'limit'))

    def test_job_cut_off_by_a_restart_fails(self):
        job = ImportJob.objects.create(user=self.user, filename='x.pdf', kind='pdf', status=ImportJob.RUNNING)
        ImportJob.objects.filter(pk=job.pk).update(updated_at=job.updated_at - timedelta(hours=1))
        self.assertContains(self.client.get(reverse('importer:job', args=[job.uuid])), 'сервер перезапустился')

    def test_other_users_job_is_hidden(self):
        self.upload(FakeProvider([card()]))
        job = ImportJob.objects.get()
        bob = User.objects.create_user('bob@example.com', password='pw12345')
        self.client.force_login(bob)
        self.assertEqual(self.client.get(reverse('importer:job', args=[job.uuid])).status_code, 404)
        self.assertEqual(self.client.post(reverse('importer:draft_update', args=[job.uuid, 0]), {'selected': '0'}).status_code, 404)


@override_settings(AI_IMPORT_SYNC=True, AI_SERVER_KEY='')
class ImportApiTests(TestCase):
    def setUp(self):
        from rest_framework.authtoken.models import Token
        from rest_framework.test import APIClient
        self.media = tempfile.TemporaryDirectory()
        self.override = override_settings(MEDIA_ROOT=self.media.name)
        self.override.enable()
        self.user = User.objects.create_user('alice@example.com', email='alice@example.com', password='pw12345')
        Profile.objects.create(user=self.user, nickname='alice')
        self.api = APIClient()
        self.api.credentials(HTTP_AUTHORIZATION='Token ' + Token.objects.create(user=self.user).key)

    def tearDown(self):
        self.override.disable()
        self.media.cleanup()

    def test_no_key_then_full_flow(self):
        r = self.api.get('/api/import/')
        self.assertIsNone(r.json()['provider']['source'])
        r = self.api.post('/api/import/', {'files': [SimpleUploadedFile('a.txt', b'text')]}, format='multipart')
        self.assertEqual((r.status_code, r.json()['error']), (400, 'no_provider'))

        with mock.patch.object(providers, 'make', return_value=FakeProvider()):
            r = self.api.post('/api/ai-settings/', {'provider': 'anthropic', 'key': 'sk-ant-abcd9999'}, format='json')
        self.assertEqual((r.json()['key_hint'], r.json()['model']), ('…9999', 'claude-opus-5-5'))
        self.assertIn('claude-sonnet-5-5', r.json()['models'])

        fake = FakeProvider([card(question='Узел', answer='Точка', quote='Узел'), card(question='Ветвь', answer='Участок')])
        with mock.patch.object(providers, 'for_user', return_value=providers.Choice(fake, False)):
            r = self.api.post('/api/import/', {'files': [SimpleUploadedFile('a.txt', 'Узел — точка.'.encode())],
                                               'language': 'ru', 'topic': 'not-a-uuid'}, format='multipart')
        self.assertEqual(r.status_code, 201)
        uuid = r.json()['uuid']
        detail = self.api.get(f'/api/import/{uuid}/').json()
        self.assertEqual(detail['status'], 'done')
        self.assertEqual([d['question'] for d in detail['drafts']], ['Узел', 'Ветвь'])
        pages = self.api.get(f'/api/import/{uuid}/pages/').json()
        self.assertEqual(pages[0]['drafts'][0]['position'], 0)
        self.assertIn('Узел', pages[0]['text'])

        r = self.api.patch(f'/api/import/{uuid}/d/1/', {'selected': False, 'answer': 'Участок цепи'}, format='json')
        self.assertEqual((r.json()['selected'], r.json()['answer']), (False, 'Участок цепи'))
        with mock.patch.object(providers, 'for_user', return_value=providers.Choice(fake, False)):
            r = self.api.post(f'/api/import/{uuid}/d/0/action/', {'op': 'shorter'}, format='json')
        self.assertEqual(r.json()['proposal'], 'Short.')
        r = self.api.post(f'/api/import/{uuid}/add/', {'topic': 'new', 'new_name': 'ET1', 'blitz': True}, format='json')
        self.assertEqual(r.json()['added'], 1)
        c = Card.objects.get(user=self.user)
        self.assertEqual((c.question, c.collection.name, c.in_pool), ('Узел', 'ET1', True))
        self.assertEqual(str(c.collection.uuid), r.json()['collection'])

        self.assertEqual(self.api.delete(f'/api/import/{uuid}/').status_code, 204)
        self.assertEqual(self.api.get(f'/api/import/{uuid}/').status_code, 404)

    def test_provider_error_on_rewrite(self):
        AiSettings.objects.create(user=self.user, key_encrypted=keystore.encrypt('k'))
        fake = FakeProvider([card()])
        with mock.patch.object(providers, 'for_user', return_value=providers.Choice(fake, False)):
            uuid = self.api.post('/api/import/', {'files': [SimpleUploadedFile('a.txt', b'x')]}, format='multipart').json()['uuid']
        with mock.patch.object(providers, 'for_user', return_value=providers.Choice(FakeProvider(error='rate'), False)):
            r = self.api.post(f'/api/import/{uuid}/d/0/action/', {'op': 'precise'}, format='json')
        self.assertEqual((r.status_code, r.json()['error']), (502, 'rate'))
