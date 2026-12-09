"""Paginación que evita el `COUNT(*)` cuando la primera página no está llena.

`PageNumberPagination` hace siempre dos consultas: `COUNT(*)` y el listado.
Aquí la página 1 se lee primero; si trae menos filas que `page_size`, ese
número ya es el total y no hace falta el `COUNT`. Con la página llena se hace
el `COUNT` como antes, y la página 1 se reutiliza sin repetir la consulta.
La forma de la respuesta (`count`, `next`, `previous`, `results`) no cambia.
"""
from django.core.paginator import Paginator
from django.utils.functional import cached_property
from rest_framework.pagination import PageNumberPagination


class SinCountPaginator(Paginator):
    _primera = None

    @cached_property
    def count(self):
        lista = self.object_list
        if hasattr(lista, 'query'):
            self._primera = list(lista[:self.per_page])
            if len(self._primera) < self.per_page:
                return len(self._primera)
        return self._contar(lista)

    @staticmethod
    def _contar(lista):
        try:
            return lista.count()
        except (AttributeError, TypeError):
            return len(lista)

    def page(self, number):
        number = self.validate_number(number)
        if number == 1 and self._primera is not None:
            return self._get_page(self._primera, number, self)
        return super().page(number)


class PaginacionSinCount(PageNumberPagination):
    django_paginator_class = SinCountPaginator
