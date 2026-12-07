import i18n from '../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import { driver, type Driver } from 'driver.js';
import 'driver.js/dist/driver.css';
import '../tour/focusia-tour.css';
import { FOCUSIA_TOUR_STEPS, TOUR_AVATAR, TOUR_MODULE_LINKS, type FocusiaTourStep } from '../tour/focusiaTourSteps';
import { inicioService, tourModulosService } from '../services/api';

const STORAGE_KEY = 'focusia_tour_seen_v1';
// Flag que deja el hub ("Iniciar visita guiada") para auto-arrancar el tour
// sobre el dashboard real al navegar hacia él.
export const TOUR_AUTOSTART_KEY = 'focusia_autostart_tour';

export function requestTourAutostart() {
  try {
    sessionStorage.setItem(TOUR_AUTOSTART_KEY, '1');
  } catch {
    /* noop */
  }
}

// Mira sin consumir: en dev con StrictMode los efectos se montan dos veces y
// consumir aquí haría que el segundo montaje pierde el arranque.
function peekTourAutostart(): boolean {
  try {
    return sessionStorage.getItem(TOUR_AUTOSTART_KEY) === '1';
  } catch {
    return false;
  }
}

function consumeTourAutostart(): void {
  try {
    sessionStorage.removeItem(TOUR_AUTOSTART_KEY);
  } catch {
    /* noop */
  }
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function elementExists(selector: string): boolean {
  try {
    return !!document.querySelector(selector);
  } catch {
    return false;
  }
}

export function FocusiaTourLauncher({ autoStart = false }: { autoStart?: boolean }) {
  const driverRef = useRef<Driver | null>(null);
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const loggedRef = useRef(false);
  const stepsRef = useRef<FocusiaTourStep[]>(FOCUSIA_TOUR_STEPS);

  const logTourEnd = useCallback((completed: boolean, paso: number) => {
    if (loggedRef.current) return;
    loggedRef.current = true;
    if (completed) {
      inicioService.guidedTourComplete().catch(() => {});
    } else {
      inicioService.guidedTourAbandon({ paso_actual: paso, total_pasos: stepsRef.current.length }).catch(() => {});
    }
  }, []);

  const destroy = useCallback(() => {
    driverRef.current?.destroy();
    driverRef.current = null;
    setActive(false);
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      /* noop */
    }
  }, []);

  const start = useCallback(() => {
    driverRef.current?.destroy();
    loggedRef.current = false;
    // Solo pasos cuyo elemento existe: un ancla ausente no debe tumbar el tour.
    const steps = FOCUSIA_TOUR_STEPS.filter((s) => elementExists(s.element));
    if (steps.length === 0) return;
    stepsRef.current = steps;

    const d = driver({
      showProgress: false,
      showButtons: ['previous', 'next', 'close'],
      // Overlay semitransparente oscuro que oscurece todo excepto el highlight
      overlayColor: 'rgba(18, 24, 52, 0.62)',
      stagePadding: 6,
      stageRadius: 14,
      animate: true,
      smoothScroll: true,
      allowClose: true,
      // Controles < > / Finalizar
      prevBtnText: '‹',
      nextBtnText: '›',
      doneBtnText: 'Finalizar',
      onPrevClick: () => {
        d.movePrevious();
      },
      onNextClick: () => {
        d.moveNext();
      },
      onCloseClick: () => {
        const i = d.getActiveIndex() ?? 0;
        logTourEnd(i >= steps.length - 1, i);
        destroy();
      },
      onDestroyStarted: () => {
        destroy();
      },
      onHighlighted: () => {
        setStepIndex(d.getActiveIndex() ?? 0);
      },
      steps: steps.map((s) => {
        const link = TOUR_MODULE_LINKS[s.id];
        const ctaHtml = link
          ? '<div class="focusia-tour-cta-wrap"><button type="button" class="focusia-tour-cta" data-module="' + escapeHtml(link.module) + '" data-route="' + escapeHtml(link.to || '') + '">' + escapeHtml(link.label) + ' <span class="focusia-tour-cta-arrow">→</span></button></div>'
          : '';
        return {
          element: s.element,
          popover: {
            // Tarjeta blanca con avatar + título + texto (réplica fotos) + CTA al módulo.
            // El CSS (.focusia-tour-popover) la centra arriba como en las fotos.
            title: `<div class="focusia-tour-card"><img src="${TOUR_AVATAR}" alt={i18n.t('guia_focusia')} /><div><h3>${escapeHtml(s.title)}</h3><p>${escapeHtml(s.description)}</p></div></div>${ctaHtml}`,
            description: '',
            popoverClass: 'focusia-tour-popover',
          },
        };
      }),
    });

    driverRef.current = d;
    setActive(true);
    setStepIndex(0);
    d.drive();
  }, [destroy, logTourEnd]);

  useEffect(() => {
    if (!autoStart) return;
    // Si el usuario viene del hub ("Iniciar visita guiada"), arrancar siempre.
    const forced = peekTourAutostart();
    if (!forced) {
      try {
        if (localStorage.getItem(STORAGE_KEY)) return;
      } catch {
        /* noop */
      }
    }
    const t = setTimeout(() => {
      consumeTourAutostart();
      start();
    }, 900);
    return () => clearTimeout(t);
  }, [autoStart, start]);

  useEffect(() => () => driverRef.current?.destroy(), []);

  // Avance automático zona por zona (§19.2/§19.4). Cualquier navegación
  // manual reinicia el temporizador al cambiar stepIndex.
  useEffect(() => {
    if (!active || !driverRef.current) return;
    const t = setTimeout(() => {
      const d = driverRef.current;
      if (!d) return;
      const i = d.getActiveIndex() ?? 0;
      if (i >= stepsRef.current.length - 1) {
        logTourEnd(true, i);
        destroy();
      } else {
        d.moveNext();
      }
    }, 9000);
    return () => clearTimeout(t);
  }, [active, stepIndex, destroy, logTourEnd]);

  // CTA del popover: registra el módulo como visitado, cierra el tour y
  // navega a la ruta del módulo (si tiene).
  useEffect(() => {
    if (!active) return;
    const handler = (e: MouseEvent) => {
      const el = (e.target as HTMLElement)?.closest?.('.focusia-tour-cta') as HTMLElement | null;
      if (!el) return;
      e.preventDefault();
      const modulo = el.getAttribute('data-module') || '';
      const route = el.getAttribute('data-route') || '';
      if (modulo) tourModulosService.marcar(modulo).catch(() => {});
      destroy();
      if (route) navigateRef.current(route);
    };
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [active, destroy]);

  const goPrev = useCallback(() => {
    if (!driverRef.current) return;
    if (stepIndex <= 0) return;
    driverRef.current.movePrevious();
  }, [stepIndex]);

  const goNext = useCallback(() => {
    if (!driverRef.current) return;
    if (stepIndex >= stepsRef.current.length - 1) {
      logTourEnd(true, stepIndex);
      destroy();
      return;
    }
    driverRef.current.moveNext();
  }, [stepIndex, destroy, logTourEnd]);

  const navigate = useNavigate();
  // El handler del CTA vive en un efecto que no depende de navigate; usar un
  // ref evita re-registrar el listener en cada cambio de ruta.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  return (
    <>
      <button
        type="button"
        className="focusia-tour-launch mt-25 -ml-35 w-40 h-6 rounded-md"
        onClick={() => navigate('/app/reportes')}
        title="Ver reportes"
      >
        <BarChart3 className="w-4 h-4 shrink-0" />
        <span>Reportes</span>
      </button>
      {active && (
        <>
          <button type="button" aria-label={i18n.t('anterior')} className="focusia-tour-edge left" onClick={goPrev} disabled={stepIndex <= 0}>
            ‹
          </button>
          <button type="button" aria-label={i18n.t('siguiente')} className="focusia-tour-edge right" onClick={goNext}>
            ›
          </button>
        </>
      )}
    </>
  );
}

export default FocusiaTourLauncher;
