"""Backend de correo por HTTPS para despliegues donde SMTP está bloqueado.

Railway bloquea el SMTP saliente (25/465/587) en los planes Free/Trial/Hobby:
la conexión TCP simplemente expira, aunque el host sea correcto. Los
proveedores transaccionales (Resend, SendGrid, ...) ofrecen una API HTTPS en
el puerto 443, que sí está permitida. Este backend envía por esa API usando
únicamente la librería estándar de Python.
"""

import json
import urllib.error
import urllib.request

from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend


class ResendEmailBackend(BaseEmailBackend):
    """Envía `EmailMessage` a la API de Resend (POST /emails)."""

    def __init__(self, fail_silently=False, **kwargs):
        super().__init__(fail_silently=fail_silently)
        self.api_key = getattr(settings, 'RESEND_API_KEY', '') or ''
        self.api_url = getattr(
            settings, 'RESEND_API_URL', 'https://api.resend.com/emails'
        )
        self.timeout = getattr(settings, 'EMAIL_TIMEOUT', 10)

    def send_messages(self, email_messages):
        if not email_messages:
            return 0
        enviados = 0
        for message in email_messages:
            try:
                self._send_one(message)
                enviados += 1
            except Exception:
                if not self.fail_silently:
                    raise
        return enviados

    def _send_one(self, message):
        if not self.api_key:
            raise RuntimeError(
                'RESEND_API_KEY no configurada; no se puede enviar el correo.'
            )
        payload = {
            'from': message.from_email or settings.DEFAULT_FROM_EMAIL,
            'to': list(message.recipients()),
            'subject': message.subject,
            'text': message.body or '',
        }
        html = next(
            (
                content
                for content, mimetype in getattr(message, 'alternatives', [])
                if mimetype == 'text/html'
            ),
            None,
        )
        if html:
            payload['html'] = html

        request = urllib.request.Request(
            self.api_url,
            data=json.dumps(payload).encode('utf-8'),
            headers={
                'Authorization': f'Bearer {self.api_key}',
                'Content-Type': 'application/json',
                'User-Agent': 'focusia-django/1.0',
            },
            method='POST',
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                if not 200 <= response.status < 300:
                    raise RuntimeError(
                        'Resend respondió HTTP %s: %s'
                        % (response.status, response.read(200).decode('utf-8', 'replace'))
                    )
        except urllib.error.HTTPError as exc:
            # Nunca incluir la API key en el mensaje de error.
            detail = exc.read(300).decode('utf-8', 'replace')
            raise RuntimeError(
                'Resend respondió HTTP %s: %s' % (exc.code, detail)
            ) from None
