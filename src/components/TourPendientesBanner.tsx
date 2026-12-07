import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { tourModulosService, ttsService } from '../services/api';
import type { TourModulosEstadoData } from '../services/api';

/** Ruta interna por módulo (los que viven en su propia pantalla). */
const ROUTE_BY_MODULE: Record<string, string> = {
  rueda: '/app/rueda',
  anual: '/app/anual',
  mensual: '/app/mensual',
  acciones_delegar: '/app/delegar',
  coaching: '/app/coaching',
  tribu: '/app/tribu',
  cursos: '/app/cursos',
  rrss: '/app/redes',
  cuentas: '/app/cuentas',
  medicamentos: '/app/suplementos',
  focus: '/app/focus',
  bienestar_complementario: '/app/inspiracion',
};

/** Ruta → módulo, para marcar `visitado` al entrar a la pantalla del módulo. */
const MODULE_BY_PATH: Array<[string, string]> = [
  ['/app/rueda', 'rueda'],
  ['/app/anual', 'anual'],
  ['/app/mensual', 'mensual'],
  ['/app/calendario-mensual', 'mensual'],
  ['/app/kanban', 'kanban_backlog'],
  ['/app/redes', 'rrss'],
  ['/app/cuentas', 'cuentas'],
  ['/app/suplementos', 'medicamentos'],
  ['/app/coaching', 'coaching'],
  ['/app/tribu', 'tribu'],
  ['/app/cursos', 'cursos'],
  ['/app/inspiracion', 'bienestar_complementario'],
  ['/app/focus', 'focus'],
  ['/app/delegar', 'acciones_delegar'],
];

const VOZ_FLAG_KEY = 'focusia_tour_pend_voz_v1';

/** Marca el módulo de la pantalla actual como visitado (una vez por ruta/sesión). */
export function useTourModuleTracker() {
  const location = useLocation();
  const marcadosRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const match = MODULE_BY_PATH.find(([path]) => location.pathname.startsWith(path));
    if (!match) return;
    const [, modulo] = match;
    if (marcadosRef.current.has(modulo)) return;
    marcadosRef.current.add(modulo);
    tourModulosService.marcar(modulo).catch(() => {});
  }, [location.pathname]);
}

interface Props {
  avatarIndex: number;
  userName: string;
}

/**
 * Banner + voz que notifica los módulos pendientes de la visita guiada y
 * enlaza a cada uno para completarlo. Aparece cuando el tour ya corrió al
 * menos una vez y quedan módulos sin completar.
 */
export default function TourPendientesBanner({ avatarIndex, userName }: Props) {
  useTourModuleTracker();
  const navigate = useNavigate();
  const [estado, setEstado] = useState<TourModulosEstadoData | null>(null);
  const [visible, setVisible] = useState(false);
  const [expandido, setExpandido] = useState(true);
  const vozDichaRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    // Mostrar solo cuando la visita guiada ya se vio una vez (flag que deja
    // FocusiaTour al cerrar). El estado vive en backend, así que el recordatorio
    // reaparece en cada ingreso mientras queden pendientes.
    let tourVisto = false;
    try { tourVisto = localStorage.getItem('focusia_tour_seen_v1') === '1'; } catch { /* noop */ }
    if (!tourVisto) return;
    tourModulosService.estado()
      .then((data) => {
        if (cancelled) return;
        setEstado(data);
        if (data.pendientes.length > 0) {
          let vozYaDicha = false;
          try { vozYaDicha = sessionStorage.getItem(VOZ_FLAG_KEY) === '1'; } catch { /* noop */ }
          if (!vozYaDicha) {
            try { sessionStorage.setItem(VOZ_FLAG_KEY, '1'); } catch { /* noop */ }
          }
          setVisible(true);
          // Invitación por asistente de voz: una vez por sesión.
          if (!vozYaDicha) {
            const nombres = data.pendientes_labels.join(', ');
            const saludo = userName ? `Hola ${userName}.` : 'Hola.';
            const texto = `${saludo} Aún no completas ${data.pendientes.length} módulos de tu visita guiada: ${nombres}. Te los dejo señalados para que los completes.`;
            if (avatarIndex && avatarIndex > 0) {
              ttsService.speakAvatar(avatarIndex, texto).then((url) => {
                const audio = new Audio(url);
                audio.onended = () => URL.revokeObjectURL(url);
                audio.play().catch(() => {});
              }).catch(() => {
                try {
                  const u = new SpeechSynthesisUtterance(texto);
                  u.lang = 'es-ES';
                  speechSynthesis.speak(u);
                } catch { /* noop */ }
              });
            } else {
              try {
                const u = new SpeechSynthesisUtterance(texto);
                u.lang = 'es-ES';
                speechSynthesis.speak(u);
              } catch { /* noop */ }
            }
          }
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [avatarIndex, userName]);

  const irA = useCallback((modulo: string) => {
    const route = ROUTE_BY_MODULE[modulo];
    if (route) {
      tourModulosService.marcar(modulo).catch(() => {});
      setVisible(false);
      navigate(route);
    } else {
      // Módulo embebido en el dashboard: cerrar banner para dejarlo actuar.
      setVisible(false);
    }
  }, [navigate]);

  if (!visible || !estado || estado.pendientes.length === 0) return null;
  const pendientes = estado.modulos.filter((m) => !m.completado);

  return (
    <div className="fixed bottom-20 left-4 z-40 w-[calc(100vw-2rem)] max-w-[340px] bg-white dark:bg-[#101426] rounded-2xl border border-slate-200 dark:border-blue-500/30 shadow-[0_12px_40px_rgba(15,23,42,0.25)] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpandido((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-4 py-3 bg-gradient-to-r from-[#1d2fdc] to-[#7c3aed] text-white"
      >
        <span className="text-[13px] font-bold text-left leading-tight">
          Te faltan {estado.pendientes.length} módulos por completar
        </span>
        <span className="text-white/80 text-lg leading-none shrink-0">{expandido ? '▾' : '▸'}</span>
      </button>
      {expandido && (
        <div className="px-3 py-3">
          <p className="text-[11px] text-slate-500 dark:text-[#f9a8d4]/70 px-1 mb-2">
            Tu asistente de voz te los acaba de mencionar. Completa los que quieras ahora:
          </p>
          <div className="space-y-1.5 max-h-[220px] overflow-y-auto">
            {pendientes.map((m) => (
              <button
                key={m.module}
                type="button"
                onClick={() => irA(m.module)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-100 dark:border-blue-500/20 bg-slate-50 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-left transition-colors"
              >
                <span className="text-[12px] font-medium text-slate-700 dark:text-white/85 truncate">{m.label}</span>
                <span className="text-[11px] font-bold text-[#7c3aed] dark:text-[#a78bfa] shrink-0">Completar →</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setVisible(false)}
            className="mt-2 w-full py-2 rounded-lg text-[11.5px] font-semibold text-slate-500 dark:text-white/60 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
          >
            Ahora no, lo haré después
          </button>
        </div>
      )}
    </div>
  );
}
