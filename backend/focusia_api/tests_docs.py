from django.test import SimpleTestCase, override_settings


class DocsApiTests(SimpleTestCase):
    def test_docs_y_schema_cerrados_con_debug_false(self):
        # En el entorno de tests DEBUG es False y API_DOCS_PUBLICO no está definida.
        for ruta in ('/api/docs/', '/api/schema/', '/api/v1/docs/', '/api/v1/schema/'):
            self.assertEqual(self.client.get(ruta).status_code, 404, ruta)
