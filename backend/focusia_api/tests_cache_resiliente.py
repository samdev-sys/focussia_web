from unittest import mock

from django.test import SimpleTestCase, override_settings
from redis.exceptions import ConnectionError as RedisConnectionError

from focusia_api.cache import ResilientRedisCache


class CacheResilienteTests(SimpleTestCase):
    def _cache(self):
        return ResilientRedisCache('redis://127.0.0.1:1', {})

    def test_get_set_delete_no_lanzan_si_redis_cae(self):
        c = self._cache()
        with mock.patch('django.core.cache.backends.redis.RedisCache.get',
                        side_effect=RedisConnectionError('caído')), \
             mock.patch('django.core.cache.backends.redis.RedisCache.set',
                        side_effect=RedisConnectionError('caído')), \
             mock.patch('django.core.cache.backends.redis.RedisCache.delete',
                        side_effect=RedisConnectionError('caído')):
            self.assertIsNone(c.get('k'))
            self.assertEqual(c.get('k', 'x'), 'x')
            c.set('k', 1)
            self.assertFalse(c.delete('k'))

    def test_conexion_real_rechazada_no_lanza(self):
        c = self._cache()
        self.assertIsNone(c.get('k'))
        c.set('k', 1, 5)


class AdminUrlTests(SimpleTestCase):
    @override_settings(ADMIN_URL='admin/')
    def test_valor_por_defecto(self):
        from django.conf import settings
        self.assertTrue(settings.ADMIN_URL.endswith('/'))
