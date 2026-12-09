from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from .models import KanbanTask

User = get_user_model()


class AuthCacheYPaginacionTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(username='perf', password='testpass123')
        self.token = str(RefreshToken.for_user(self.user).access_token)
        self.client = APIClient()
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {self.token}')

    def _consultas(self):
        with CaptureQueriesContext(connection) as q:
            r = self.client.get('/api/kanban-tasks/')
        return r, len(q)

    def test_usuario_se_cachea_y_ahorra_una_consulta(self):
        _, primera = self._consultas()
        r, segunda = self._consultas()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(segunda, primera - 1)

    def test_cierre_de_sesiones_invalida_la_cache(self):
        self.assertEqual(self._consultas()[0].status_code, 200)
        from django.utils import timezone
        from datetime import timedelta
        self.user.sessions_invalidated_at = timezone.now() + timedelta(seconds=5)
        self.user.save(update_fields=['sessions_invalidated_at'])
        self.assertEqual(self._consultas()[0].status_code, 401)

    def test_desactivar_usuario_invalida_la_cache(self):
        self.assertEqual(self._consultas()[0].status_code, 200)
        self.user.is_active = False
        self.user.save(update_fields=['is_active'])
        self.assertEqual(self._consultas()[0].status_code, 401)

    def test_pagina_corta_sin_count_y_forma_de_respuesta_igual(self):
        for i in range(3):
            KanbanTask.objects.create(user=self.user, titulo=f't{i}', columna='Backlog')
        with CaptureQueriesContext(connection) as q:
            r = self.client.get('/api/kanban-tasks/')
        self.assertFalse([x for x in q.captured_queries if 'COUNT(' in x['sql']])
        # Listado (1) + responsables en lote (1); el usuario va por force_authenticate o caché.
        self.assertLessEqual(len(q), 3)
        self.assertEqual(r.data['count'], 3)
        self.assertEqual(len(r.data['results']), 3)
        self.assertIsNone(r.data['next'])
        self.assertIsNone(r.data['previous'])

    def test_pagina_llena_cuenta_y_enlaza_siguiente(self):
        for i in range(55):
            KanbanTask.objects.create(user=self.user, titulo=f't{i}', columna='Backlog')
        r = self.client.get('/api/kanban-tasks/')
        self.assertEqual(r.data['count'], 55)
        self.assertEqual(len(r.data['results']), 50)
        self.assertIsNotNone(r.data['next'])
        r2 = self.client.get('/api/kanban-tasks/?page=2')
        self.assertEqual(len(r2.data['results']), 5)
        self.assertIsNotNone(r2.data['previous'])
        self.assertEqual(self.client.get('/api/kanban-tasks/?page=9').status_code, 404)


class ResponsableKanbanTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(username='resp', password='testpass123')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_responsable_en_una_consulta_y_toma_la_mas_reciente(self):
        from .models import ActionDelegation
        for i in range(10):
            KanbanTask.objects.create(user=self.user, titulo=f't{i}', columna='Backlog')
        ActionDelegation.objects.create(user=self.user, titulo='t1', responsable='Ana')
        d2 = ActionDelegation.objects.create(user=self.user, titulo='t1', responsable='Luis')
        ActionDelegation.objects.create(
            user=self.user, titulo='t2', responsable='Hecho',
            estado=ActionDelegation.Estado.COMPLETADA)
        with CaptureQueriesContext(connection) as q:
            r = self.client.get('/api/kanban-tasks/')
        por_titulo = {t['titulo']: t['responsable'] for t in r.data['results']}
        self.assertEqual(por_titulo['t1'], 'Luis')
        self.assertEqual(por_titulo['t2'], '')
        self.assertEqual(por_titulo['t0'], '')
        deleg = [x for x in q.captured_queries if 'actiondelegation' in x['sql']]
        self.assertEqual(len(deleg), 1)
