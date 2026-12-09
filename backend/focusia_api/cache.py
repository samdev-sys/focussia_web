"""Caché Redis tolerante a caídas.

Con `RedisCache` de Django, si Redis no responde cada `get`/`set` lanza
`ConnectionError`, y como el login por JWT y los límites de peticiones (DRF
throttling) usan la caché, toda la API devolvía 500. Aquí las operaciones de
caché que fallan por red se registran y se tratan como un fallo de caché:
`get` devuelve el valor por defecto y `set`/`delete` no hacen nada. El usuario
del JWT se vuelve a leer de la BD y los límites de peticiones quedan sin
aplicar mientras dure la caída (fallo abierto).
"""

import logging

from django.core.cache.backends.redis import RedisCache
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)


def _tolerante(nombre, defecto):
    def envoltura(self, *args, **kwargs):
        try:
            return getattr(super(ResilientRedisCache, self), nombre)(*args, **kwargs)
        except (RedisError, OSError) as exc:
            logger.warning('Redis no disponible en cache.%s: %s', nombre, exc)
            return defecto(*args, **kwargs) if callable(defecto) else defecto
    envoltura.__name__ = nombre
    return envoltura


class ResilientRedisCache(RedisCache):
    get = _tolerante('get', lambda key, default=None, *a, **k: default)
    set = _tolerante('set', None)
    add = _tolerante('add', False)
    delete = _tolerante('delete', False)
    get_many = _tolerante('get_many', {})
    set_many = _tolerante('set_many', lambda *a, **k: [])
    delete_many = _tolerante('delete_many', None)
    incr = _tolerante('incr', 0)
    touch = _tolerante('touch', False)
    has_key = _tolerante('has_key', False)
