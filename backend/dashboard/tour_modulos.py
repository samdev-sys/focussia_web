"""Seguimiento de completitud de módulos tras la visita guiada (Doc §19).

Cada módulo de la app se registra por usuario:
- ``visitado``: marcado explícitamente cuando el usuario entra al módulo
  (desde el enlace de la visita guiada o al navegar a su pantalla).
- ``completado``: calculado con heurísticas sobre los datos reales del
  usuario (ej.: Metas Mensuales = existe un ObjetivoMensual). Si hay datos,
  el módulo cuenta como completo aunque no esté marcado como visitado.

Endpoints:
- GET  /api/tour-modulos/estado/  → estado por módulo + pendientes
- POST /api/tour-modulos/marcar/  {module} → marca visitado
"""
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import (
    AccionKanban,
    CoachingEntry,
    Cumpleanos,
    CuentaRegistro,
    Delegation,
    DiagnosticoRueda,
    EntradaGratitud,
    FocusSession,
    GranMetaAnual,
    KanbanTask,
    KeepNota,
    MisionHoy,
    ObjetivoMensual,
    ObjetivoSemana,
    Recordatorio,
    RegistroRueda,
    Suplemento,
    TimeBlock,
    TribuCompromiso,
    UserTrainingProgress,
    WeeklyPlan,
    TourModuleProgress,
)

# (slug, etiqueta para banner/voz)
MODULOS = [
    ('inicio', 'Inicio'),
    ('rueda', 'la Rueda de la Vida'),
    ('anual', 'la Meta Anual'),
    ('mensual', 'las Metas Mensuales'),
    ('semanal', 'la Planificación Semanal'),
    ('kanban_backlog', 'el Kanban Backlog'),
    ('mision_semanal', 'la Misión Semanal'),
    ('agenda_diaria', 'la Agenda Diaria'),
    ('time_blocking', 'el Time Blocking'),
    ('wip_status', 'Work in Progress / Status'),
    ('fechas_importantes', 'las Fechas Importantes'),
    ('acciones_delegar', 'las Acciones por Delegar'),
    ('gratitud', 'Gratitud'),
    ('coaching', 'Coaching'),
    ('tribu', 'Tribu'),
    ('cursos', 'Cursos'),
    ('rrss', 'Redes Sociales'),
    ('cuentas', 'Cuentas'),
    ('medicamentos', 'Suplementos y Medicamentos'),
    ('cumpleanos', 'Cumpleaños'),
    ('focus', 'Enfoque Pro'),
    ('clima_comuna', 'el Clima en mi Comuna'),
    ('notas', 'el Block de Notas'),
    ('bienestar_complementario', 'el Centro de Inspiración'),
]

MODULO_LABELS = dict(MODULOS)
MODULO_SLUGS = {m for m, _ in MODULOS}


def _safe(check):
    try:
        return bool(check())
    except Exception:
        return False


def modulo_completado_por_datos(user, module: str) -> bool:
    """Heurística por módulo: ¿el usuario ya tiene datos que lo completan?"""
    if module == 'inicio':
        return True
    if module == 'rueda':
        return _safe(lambda: RegistroRueda.objects.filter(user=user).exists()) or _safe(
            lambda: DiagnosticoRueda.objects.filter(user=user, status='completed').exists()
        )
    if module == 'anual':
        return _safe(lambda: GranMetaAnual.objects.filter(user=user).exclude(status='SUPERSEDIDA').exists())
    if module == 'mensual':
        return _safe(lambda: ObjetivoMensual.objects.filter(user=user).exists())
    if module == 'semanal':
        return _safe(lambda: WeeklyPlan.objects.filter(user=user).exists()) or _safe(
            lambda: ObjetivoSemana.objects.filter(user=user).exclude(texto1='').exists()
        )
    if module == 'kanban_backlog':
        return _safe(lambda: AccionKanban.objects.filter(user=user).exists()) or _safe(
            lambda: KanbanTask.objects.filter(user=user).exists()
        )
    if module == 'mision_semanal':
        return _safe(lambda: MisionHoy.objects.filter(user=user).exclude(texto='').exists()) or _safe(
            lambda: ObjetivoSemana.objects.filter(user=user).exclude(texto1='').exists()
        )
    if module == 'agenda_diaria':
        return _safe(lambda: Recordatorio.objects.filter(user=user).exists()) or _safe(
            lambda: AccionKanban.objects.filter(user=user, fecha_hora__isnull=False).exists()
        )
    if module == 'time_blocking':
        return _safe(lambda: TimeBlock.objects.filter(user=user).exclude(tarea='').exists())
    if module == 'fechas_importantes':
        return _safe(lambda: Recordatorio.objects.filter(user=user).exists()) or _safe(
            lambda: Cumpleanos.objects.filter(user=user).exists()
        )
    if module == 'acciones_delegar':
        return _safe(lambda: Delegation.objects.filter(task__user=user).exists())
    if module == 'gratitud':
        return _safe(lambda: EntradaGratitud.objects.filter(user=user).exists())
    if module == 'coaching':
        return _safe(lambda: CoachingEntry.objects.filter(user=user).exists())
    if module == 'tribu':
        return _safe(lambda: TribuCompromiso.objects.filter(user=user).exists())
    if module == 'cursos':
        return _safe(lambda: UserTrainingProgress.objects.filter(user=user).exists())
    if module == 'cuentas':
        return _safe(lambda: CuentaRegistro.objects.filter(user=user).exists())
    if module == 'medicamentos':
        return _safe(lambda: Suplemento.objects.filter(user=user).exists())
    if module == 'cumpleanos':
        return _safe(lambda: Cumpleanos.objects.filter(user=user).exists())
    if module == 'focus':
        return _safe(lambda: FocusSession.objects.filter(user=user).exists())
    if module == 'notas':
        return _safe(lambda: KeepNota.objects.filter(user=user).exclude(contenido='').exists())
    # rrss, clima_comuna, wip_status, bienestar_complementario: solo por visita
    return False


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def tour_modulos_estado(request):
    """Estado de completitud de los módulos para el usuario autenticado."""
    user = request.user
    registros = {
        r.module: r
        for r in TourModuleProgress.objects.filter(user=user)
    }
    modulos = []
    pendientes = []
    completados = 0
    for slug, label in MODULOS:
        por_datos = modulo_completado_por_datos(user, slug)
        reg = registros.get(slug)
        visitado = bool(reg and reg.visitado)
        completado = por_datos or visitado
        fuente = 'datos' if por_datos else ('visita' if visitado else None)
        if completado:
            completados += 1
        else:
            pendientes.append(slug)
        modulos.append({
            'module': slug,
            'label': label,
            'completado': completado,
            'fuente': fuente,
            'visitado': visitado,
        })
    return Response({
        'modulos': modulos,
        'pendientes': pendientes,
        'pendientes_labels': [MODULO_LABELS[p] for p in pendientes],
        'completados': completados,
        'total': len(MODULOS),
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def tour_modulos_marcar(request):
    """Marca un módulo como visitado (user, module)."""
    module = (request.data or {}).get('module', '')
    if module not in MODULO_SLUGS:
        return Response({'error': 'Módulo no válido'}, status=status.HTTP_400_BAD_REQUEST)
    reg, _created = TourModuleProgress.objects.get_or_create(user=request.user, module=module)
    if not reg.visitado:
        reg.visitado = True
        reg.visitado_at = timezone.now()
        reg.save(update_fields=['visitado', 'visitado_at', 'updated_at'])
    return Response({'status': 'ok', 'module': module, 'visitado': True})
