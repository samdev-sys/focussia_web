import i18n from '../i18n';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, SkipForward, Check, ArrowRight, RotateCcw, Smartphone, Monitor, ShieldCheck } from 'lucide-react';
import { onboardingV2Service, configService, authService } from '../services/api';
import type { AvatarDataV2, OnboardingProfileData } from '../services/api';
import { useDeviceType } from '../hooks/useDeviceType';
import { AVATARS } from '../constants/avatars';
import HelpChat from './HelpChat';
import AuthPanel, { RegistroCuenta } from '../Auth';
import { requestTourAutostart } from './FocusiaTour';

interface Props {
  onComplete: () => void;
  isAuthenticated: boolean;
  userName?: string;
  onLogin: () => void;
  onRegister: () => void;
}

const STATUS_TO_SCREEN: Record<string, number> = {
  cuenta_creada: 1,
  avatar_seleccionado: 3,
  configuracion_recomendada_aceptada: 9,
  personalizacion_iniciada: 5,
  personalizacion_completada: 9,
  configuracion_confirmada: 10,
  onboarding_finalizado: 11,
  visita_guiada_pendiente: 11,
  visita_guiada_iniciada: 11,
};

// Contenido del chat de ayuda con IA (Groq) por pantalla del onboarding
interface HelpContent {
  paso: string;
  titulo: string;
  bienvenida: string;
  contexto: string;
}

const HELP_CONTENT: Record<string, HelpContent> = {
  personalizacion: {
    paso: 'Paso 6 de 11',
    titulo: 'Personalización del acompañamiento',
    bienvenida: 'Estás configurando cómo te acompañará Focusia. Tienes 4 bloques: 1) Intensidad del acompañamiento, 2) Tipo de activaciones, 3) Horarios permitidos y 4) Tono del avatar. Pregúntame qué significa cada opción y te la explico.',
    contexto: "Pantalla 'Personalización del acompañamiento' (Paso 6 de 11) del onboarding de Focusia. Bloques: 1) Intensidad del acompañamiento: Suave (interviene solo en momentos importantes o desviaciones significativas, baja frecuencia), Equilibrada recomendada (recordatorios estratégicos sin saturar, frecuencia media), Exigente (alta frecuencia y mensajes directos). 2) Tipo de activaciones: Notificaciones en la app, Push, WhatsApp y Llamadas; cada canal se puede activar o desactivar. 3) Horarios permitidos: Todo el día, Solo horario laboral, Mañana y tarde (recomendado), Personalizado con hora de inicio y fin. 4) Tono del avatar: Cercano y motivador, Claro y estratégico, Firme y exigente, Adaptativo (recomendado, se ajusta solo).",
  },
  activaciones: {
    paso: 'Paso 7 de 11',
    titulo: 'Tipo de activaciones',
    bienvenida: 'Aquí eliges los canales por los que Focusia puede contactarte: notificaciones en la app, push, WhatsApp o llamadas. Pregúntame por cada canal y te explico cómo funciona.',
    contexto: "Pantalla 'Tipo de activaciones' (Paso 7 de 11) del onboarding de Focusia. Canales disponibles: Notificaciones en la app (avisos dentro de Focusia), Push (notificaciones del sistema en el dispositivo), WhatsApp (mensajes en momentos clave) y Llamadas (activaciones por voz). Cada canal tiene un interruptor para activarlo o desactivarlo. Los canales elegidos determinan cómo y cuándo Focusia ayuda a mantener el enfoque.",
  },
  horarios: {
    paso: 'Paso 8 de 11',
    titulo: 'Horarios permitidos',
    bienvenida: 'Define cuándo puede interrumpirte Focusia: todo el día, solo horario laboral, mañana y tarde (recomendado) o un horario personalizado. Pregúntame y te ayudo a elegir.',
    contexto: "Pantalla 'Horarios permitidos' (Paso 8 de 11) del onboarding de Focusia. Opciones: Todo el día (Focusia puede intervenir durante toda la jornada activa); Solo horario laboral (únicamente dentro del horario de trabajo); Mañana y tarde, recomendado (bloques principales del día, evita noche, descanso y madrugada); Personalizado (el usuario define manualmente la hora de inicio y fin). Fuera de los horarios permitidos Focusia no interrumpirá.",
  },
  tono: {
    paso: 'Paso 9 de 11',
    titulo: 'Tono del avatar',
    bienvenida: 'Elige cómo te hablará tu avatar: cercano y motivador, claro y estratégico, firme y exigente, o adaptativo (recomendado). Pregúntame las diferencias y te las explico.',
    contexto: "Pantalla 'Tono del avatar' (Paso 9 de 11) del onboarding de Focusia. Tonos: Cercano y motivador (mensajes positivos y alentadores que impulsan con energía); Claro y estratégico (mensajes directos, organizados y orientados a decisiones); Firme y exigente (mayor compromiso y presión estratégica para mantener el foco); Adaptativo, recomendado (el sistema ajusta automáticamente el tono según el comportamiento). El tono influye en mensajes, sugerencias y recordatorios, y se puede cambiar más adelante.",
  },
};

export default function OnboardingWizardV2({ onComplete, isAuthenticated, userName: propUserName, onLogin, onRegister }: Props) {
  const [screen, setScreen] = useState(0);
  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState(propUserName || '');
  // El wizard puede montarse antes de que App resuelva el usuario actual.
  // Sincroniza el nombre cuando la prop llega o cambia, sin pisar un nombre
  // más específico ya establecido desde el perfil de onboarding.
  useEffect(() => {
    const incoming = (propUserName || '').trim();
    if (incoming) setUserName(prev => prev === incoming ? prev : incoming);
  }, [propUserName]);
  const [avatar, setAvatar] = useState<AvatarDataV2 | null>(null);
  const [avatars, setAvatars] = useState<AvatarDataV2[]>([]);
  const [profile, setProfile] = useState<OnboardingProfileData | null>(null);
  const [configIntensity, setConfigIntensity] = useState('equilibrada');
  const [configApp, setConfigApp] = useState(true);
  const [configPush, setConfigPush] = useState(true);
  const [configWhatsapp, setConfigWhatsapp] = useState(true);
  const [configCalls, setConfigCalls] = useState(false);
  const [configSchedule, setConfigSchedule] = useState('manana_tarde');
  const [configScheduleStart, setConfigScheduleStart] = useState('07:00');
  const [configScheduleEnd, setConfigScheduleEnd] = useState('15:00');
  const [configTone, setConfigTone] = useState('adaptativo');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [editingConfig, setEditingConfig] = useState(false);
  const [personalizationIntro, setPersonalizationIntro] = useState(false);
  const { deviceType, isPortrait } = useDeviceType();
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingAvatarId, setPlayingAvatarId] = useState<number | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [helpChatKey, setHelpChatKey] = useState<string | null>(null);
  const [showLoginInOnboarding, setShowLoginInOnboarding] = useState(false);
  useEffect(() => { screenRef.current = screen; }, [screen]);
  // Salida del wizard: sin navigate (estado + URL juntos), tras completar el
  // onboarding la pantalla 11 se quedaba pegada (el <Navigate> vive en "/").
  const navigate = useNavigate();
  const prevAuthRef = useRef(isAuthenticated);
  const screenRef = useRef(screen);

  useEffect(() => {
    const wasAuth = prevAuthRef.current;
    prevAuthRef.current = isAuthenticated;
    if (!isAuthenticated) {
      setScreen(1);
      setLoading(false);
      return;
    }
    let mounted = true;
    const timeout = setTimeout(() => {
      if (mounted) {
        setLoading(false);
        setScreen(1);
      }
    }, 8000);
    onboardingV2Service.getStatus()
      .then(statusData => {
        if (!mounted) return;
        const target = STATUS_TO_SCREEN[statusData.status] || 1;
        // Si el usuario acaba de registrarse dentro del wizard invitado,
        // conservar el avance y pasar a selección de avatar.
        if (!wasAuth && screenRef.current >= 1 && target <= 1) {
          setScreen(Math.max(screenRef.current, 3));
        } else {
          setScreen(target);
        }
      })
      .catch(() => {
        if (!mounted) return;
        if (!wasAuth && screenRef.current >= 1) setScreen(Math.max(screenRef.current, 3));
        else setScreen(1);
      })
      .finally(() => {
        clearTimeout(timeout);
        if (mounted) setLoading(false);
      });
    return () => { mounted = false; clearTimeout(timeout); };
  }, [isAuthenticated]);

const AVATAR_SCREENS = [3, 4, 5, 6, 7, 8, 9, 10];

  useEffect(() => {
    if (!isAuthenticated) return;
    onboardingV2Service.getSummary()
      .then(p => {
        setProfile(p);
        setUserName(p.user_first_name || p.user_full_name || propUserName || '');
        setConfigIntensity(p.intensity || 'equilibrada');
        setConfigApp(p.activations_app ?? true);
        setConfigPush(p.activations_push ?? true);
        setConfigWhatsapp(p.activations_whatsapp ?? true);
        setConfigCalls(p.activations_calls ?? false);
        setConfigSchedule(p.schedule_type || 'manana_tarde');
        setConfigScheduleStart(p.custom_schedule_start || '07:00');
        setConfigScheduleEnd(p.custom_schedule_end || '15:00');
        setConfigTone(p.tone || 'adaptativo');
      })
      .catch(() => {});
  }, [isAuthenticated, propUserName]);

  useEffect(() => {
    if (!AVATAR_SCREENS.includes(screen)) return;
    if (avatars.length > 0) return;
    let cancelled = false;
    onboardingV2Service.getAvatars()
      .then(data => {
        if (cancelled) return;
        let list = Array.isArray(data) ? data : [];
        if (list.length === 0) {
          // Fallback to local avatars for consistency
          list = [
            { id: 1, name: 'John', gender: 'male', image: '/avartars/John.jpeg', voice_id: 'troy' },
            { id: 2, name: 'Conrad', gender: 'male', image: '/avartars/conrad.jpeg', voice_id: 'troy' },
            { id: 3, name: 'Ashley', gender: 'female', image: '/avartars/Ashley.jpeg', voice_id: 'hannah' },
            { id: 4, name: 'Lia', gender: 'female', image: '/avartars/Lia.jpeg', voice_id: 'hannah' },
            { id: 5, name: 'Monroe', gender: 'female', image: '/avartars/Monroe.jpeg', voice_id: 'troy' },
            { id: 6, name: 'Sophya', gender: 'female', image: '/avartars/Sophya.jpeg', voice_id: 'hannah' },
          ] as any;
        }
        setAvatars(list);
      })
      .catch(() => { 
        if (!cancelled) {
          const fallback = [
            { id: 1, name: 'John', gender: 'male', image: '/avartars/John.jpeg', voice_id: 'troy' },
            { id: 2, name: 'Conrad', gender: 'male', image: '/avartars/conrad.jpeg', voice_id: 'troy' },
            { id: 3, name: 'Ashley', gender: 'female', image: '/avartars/Ashley.jpeg', voice_id: 'hannah' },
            { id: 4, name: 'Lia', gender: 'female', image: '/avartars/Lia.jpeg', voice_id: 'hannah' },
            { id: 5, name: 'Monroe', gender: 'female', image: '/avartars/Monroe.jpeg', voice_id: 'troy' },
            { id: 6, name: 'Sophya', gender: 'female', image: '/avartars/Sophya.jpeg', voice_id: 'hannah' },
          ] as any;
          setAvatars(fallback);
        }
      });
    return () => { cancelled = true; };
  }, [screen, avatars.length]);

  // Respect the avatar chosen by the user (configuration takes precedence,
  // as it reflects the most recent choice in settings; fall back to onboarding profile)
  useEffect(() => {
    if (!AVATAR_SCREENS.includes(screen) || avatars.length === 0) return;
    let cancelled = false;
    (async () => {
      let p = profile;
      if (!p) {
        p = await onboardingV2Service.getSummary().catch(() => null);
        if (cancelled) return;
        if (p) setProfile(p);
      }
      const c = await configService.getAvatar().catch(() => null);
      if (cancelled) return;

      let savedId: number | null = null;
      if (c && (c.current_avatar_id != null || c.avatar != null)) {
        savedId = c.current_avatar_id ?? (c.avatar as any)?.id ?? (c.avatar as any)?.avatar_id ?? null;
      }
      if (savedId == null && p && p.avatar != null) {
        savedId = typeof p.avatar === 'number' ? p.avatar : (p.avatar as any)?.id ?? (p.avatar as any)?.avatar_id ?? null;
      }

      const saved = savedId != null ? avatars.find(a => a.id === savedId) : undefined;
      if (saved) {
        if (!avatar || avatar.id !== saved.id) {
          setAvatar(saved);
        }
        return;
      }
      if (!avatar && avatars.length > 0) {
        setAvatar(avatars[0]);
      }
    })();
    return () => { cancelled = true; };
  }, [screen, avatars, profile]);

  useEffect(() => {
    return () => {
      // Guarded cleanup: ensure deferred DOM node exists before operating
      try {
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.onended = null;
          audioRef.current.onloadedmetadata = null;
          audioRef.current.ontimeupdate = null;
          audioRef.current = null;
        }
        if (videoRef.current) {
          videoRef.current.pause();
        }
      } catch {}
      setAudioCurrentTime(0);
      setAudioDuration(0);
    };
  }, []);

  const goTo = useCallback((s: number) => setScreen(s), []);

  // If no avatars loaded yet, show avatar selection loading
  useEffect(() => {
    if (screen === 3 && avatars.length === 0) {
      const t = setTimeout(() => {
        goTo(4);
      }, 3000);
      return () => clearTimeout(t);
    }
  }, [screen, avatars.length, goTo]);

  // Navegación por step points (Pasos 1-11) — usada por todos los steppers
  useEffect(() => {
    if (screen === 2 && isAuthenticated) {
      goTo(3);
    }
  }, [screen, goTo, isAuthenticated]);

  const goToPaso = useCallback((p: number) => {
    setError(null);
    if (p === 2) { if (isAuthenticated) { goTo(3); } else { goTo(2); } return; }
    if (p <= 4) { goTo(p); return; }
    if (p === 5) { setPersonalizationIntro(true); goTo(5); return; }
    if (p === 6) { setPersonalizationIntro(false); goTo(5); return; }
    if (p === 7) { goTo(6); return; }
    if (p === 8) { goTo(7); return; }
    if (p === 9) { goTo(8); return; }
    if (p === 10) { goTo(10); return; }
    if (p === 11) { goTo(11); return; }
  }, [goTo, isAuthenticated]);

  const playAvatarVoice = useCallback((avatarId: number, avatarName: string) => {
    try {
      if (audioRef.current) {
        try { audioRef.current.pause(); } catch {}
        audioRef.current = null;
        if (playingAvatarId === avatarId) {
          setPlayingAvatarId(null);
          setIsPlaying(false);
          setAudioCurrentTime(0);
          return;
        }
      }
      const avatarConst = AVATARS.find(a => a.name.toLowerCase() === avatarName.toLowerCase());
      if (!avatarConst?.voz) return;
      // Guarded DOM node creation
      if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
      const audio = new Audio(avatarConst.voz);
      if (!audio) return;
      audioRef.current = audio;
      audio.volume = 0.85;
      setAudioCurrentTime(0);
      setAudioDuration(0);
      setPlayingAvatarId(avatarId);
      setIsPlaying(true);
      audio.onloadedmetadata = () => {
        if (audioRef.current) setAudioDuration(audio.duration || 0);
      };
      audio.ontimeupdate = () => {
        if (audioRef.current) setAudioCurrentTime(audio.currentTime || 0);
      };
      audio.play().catch(() => {
        setPlayingAvatarId(null);
        setIsPlaying(false);
      });
      audio.onended = () => {
        setPlayingAvatarId(null);
        setIsPlaying(false);
        setAudioCurrentTime(0);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setPlayingAvatarId(null);
        setIsPlaying(false);
      };
    } catch {}
  }, [playingAvatarId]);

  const saveGuestDraft = useCallback(() => {
    try {
      localStorage.setItem('focusia_onboarding_draft', JSON.stringify({
        avatar_id: avatar?.id ?? null,
        intensity: configIntensity,
        activations_app: configApp,
        activations_push: configPush,
        activations_whatsapp: configWhatsapp,
        activations_calls: configCalls,
        schedule_type: configSchedule,
        custom_schedule_start: configScheduleStart || null,
        custom_schedule_end: configScheduleEnd || null,
        tone: configTone,
        saved_at: new Date().toISOString(),
      }));
    } catch { /* ignore */ }
  }, [avatar, configIntensity, configApp, configPush, configWhatsapp, configCalls, configSchedule, configScheduleStart, configScheduleEnd, configTone]);

  const getProfile = useCallback(async () => {
    if (!isAuthenticated) return null;
    try {
      const p = await onboardingV2Service.getSummary();
      setProfile(p);
      setUserName(p.user_first_name || p.user_full_name || propUserName || '');
      setConfigIntensity(p.intensity);
      setConfigApp(p.activations_app);
      setConfigPush(p.activations_push);
      setConfigWhatsapp(p.activations_whatsapp);
      setConfigCalls(p.activations_calls);
      setConfigSchedule(p.schedule_type);
      setConfigTone(p.tone);
      return p;
    } catch { return null; }
  }, [isAuthenticated, propUserName]);

  const handleSelectAvatar = useCallback(async (a: AvatarDataV2) => {
    setSaving(true);
    try {
      if (isAuthenticated) {
        const p = await onboardingV2Service.selectAvatar(a.id);
        setProfile(p);
        setUserName(p.user_first_name || p.user_full_name || propUserName || '');
      }
      setAvatar(a);
      goTo(4);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Error al seleccionar avatar');
    } finally { setSaving(false); }
  }, [isAuthenticated, goTo, propUserName]);

  const handleAcceptRecommended = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) {
        const p = await onboardingV2Service.acceptRecommended();
        setProfile(p);
        setConfigIntensity(p.intensity);
        setConfigApp(p.activations_app);
        setConfigPush(p.activations_push);
        setConfigWhatsapp(p.activations_whatsapp);
        setConfigCalls(p.activations_calls);
        setConfigSchedule(p.schedule_type);
        setConfigTone(p.tone);
      } else {
        setConfigIntensity('equilibrada');
        setConfigApp(true);
        setConfigPush(true);
        setConfigWhatsapp(true);
        setConfigCalls(false);
        setConfigSchedule('manana_tarde');
        setConfigTone('adaptativo');
      }
      goTo(9);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Error al aplicar configuración');
    } finally { setSaving(false); }
  }, [isAuthenticated, goTo]);

  const handleCustomizeNow = useCallback(() => {
    setEditingConfig(false);
    setPersonalizationIntro(true);
    goTo(5);
  }, [goTo]);

  const handleSaveIntensity = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) await onboardingV2Service.customizeIntensity(configIntensity);
      goTo(6);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Error al guardar');
    } finally { setSaving(false); }
  }, [isAuthenticated, configIntensity, goTo]);

  const handleSaveActivations = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) {
        await onboardingV2Service.customizeActivations({
          activations_app: configApp,
          activations_push: configPush,
          activations_whatsapp: configWhatsapp,
          activations_calls: configCalls,
        });
      }
      goTo(7);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Error al guardar');
    } finally { setSaving(false); }
  }, [isAuthenticated, configApp, configPush, configWhatsapp, configCalls, goTo]);

  const handleSaveSchedule = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) {
        const data: any = { schedule_type: configSchedule };
        if (configSchedule === 'personalizado') {
          data.custom_schedule_start = configScheduleStart || null;
          data.custom_schedule_end = configScheduleEnd || null;
        }
        await onboardingV2Service.customizeSchedule(data);
      }
      goTo(8);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Error al guardar');
    } finally { setSaving(false); }
  }, [isAuthenticated, configSchedule, configScheduleStart, configScheduleEnd, goTo]);

  const handleSaveTone = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) {
        await onboardingV2Service.customizeTone(configTone);
        await getProfile();
      }
      goTo(9);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Error al guardar');
    } finally { setSaving(false); }
  }, [isAuthenticated, configTone, getProfile, goTo]);

  const handleConfirm = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) await onboardingV2Service.confirm();
      goTo(10);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Error al confirmar');
    } finally { setSaving(false); }
  }, [isAuthenticated, goTo]);

  const handleEditConfig = useCallback(() => {
    setEditingConfig(true);
    goTo(5);
  }, [goTo]);

  const handleComplete = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) {
        await onboardingV2Service.complete();
      } else {
        saveGuestDraft();
      }
      goTo(11);
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.response?.data?.detail || e?.response?.data?.message || e?.message || 'Error al completar';
      setError(msg);
    } finally { setSaving(false); }
  }, [isAuthenticated, saveGuestDraft, goTo]);

  const handleDeferTour = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) {
        await onboardingV2Service.deferGuidedTour();
        onComplete();
        navigate('/hub');
      } else {
        saveGuestDraft();
        onComplete();
      }
    } catch (e: any) {
      setError(e.response?.data?.error || e?.message || 'Error');
    } finally { setSaving(false); }
  }, [isAuthenticated, saveGuestDraft, onComplete, navigate]);

  const handleStartTour = useCallback(async () => {
    setSaving(true);
    try {
      if (isAuthenticated) {
        await onboardingV2Service.startGuidedTour();
        onComplete();
        requestTourAutostart();
        navigate('/app');
      } else {
        saveGuestDraft();
        onComplete();
      }
    } catch (e: any) {
      setError(e.response?.data?.error || e?.message || 'Error');
    } finally { setSaving(false); }
  }, [isAuthenticated, saveGuestDraft, onComplete, navigate]);

  // ===== Screen 10: Mi perfil (estado y handlers) =====
  const profileFileRef = useRef<HTMLInputElement>(null);
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [avatarPhoto, setAvatarPhoto] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (screen !== 10 || !isAuthenticated) return;
    let cancelled = false;
    authService.getCurrentUser().then((me: any) => {
      if (cancelled) return;
      setProfileEmail(me?.email || '');
      setProfileName((prev: string) => prev || me?.username || userName || '');
      if (me?.avatar_url && typeof me.avatar_url === 'string' && me.avatar_url.startsWith('data:')) {
        setAvatarPhoto(me.avatar_url);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [screen, isAuthenticated]);

  const handleProfilePhoto = useCallback(async (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      let finalUrl = dataUrl;
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = reject; im.src = dataUrl; });
        const MAX = 200;
        let width = img.width, height = img.height;
        if (width > MAX || height > MAX) {
          if (width > height) { height = Math.round(height * MAX / width); width = MAX; }
          else { width = Math.round(width * MAX / height); height = MAX; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) { ctx.drawImage(img, 0, 0, width, height); finalUrl = canvas.toDataURL('image/jpeg', 0.85); }
      } catch { /* conservar original */ }
      setAvatarPhoto(finalUrl);
      if (isAuthenticated) await authService.updateProfile({ avatar_url: finalUrl });
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'Error al subir la foto');
    } finally {
      if (profileFileRef.current) profileFileRef.current.value = '';
    }
  }, [isAuthenticated]);

  const handleLogout10 = useCallback(async () => {
    try { await authService.logout(); } catch { /* ignore */ }
    window.location.href = '/';
  }, []);

  const handleContinuar10 = useCallback(async () => {
    setSavingProfile(true);
    try {
      const trimmed = (profileName || '').trim();
      if (isAuthenticated && trimmed && trimmed !== userName) {
        await authService.updateProfile({ username: trimmed });
        setUserName(trimmed);
      }
      await handleComplete();
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.message || 'Error al guardar');
    } finally {
      setSavingProfile(false);
    }
  }, [isAuthenticated, profileName, userName, handleComplete]);
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white font-montserrat">
        <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Screen 1: Intro Video — pixel-faithful to photo (white + curvas, player, Paso 1 de 11)
  if (screen === 1) {
    return (
      <div className="min-h-screen bg-white relative flex flex-col items-center px-4 pt-4 pb-6 overflow-hidden font-montserrat">
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          <img src="/onda1.png" alt="" draggable={false} style={{ height: '100dvh' }} className="absolute left-0 top-0 h-full w-auto object-cover" />
          <img src="/onda2.png" alt="" draggable={false} className="absolute right-0 top-0 h-full w-auto mt-4 object-cover  " />
        </div>

        <div className="relative z-10 w-full max-w-[760px] mx-auto flex flex-col items-center flex-1">
          <div className="flex items-center gap-2 mb-5">
            <img src="/focusia-logo2.png" alt={i18n.t('focusia_logo_s4nj')} className="w-7 h-7 object-contain" />
            <span className="font-bold text-slate-800 text-xl tracking-tight">{i18n.t('focusia_yg42')}</span>
          </div>

          <h1 className="text-[34px] md:text-[48px] font-extrabold tracking-tight text-slate-900 text-center leading-tight">
            Bienvenido a{' '}
            <span className="bg-clip-text text-transparent bg-gradient-to-r from-[#2563eb] to-[#7c3aed]">
              Focusia.
            </span>
          </h1>
          <p className="text-[#1e1b4b] text-center mt-2 mb-6 text-[14px] md:text-[15px] font-medium">
            Mira este video de 15 segundos para conocer tu nueva experiencia.
          </p>

          {/* Video player — fondo dark navy idéntico a foto, video oculto hasta play */}
          <div className="w-full rounded-xl overflow-hidden shadow-[0_16px_48px_rgba(5,5,24,0.35)] border border-[#1e1b4b] bg-[#050518]">
            <div className="relative aspect-video bg-[#070722] flex items-center justify-center overflow-hidden">
              {/* ondas decorativas como la foto */}
              <div className="absolute inset-0 pointer-events-none">
                <div className="absolute -right-10 top-0 w-[70%] h-[140%] rounded-[50%] border border-[#7c3aed]/30" style={{ transform: 'rotate(-18deg)' }} />
                <div className="absolute -right-6 top-10 w-[55%] h-[120%] rounded-[50%] border border-[#2563eb]/25" style={{ transform: 'rotate(-18deg)' }} />
                <div className="absolute -left-16 bottom-0 w-[60%] h-[90%] rounded-[50%] border border-[#7c3aed]/20" style={{ transform: 'rotate(12deg)' }} />
                <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at 70% 40%, rgba(124,58,237,0.22) 0%, transparent 60%), radial-gradient(ellipse at 20% 80%, rgba(37,99,235,0.15) 0%, transparent 55%)' }} />
              </div>
              <video ref={videoRef} src="/focusia_intro.mp4" className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} playsInline preload="metadata" onClick={(e) => { const v = e.currentTarget; if (v.paused) v.play().catch(()=>{}); else v.pause(); }} onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)} onError={(e) => { (e.target as HTMLVideoElement).style.display = 'none'; }} />
              <div className={`absolute inset-0 flex flex-col items-center justify-center ${isPlaying ? 'pointer-events-none opacity-0' : 'opacity-100'} transition-opacity duration-300`}>
                <div className="flex items-center gap-3">
                  <img src="/focussia.png" alt="" className="w-11 h-11 object-contain" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                  <span className="text-white text-[36px] font-bold tracking-tight">{i18n.t('focusia_yg42')}</span>
                </div>
                <p className="text-white/80 text-[14px] mt-2">{i18n.t('planifica_con_proposito_vive_con_enfoque')}</p>
              </div>
              {!isPlaying && (
                <button onClick={() => { videoRef.current?.play().catch(()=>{}); }} className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-white/10 border border-white/20 backdrop-blur flex items-center justify-center hover:bg-white/20 transition-colors z-10">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="white"><polygon points="6,4 20,12 6,20" /></svg>
                </button>
              )}
            </div>
            <div className="flex items-center gap-3 px-4 py-2.5 bg-[#0a0a24] border-t border-white/10">
              <button onClick={() => { if (videoRef.current) { if (videoRef.current.paused) videoRef.current.play().catch(()=>{}); else videoRef.current.pause(); } }} className="text-white hover:text-white/70">
                {isPlaying ? <svg width="18" height="18" viewBox="0 0 24 24" fill="white"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg> : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2"><polygon points="6,4 20,12 6,20" /></svg>}
              </button>
              <span className="text-white/70 text-xs font-medium whitespace-nowrap">0:00 / 0:15</span>
              <div className="flex-1 h-[3px] bg-white/15 rounded-full relative overflow-hidden">
                <div className="absolute left-0 top-0 h-full w-[8%] bg-gradient-to-r from-[#7c3aed] to-[#a78bfa] rounded-full" />
                <div className="absolute left-[8%] top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[#a78bfa] shadow" />
              </div>
              <button className="text-white/70 hover:text-white"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polygon points="11,5 6,9 2,9 2,15 6,15 11,19" fill="currentColor" stroke="none" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg></button>
              <button className="text-white/70 hover:text-white"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg></button>
              <button className="text-white/70 hover:text-white"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" /></svg></button>
            </div>
          </div>

          <button
            onClick={() => goTo(isAuthenticated ? 3 : 2)}
            className="w-full mt-5 py-3.5 rounded-xl text-white font-semibold text-[16px] flex items-center justify-center gap-3 transition-all shadow-[0_8px_20px_rgba(29,47,220,0.3)] hover:shadow-[0_10px_24px_rgba(124,58,237,0.4)] bg-gradient-to-r from-[#1d2fdc] to-[#7c3aed] cursor-pointer"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12,5 19,12 12,19" /></svg>
            Continuar
          </button>

          <div className="w-full mt-6">
            <div className="flex items-center w-full">
              {Array.from({ length: 11 }, (_, i) => {
                const n = i + 1;
                const isCompleted = n < 1;
                const isCurrent = n === 1;
                return (
                  <div key={n} className="flex-1 flex items-center">
                    <button type="button" onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className={`w-4 h-4 lg:w-5 lg:h-5 rounded-full shrink-0 border-2 flex items-center justify-center cursor-pointer hover:scale-110 transition-transform ${isCompleted ? 'bg-[#1d2fdc] border-[#1d2fdc]' : isCurrent ? 'bg-[#7c3aed] border-[#7c3aed]' : 'bg-[#d1d5db] border-[#d1d5db] hover:border-[#7c3aed]'}`}>
                      {isCompleted ? <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3"><path d="M5 13l4 4L19 7" /></svg> : isCurrent ? <div className="w-1.5 h-1.5 bg-white rounded-full" /> : null}
                    </button>
                    {n < 11 && <div className={`flex-1 h-[2px] mx-0.5 ${n < 1 ? 'bg-[#1d2fdc]' : 'bg-[#e5e7eb]'}`} />}
                  </div>
                );
              })}
            </div>
            <p className="text-center text-slate-800 text-[14px] font-bold mt-3">{i18n.t('paso_1_de_11')}</p>
          </div>

          <div className="mt-3 flex items-center justify-center gap-2">
            <img src="/safeguard.png" alt={i18n.t('safe')} />
            <span className="text-slate-700 text-[12.5px]">{i18n.t('tu_informacion_esta_protegida_y_sincroni_wau7')}</span>
          </div>
        </div>
      </div>
    );
  }

  // Screen 2: Registro (insertado en el onboarding)
  if (screen === 2) {
    if (isAuthenticated) return null;
    if (showLoginInOnboarding) {
      return (
        <AuthPanel
          initialMode="login"
          onLogin={onLogin}
          onRegister={onRegister}
        />
      );
    }
    return (
      <RegistroCuenta
        onExito={() => { onRegister(); }}
        onIrLogin={() => setShowLoginInOnboarding(true)}
        paso={{ total: 11, actual: 2, onIrPaso: goToPaso }}
      />
    );
  }

  if (screen === 3 && avatars.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white font-montserrat">
        <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Screen 3: Avatar Selection
  if (screen === 3) {
    const avatarImages: Record<string, string> = {
      Ashley: '/avartars/Ashley.jpeg',
      Conrad: '/avartars/conrad.jpeg',
      John: '/avartars/John.jpeg',
      Lia: '/avartars/Lia.jpeg',
      Monroe: '/avartars/Monroe.jpeg',
      Sophya: '/avartars/Sophya.jpeg',
    };
    const otherAvatarImages: Record<string, string> = {
      Ashley: '/avartars/Ashley.jpeg',
      Conrad: '/avartars/conrad.jpeg',
      John: '/avartars/John.jpeg',
      Lia: '/avartars/Lia.jpeg',
      Monroe: '/avartars/Monroe.jpeg',
      Sophya: '/avartars/Sophya.jpeg',
    };
    const getAvatarImage = (name: string) => avatarImages[name] || '/avatar_lavanda/lia (2).jpeg';
    const getOtherAvatarImage = (name: string) => otherAvatarImages[name] || '/avatar_lavanda/lia (2).jpeg';
    const greetingVideos: Record<string, string> = {
      Ashley: '/avatar_greetings/Ashley.mp4',
      Conrad: '/avatar_greetings/Conrad.mp4',
      John: '/avatar_greetings/John.mp4',
      Lia: '/avatar_greetings/lia.mp4',
      Monroe: '/avatar_greetings/Monroe.mp4',
      Sophya: '/avatar_greetings/sophya.mp4',
    };
    const getGreetingVideo = (name: string) => greetingVideos[name] || '';
    const mainAvatar = avatar || (avatars.length > 0 ? avatars[0] : null);
    const otherAvatars = avatars.filter(a => a.id !== mainAvatar?.id);

    const handleConfirmAvatarAndContinue = async () => {
      if (!mainAvatar || saving) return;
      setSaving(true);
      try {
        const p = await onboardingV2Service.selectAvatar(mainAvatar.id);
        setAvatar(mainAvatar);
        setProfile(p);
        setUserName(p.user_first_name || p.user_full_name || propUserName || '');
        setError(null);
        goTo(4);
      } catch (e: any) {
        setError(e.response?.data?.error || 'Error al seleccionar avatar');
      } finally {
        setSaving(false);
      }
    };

    const AudioWaveform = () => {
      const bars = [4,8,12,6,10,14,8,16,10,18,12,20,14,16,8,12,6,14,10,8,12,6,4,8,12,10,6,4,6,8,4,2,4,6,4,2];
      const progress = audioDuration > 0 ? audioCurrentTime / audioDuration : 0;
      const progressIndex = Math.floor(progress * bars.length);
      return (
        <div className="flex items-center gap-[2px] w-30 h-8">
          {bars.map((h, i) => (
            <div key={i} className="w-[3px] rounded-full transition-all duration-100" style={{
              height: `${h * 1.2}px`,
              backgroundColor: i <= progressIndex ? '#7C3AED' : '#D8B4FE',
              opacity: i <= progressIndex ? 1 : 0.4
            }} />
          ))}
        </div>
      );
    };

    return (
      <div className="min-h-screen bg-white relative flex flex-col items-center px-4 py-8 overflow-hidden font-montserrat">
        <div className="fixed inset-0 pointer-events-none overflow-hidden">
          {/* Imagen curva izquierda */}
          <img src="/onda1.png" alt="" style={{ height: '100dvh' }} className="absolute left-0 top-0 h-full w-auto object-cover opacity-90" />
          {/* Imagen curva derecha */}
          <img src="/onda2.png" alt="" className="absolute right-0 top-0 h-[60vh] w-auto object-contain opacity-90 mt-75 ml-12" />
        </div>

        <div className="relative z-10 w-full max-w-5xl mx-auto flex flex-col items-center">
          <div className="flex items-center gap-2 mb-6 -mt-7">
            <div className="w-15 h-15">
             <img src="/focusia-logo2.png" alt={i18n.t('focusia_logo_s4nj')} className="w-full h-full" />
            </div>
            <span className="font-bold text-slate-800 text-3xl">{i18n.t('focusia_yg42')}</span>
          </div>

          <h1 className="text-3xl md:text-4xl lg:text-4xl font-montserrat font-[800] text-slate-900 text-center mb-2 -mt-6">
            Elige quién te{' '}
            <span className="bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-purple-600">{i18n.t('acompanara')}</span>
          </h1>
          <p className="text-slate-500 text-center mb-8 text-base font-montserrat font-[500]">
            Podrás cambiarlo más adelante si lo deseas.
          </p>

          {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3 mb-4 w-full">{error}</div>}

          <div className="w-full grid grid-cols-1 lg:grid-cols-5 gap-6 md:gap-8 mb-6 -mt-7 ">
            <div className="lg:col-span-3 h-60">
              <div className="relative rounded-md overflow-hidden shadow-md h-90" style={{ background: 'linear-gradient(135deg, #1E3A8A 0%, #312E81 40%, #1E1B4B 100%)' }}>
                <div className="absolute inset-0 opacity-30">
                  <svg className="w-[200px] h-[120px]" viewBox="0 0 600 400" preserveAspectRatio="none">
                    <circle cx="500" cy="100" r="200" fill="none" stroke="#7C3AED" strokeWidth="1" />
                    <circle cx="520" cy="120" r="150" fill="none" stroke="#3B82F6" strokeWidth="1" />
                    <circle cx="480" cy="80" r="250" fill="none" stroke="#A855F7" strokeWidth="0.5" />
                  </svg>
                </div>

                <div className="relative flex flex-col md:flex-row -mt-2">
                  <div className="w-full  md:w-1/2 relative">
                    {(() => {
                      const greetingVideo = getGreetingVideo(mainAvatar?.name || '');
                      return greetingVideo ? (
                        <video
                          src={greetingVideo}
                          autoPlay
                          loop
                          muted
                          playsInline
                          className="w-full h-64 md:h-full object-cover object-top"
                          onError={(e) => { (e.target as HTMLVideoElement).style.display = 'none'; }}
                        />
                      ) : (
                        <div className="w-full h-60 md:h-full bg-gradient-to-br from-blue-900 to-purple-900" />
                      );
                    })()}
                    <div className="absolute inset-0" style={{ background: 'linear-gradient(to right, transparent 60%, #1E1B4B)' }} />
                  </div>

                  <div className="w-full md:w-1/2 p-6 md:p-8 flex flex-col justify-center">
                    <div className="flex items-center gap-3 mb-1">
                      <span className="px-3 py-1 rounded-md bg-blue-600 text-white text-sm font-bold">
                        {(mainAvatar?.name || 'AVATAR').substring(0, 3).toUpperCase()}
                      </span>
                      <h2 className="text-2xl md:text-2xl font-bold text-white">{mainAvatar?.name || 'Avatar'}</h2>
                    </div>
                    <p className="text-purple-300 text-sm mb-6">{i18n.t('acompanante_en_enfoque_y_proposito')}</p>

                    <div className="flex items-center gap-3 bg-white rounded-md px-4 py-3 mb-5 -ml-4 w-[280px] h-10 -mt-4">
                      <button
                        onClick={() => mainAvatar && playAvatarVoice(mainAvatar.id, mainAvatar.name)}
                        className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 transition-transform hover:scale-105"
                        style={{ background: playingAvatarId === mainAvatar?.id ? '#7C3AED' : '#5E22EB' }}>
                        {playingAvatarId === mainAvatar?.id ? (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="white"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
                        ) : (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="white"><polygon points="5,3 19,12 5,21" /></svg>
                        )}
                      </button>
                      <AudioWaveform />
                      <span className="text-slate-500 text-sm font-medium whitespace-nowrap">
                        {Math.floor(audioCurrentTime / 60)}:{String(Math.floor(audioCurrentTime % 60)).padStart(2, '0')} / {Math.floor(audioDuration / 60)}:{String(Math.floor(audioDuration % 60)).padStart(2, '0')}
                      </span>
                    </div>

                    <div className="bg-white rounded-md rounded-md-none p-1 mb-4 shadow-lg relative w-70 -ml-4">
                      <div className="absolute -left-2 top-0 w-4 h-4 bg-white" style={{ clipPath: 'polygon(0 0, 100% 0, 100% 100%)' }} />
                      <div className="flex items-start gap-2">
                        <div className="flex-shrink-0">
                          <img src="/apostrofe.png" alt="" className="w-8 h-7" />
                        </div>
                        <div>
                          <p className="text-slate-800 font-bold text-base">Hola, {userName || 'Usuario'}.</p>
                          <p className="text-slate-600 text-sm leading-relaxed mt-1">{i18n.t('desde_ahora_voy_a_acompanarte_a_construi_30oj')}</p>
                        </div>
                      </div>
                    </div>

                    <button onClick={() => mainAvatar && playAvatarVoice(mainAvatar.id, mainAvatar.name)} className="flex items-center gap-2 text-white/90 text-sm font-medium hover:text-white transition-colors border border-white/40 rounded-xl px-5 py-2.5 bg-white/10 backdrop-blur-sm hover:bg-white/20">
                      <div className="flex items-center gap-2">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11,5 6,9 2,9 2,15 6,15 11,19" fill="currentColor" stroke="none" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      </svg>
                      Escuchar nuevamente
                      </div>
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 mt-4">
              <button
                onClick={() => { if (mainAvatar) handleSelectAvatar(mainAvatar); }}
                disabled={saving}
                className="flex-1 py-4 rounded-md text-white font-semibold text-lg flex items-center justify-center gap-2 transition-all duration-300 hover:shadow-xl hover:scale-[1.02] active:scale-[0.98] cursor-pointer disabled:opacity-50"
                style={{ background: 'linear-gradient(135deg, #200013, #814B8D, #143CCC)' }}
              >
                <div className="w-6 h-6 rounded-full border-2 border-white flex items-center justify-center">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20,6 9,17 4,12" />
                  </svg>
                </div>
                {saving ? 'Guardando...' : 'Elegir este avatar'}
              </button>
              
              </div>
            </div>

            <div className="lg:col-span-2">
              <h3 className="text-center text-slate-800 font-bold text-lg mb-4">{i18n.t('escucha_a_los_otros_avatares_tzar')}</h3>
              <div className="grid grid-cols-3 gap-6 md:gap-8">
                {otherAvatars.map((a) => (
                  <div key={a.id} className="flex flex-col bg-white rounded-md overflow-hidden shadow-md hover:shadow-md hover:scale-105 transition-all duration-300 cursor-pointer border border-slate-100 w-35 h-43 -mt-2 ">
                    <button
                      onClick={() => handleSelectAvatar(a)}
                      className="flex flex-col flex-1"
                    >
                      <div className="w-full aspect-square overflow-hidden">
                        <img src={getOtherAvatarImage(a.name) || '/avatar_lavanda/lia (2).jpeg'} alt={a.name} className="w-full h-full object-cover" onError={(e) => { (e.target as HTMLVideoElement).style.display = 'none'; }} />
                      </div>
                      <div className="px-3 py-0.5">
                        <span className="text-xs font-bold text-slate-800 uppercase tracking-wide -ml-2">{a.name}</span>
                      </div>
                    </button>
                    <div className="flex items-center justify-end px-3 py-1">
                      <button
                        onClick={(e) => { e.stopPropagation(); playAvatarVoice(a.id, a.name); }}
                        className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 border-2 border-purple-300 bg-white/80 hover:bg-purple-100 transition-colors -mt-8 ml-2"
                      >
                        {playingAvatarId === a.id ? (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="#4C1D95"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
                        ) : (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="#4C1D95"><polygon points="5,3 19,12 5,21" /></svg>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="w-full max-w-xl mt-4">
            <div className="flex items-center justify-between relative">
              <div className="absolute top-1/2 left-0 right-0 h-0.5 bg-gray-200 -translate-y-1/2 -z-10" />
              {Array.from({ length: 11 }, (_, i) => {
                const stepNum = i + 1;
                const isCompleted = stepNum < 3;
                const isCurrent = stepNum === 3;
                return (
                  <button key={stepNum} onClick={() => goToPaso(stepNum)} title={`Ir al paso ${stepNum} de 11`} aria-label={`Ir al paso ${stepNum} de 11`} className="cursor-pointer hover:scale-110 transition-transform">
                    {isCompleted ? (
                      <div className="w-6 h-6 rounded-full bg-blue-600 flex items-center justify-center">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20,6 9,17 4,12" />
                        </svg>
                      </div>
                    ) : isCurrent ? (
                      <div className="w-6 h-6 rounded-full bg-blue-600 flex items-center justify-center">
                        <div className="w-2 h-2 bg-white rounded-full" />
                      </div>
                    ) : (
                      <div className="w-6 h-6 rounded-full bg-gray-200 hover:bg-gray-300" />
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-center text-slate-600 text-sm font-medium mt-4">{i18n.t('paso_3_de_11')}</p>
           </div>

          <div className="flex items-center gap-2 text-slate-500 text-sm mt-4">
            <img src="/safeguard.png" alt={i18n.t('safe')} className="w-5 h-5" />
            <span>{i18n.t('tu_informacion_esta_protegida_y_sincroni_wau7')}</span>
          </div>
        </div>
      </div>
    );
  }

  // Screen 4: Recommended Config - fotos desde avatar_lavanda
  if (screen === 4) {
    const avatarImageMap: Record<string, string> = {
      ashley: '/avatar_lavanda/ashley.jpeg',
      conrad: '/avatar_lavanda/conrad.jpeg',
      john: '/avatar_lavanda/John.jpeg',
      lia: '/avatar_lavanda/lia (2).jpeg',
      monroe: '/avatar_lavanda/Monroe.jpeg',
      sophya: '/avatar_lavanda/sophya.jpeg',
    };
    const avatarName = avatar?.name || profile?.avatar_name || 'Lía';
    const avatarImage = avatarImageMap[avatarName.toLowerCase()] || AVATARS.find(a => a.name.toLowerCase() === avatarName.toLowerCase())?.file || '/avatar_lavanda/lia (2).jpeg';
    const configItems = [
      {
        id: 'intensidad',
        title: 'Intensidad moderada',
        description: 'Recibirás acompañamiento sin sentirte abrumado.',
        icon: (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
        ),
      },
      {
        id: 'activaciones',
        title: 'Activaciones en momentos clave',
        description: 'Focusia estará presente cuando realmente lo necesites.',
        icon: (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10" />
            <polyline points="12,6 12,12 16,14" />
          </svg>
        ),
      },
      {
        id: 'tono',
        title: 'Tono adaptativo',
        description: 'El tono y estilo se adapta a tu contexto y estado.',
        icon: (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 10v3" />
            <path d="M6 6v11" />
            <path d="M10 3v18" />
            <path d="M14 8v7" />
            <path d="M18 5v13" />
            <path d="M22 10v3" />
          </svg>
        ),
      },
      {
        id: 'notificaciones',
        title: 'Notificaciones no invasivas',
        description: 'Mensajes claros, breves y al grano.',
        icon: (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <polyline points="9,12 11,14 15,10" />
          </svg>
        ),
      },
      {
        id: 'acompanamiento',
        title: 'Acompañamiento sin saturación',
        description: 'Menos es más. Calidad sobre cantidad.',
        icon: (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </svg>
        ),
      },
    ];

    return (
      <div className="min-h-screen bg-white relative overflow-x-hidden flex flex-col items-center justify-center px-4 py-6 md:py-10 font-montserrat">
        <div className="fixed inset-0 pointer-events-none overflow-hidden">
          {/* Imagen curva izquierda */}
          <img src="/onda1.png" alt="" style={{ height: '100dvh' }} className="absolute left-0 top-0 h-full w-auto object-cover opacity-90" />
          {/* Imagen curva derecha */}
          <img src="/onda2.png" alt="" className="absolute right-0 top-0 h-full w-auto object-cover opacity-90 mt-60" />
        </div>

        {/* Contenido */}
        <div className="relative z-10 w-full max-w-5xl mx-auto flex flex-col items-center">
          {/* Logo */}
          <div className="flex items-center gap-2 mb-5 -mt-8">
            <div className="w-9 h-9">
              <img src="/focusia-logo2.png" alt={i18n.t('focusia_logo_s4nj')} className="w-full h-full " />
            </div>
            <span className="font-bold text-slate-800 text-3xl">{i18n.t('focusia_yg42')}</span>
          </div>

          {/* Título */}
          <h1 className="text-3xl md:text-4xl lg:text-4xl font-bold font-monserrat text-slate-900 text-center mb-1 -mt-2">
            Tu configuración <span className="text-indigo-600">{i18n.t('recomendada')}</span>
          </h1>
          <p className="text-slate-500 text-center mb-8 text-base">{i18n.t('tu_configuracion_inicial_recomendada')}</p>

          {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3 mb-4 w-full">{error}</div>}

          {/* Grid principal */}
          <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-8 items-start mb-8 -mt-4">
            {/* Columna izquierda: Avatar + burbuja */}
            <div className="flex justify-center lg:justify-start">
              <div className="relative w-[700px] h-[370px] rounded-md overflow-visible" style={{ background: 'linear-gradient(135deg, #FFFFFF 0%, #EAD8FE 50%, #FFFFFF 100%)' }}>
                {/* Imagen del avatar */}
                <div className="absolute left-0 top-0 w-[300px] h-full rounded-md overflow-hidden bg-purple-100">
                  <img
                    src={avatarImage || '/avatar_lavanda/lia (2).jpeg'}
                    alt={avatarName || 'Avatar'}
                    className="w-full h-full object-cover object-top"
                    onError={(e) => { (e.target as HTMLVideoElement).style.display = 'none'; }}
                  />
                </div>
                {/* Burbuja de diálogo */}
                <div className="absolute right-0 top-1/2 -translate-y-1/2 w-[200px]">
                  <div className="bg-white rounded-md shadow-xl p-5 relative">
                    <div className="absolute -left-2 top-6 w-4 h-4 bg-white" style={{ clipPath: 'polygon(100% 0, 0 0, 100% 100%)' }} />
                    <img src="/apostrofe.png" alt="" className="w-6 h-6 mb-2" />
                    <p className="text-slate-700 text-xs leading-relaxed">
                      He preparado una configuración equilibrada para acompañarte en los momentos importantes, sin interrumpirte innecesariamente.
                    </p>
                    <p className="text-purple-600 font-bold text-xs mt-2">
                      Podrás cambiarla cuando quieras.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Columna derecha: Lista de configuración */}
            <div>
              
              <div className="space-y-3">
                {configItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-4 bg-white rounded-md border border-gray-100 shadow-sm px-5 py-4 hover:shadow-md transition-shadow h-15"
                  >
                    <div className="w-10 h-10 rounded-full bg-purple-50 flex items-center justify-center flex-shrink-0">
                      {item.icon}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-slate-900 font-semibold text-sm">{item.title}</p>
                      <p className="text-slate-500 text-xs leading-relaxed">{item.description}</p>
                    </div>
                    <div className="flex-shrink-0">
                      <div className="w-6 h-6 rounded-full bg-purple-600 flex items-center justify-center">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20,6 9,17 4,12" />
                        </svg>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Botones de acción */}
          <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-4 mb-8 max-w-3xl">
            <button
              onClick={handleAcceptRecommended}
              disabled={saving}
              className="w-[350px] py-2 px-2 rounded-md text-white font-semibold text-base flex items-center justify-center gap-3 cursor-pointer transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] shadow-lg disabled:opacity-50"
              style={{ background: 'linear-gradient(90deg, #0F2C6B, #6E09F1E3)' }}
            >
              <div className="w-6 h-6 rounded-full border-2 border-white flex items-center justify-center">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20,6 9,17 4,12" />
                </svg>
              </div>
              {saving ? 'Aplicando...' : 'Mantener configuración equilibrada'}
            </button>
            <button
              onClick={handleCustomizeNow}
              className="w-full py-4 px-6 rounded-md text-purple-800 font-bold text-base flex items-center justify-center gap-3 cursor-pointer border border-purple-600 bg-white hover:bg-gray-50 transition-all duration-300 hover:scale-[1.02] active:scale-[0.98]"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#852BD8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="4" y1="21" x2="4" y2="14" />
                <line x1="4" y1="10" x2="4" y2="3" />
                <line x1="12" y1="21" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12" y2="3" />
                <line x1="20" y1="21" x2="20" y2="16" />
                <line x1="20" y1="12" x2="20" y2="3" />
                <line x1="1" y1="14" x2="7" y2="14" />
                <line x1="9" y1="8" x2="15" y2="8" />
                <line x1="17" y1="16" x2="23" y2="16" />
              </svg>
              Personalizar ahora
            </button>
          </div>

          {/* Indicador de pasos */}
          <div className="w-full max-w-xl mb-4">
            <div className="flex items-center justify-between relative">
              <div className="absolute top-1/2 left-0 right-0 h-0.5 bg-gray-200 -translate-y-1/2" />
              {Array.from({ length: 11 }, (_, i) => {
                const stepNum = i + 1;
                const isCompleted = stepNum < 4;
                const isCurrent = stepNum === 4;
                return (
                  <button key={stepNum} onClick={() => goToPaso(stepNum)} title={`Ir al paso ${stepNum} de 11`} aria-label={`Ir al paso ${stepNum} de 11`} className="cursor-pointer hover:scale-110 transition-transform z-10">
                    {isCompleted ? (
                      <div className="w-6 h-6 rounded-full bg-blue-600 flex items-center justify-center">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20,6 9,17 4,12" />
                        </svg>
                      </div>
                    ) : isCurrent ? (
                      <div className="w-6 h-6 rounded-full bg-blue-600 flex items-center justify-center ring-4 ring-blue-100">
                        <div className="w-2 h-2 bg-white rounded-full" />
                      </div>
                    ) : (
                      <div className="w-6 h-6 rounded-full bg-gray-200 hover:bg-gray-300" />
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-center text-slate-600 text-sm font-medium mt-3">{i18n.t('paso_4_de_11')}</p>
          </div>

          {/* Mensaje de seguridad */}
          <div className="flex items-center gap-2 text-slate-500 text-sm">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2563EB" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <polyline points="9,12 11,14 15,10" />
            </svg>
            <span>{i18n.t('tu_informacion_esta_protegida_y_sincroni_wau7')}</span>
          </div>
        </div>
      </div>
    );
  }

  // Screen 5: Personalización Guiada
  if (screen === 5) {
    // Sub-screen: Personalization Intro - fotos desde avatar_lavanda
    if (personalizationIntro) {
      const avatarImagesIntro: Record<string, string> = {
        ashley: '/avatar_lavanda/ashley.jpeg',
        conrad: '/avatar_lavanda/conrad.jpeg',
        john: '/avatar_lavanda/John.jpeg',
        lia: '/avatar_lavanda/lia (2).jpeg',
        monroe: '/avatar_lavanda/Monroe.jpeg',
        sophya: '/avatar_lavanda/sophya.jpeg',
      };
      const avatarNameIntro = avatar?.name || profile?.avatar_name || '';
      const avatarImageIntro = avatarImagesIntro[avatarNameIntro.toLowerCase()] || AVATARS.find(a => a.name.toLowerCase() === avatarNameIntro.toLowerCase())?.file || '/avatar_lavanda/lia (2).jpeg';

      const configItems = [
        { id: 1, title: 'Intensidad del acompañamiento', description: '¿Qué tan presente quieres que sea Focusia en tu día a día?', icon: <img src="/campana.png" alt="" /> },
        { id: 2, title: 'Tipo de activaciones', description: '¿En qué situaciones deseas recibir acompañamiento?', icon: <img src="/storm.png" alt="" /> },
        { id: 3, title: 'Horarios permitidos', description: '¿En qué momentos del día Focusia puede activarse?', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg> },
        { id: 4, title: 'Tono del avatar', description: 'El estilo de comunicación que prefieres para tu avatar.', icon: <img src="/wave.png" alt="" /> },
      ];

      const introSteps = configItems;

      return (
        <div className="min-h-screen bg-white relative overflow-x-hidden flex flex-col items-center justify-center px-4 py-6 md:py-10 font-montserrat">
          {/* Decorative images */}
          <div className="fixed inset-0 pointer-events-none overflow-hidden">
            <img src="/onda1.png" alt="" style={{ height: '100dvh' }} className="absolute left-0 top-0 h-full w-auto object-cover opacity-90" />
            <img src="/onda2.png" alt="" className="absolute right-0 top-0 h-[60vh] w-auto object-contain opacity-90 mt-80 -mr-6" />
          </div>

          <div className="relative z-10 w-full max-w-5xl mx-auto flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between mb-8">
              
              <div className="flex items-center gap-2 ml-110 -mt-10">
                <div className="w-15 h-15">
                  <img src="/focusia-logo2.png" alt={i18n.t('focusia_logo_s4nj')} className="w-full h-full" />
                </div>
                <span className="font-bold text-slate-800 text-3xl">{i18n.t('focusia_yg42')}</span>
              </div>
              <div className="flex gap-3">
              </div>
            </div>

            {/* Title */}
            <div className="text-center mb-10">
              <h1 className="text-2xl md:text-3xl font-bold text-slate-900 mb-2">Personalización <span className="text-purple-600">{i18n.t('guiada')}</span></h1>
              <p className="text-slate-500 text-base">{i18n.t('en_4_simples_pasos_definiremos_como_quie')}</p>
            </div>

            {/* Main content */}
            <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-8 items-start mb-8">
            {/* Columna izquierda: Avatar + burbuja */}
            <div className="flex justify-center lg:justify-start">
              <div className="relative w-[700px] h-[330px] rounded-md overflow-visible -mt-6" style={{ background: 'linear-gradient(135deg, #FFFFFF 0%, #EAD8FE 50%, #FFFFFF 100%)' }}>
                {/* Imagen del avatar */}
                <div className="absolute left-0 top-0 w-[300px] h-[330px] rounded-md overflow-hidden bg-purple-100">
                  <img
                    src={avatarImageIntro || '/avatar_lavanda/lia (2).jpeg'}
                    alt={avatarNameIntro || 'Avatar'}
                    className="w-full h-full object-cover object-top"
                    onError={(e) => { (e.target as HTMLVideoElement).style.display = 'none'; }}
                  />
                </div>
                {/* Burbuja de diálogo */}
                <div className="absolute right-0 top-1/2 -translate-y-1/2 w-[200px]">
                  <div className="bg-white rounded-md shadow-xl p-5 relative">
                    <div className="absolute -left-2 top-6 w-4 h-4 bg-white" style={{ clipPath: 'polygon(100% 0, 0 0, 100% 100%)' }} />
                    <img src="/ballpoint.png" alt="" className="w-14 h-10 mb-2" />
                    <p className="text-slate-700 text-xs leading-relaxed">
                      Ahora vamos a personalizar cómo quieres que Focusia te acompañe.</p>
                    <p className="text-purple-600 font-bold text-xs mt-2">{i18n.t('este_proceso_tomara_menos_de_2_minutos')}</p>
                    <p className="text-slate-600 font-bold text-xs mt-2">
                      Podrás cambiarla cuando quieras.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Columna derecha: Steps */}
            <div className="space-y-3 relative z-10 -mt-6">
              {configItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-2 bg-white rounded-md border border-gray-100 shadow-sm px-5 py-4 hover:shadow-md transition-shadow "
                >
                  <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 text-white font-bold text-sm" style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)' }}>
                    {item.id}
                  </div>
                  <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'linear-gradient(135deg, #ede9fe, #e0e7ff)' }}>
                    <div className="text-purple-600">{item.icon}</div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-slate-900 font-semibold text-sm">{item.title}</p>
                    <p className="text-slate-500 text-xs leading-relaxed">{item.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

            {/* Disclaimer */}


            {/* Continue Button */}
            <button onClick={() => setPersonalizationIntro(false)}
              className="w-[500px] py-4 rounded-md text-white font-semibold text-lg flex items-center justify-center gap-3 -mt-7 ml-60 transition-all duration-300 hover:shadow-xl cursor-pointer "
              style={{ background: 'linear-gradient(135deg, #35166B, #7C10D4)', boxShadow: '0 8px 20px rgba(69, 14, 165, 0.3)' }}>
              Continuar
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12,5 19,12 12,19"/></svg>
            </button>
            <p className="text-center text-slate-600 text-[13px] mt-4">{i18n.t('toma_menos_de_2_minutos_y_puedes_cambiar')}</p>

            {/* Step Indicator - tal como foto: línea degradada + círculos con checks */}
            <div className="mt-4 w-full max-w-[560px] mx-auto h-8">
              <div className="relative flex items-center justify-between px-1">
                {/* línea base gris */}
                <div className="absolute left-3 right-3 top-1/2 h-[2px] bg-slate-200 -translate-y-1/2 rounded-full" />
                {/* línea progreso degradada hasta paso 6 */}
                <div className="absolute left-3 top-1/2 h-[2px] bg-gradient-to-r from-blue-600 via-indigo-500 to-purple-600 -translate-y-1/2 rounded-full" style={{ width: 'calc(50% - 6px)' }} />
                {Array.from({ length: 11 }, (_, i) => {
                  const n = i + 1;
                  const isCompleted = n < 6;
                  const isCurrent = n === 6;
                  return (
                    <button
                      key={n}
                      onClick={() => goToPaso(n)}
                      title={`Ir al paso ${n} de 11`}
                      aria-label={`Ir al paso ${n} de 11`}
                      className={`relative z-10 w-7 h-7 lg:w-[30px] lg:h-[30px] rounded-full flex items-center justify-center shrink-0 cursor-pointer hover:scale-110 transition-transform ${
                        isCompleted
                          ? 'bg-gradient-to-br from-blue-600 to-purple-600 text-white shadow-md'
                          : isCurrent
                          ? 'bg-gradient-to-br from-blue-600 via-indigo-500 to-purple-600 text-white shadow-[0_0_0_4px_rgba(168,85,247,0.2)] ring-2 ring-white'
                          : 'bg-slate-200 text-slate-400 hover:bg-slate-300'
                      }`}
                    >
                      {isCompleted ? (
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
                      ) : isCurrent ? (
                        <div className="w-2 h-2 bg-white rounded-full shadow-sm" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <p className="text-center text-slate-600 text-sm mt-3">{i18n.t('paso_5_de_11')}</p>
            </div>

            {/* Security */}
            <div className="flex items-center justify-center gap-2 mt-5 text-slate-600 text-xs">
            <img src="/safeguard.png" alt="" />
              <span>{i18n.t('tu_informacion_esta_protegida_y_sincroni_wau7')}</span>
            </div>
          </div>
        </div>
      );
    }


    // Sub-screen: Intensity Selection — pixel-faithful to mockup (dark navy, 3-column layout)
    const avatarImages: Record<string, string> = {
      ashley: '/avartars/Ashley.jpeg',
      conrad: '/avartars/conrad.jpeg',
      john: '/avartars/John.jpeg',
      lia: '/avartars/Lia.jpeg',
      monroe: '/avartars/Monroe.jpeg',
      sophya: '/avartars/Sophya.jpeg',
    };
    const avatarName = avatar?.name || profile?.avatar_name || 'Lía';
    const avatarImage = avatarImages[avatarName.toLowerCase()] || AVATARS.find(a => a.name.toLowerCase() === avatarName.toLowerCase())?.file || '/avartars/Lia.jpeg';
    const liaLabel = (avatarName || profile?.avatar_name || 'Lía').toLowerCase() === 'lia' ? 'LÍA' : (avatarName || profile?.avatar_name || 'Lía').toUpperCase();

    const customizationSteps = [
      { num: 1, label: 'Intensidad del\nacompañamiento', active: true },
      { num: 2, label: 'Tipo de activaciones', active: false },
      { num: 3, label: 'Horarios permitidos', active: false },
      { num: 4, label: 'Tono del avatar', active: false },
    ];

    const FrequencyBars = ({ variant }: { variant: 'suave' | 'equilibrada' | 'exigente' }) => {
      if (variant === 'suave') {
        // Baja: 2 filled teal + 6 dim
        return (
          <div className="flex items-center gap-[6px] justify-center bg-black/30 rounded-md px-4 py-2 border border-white/[0.04]">
            <span className="w-[7px] h-[7px] rounded-full bg-[#2dd4bf] shadow-[0_0_6px_rgba(45,212,191,0.8)]" />
            <span className="w-[7px] h-[7px] rounded-full bg-[#2dd4bf] shadow-[0_0_6px_rgba(45,212,191,0.8)]" />
            <span className="w-[7px] h-[7px] rounded-full bg-white/10" />
            <span className="w-[7px] h-[7px] rounded-full bg-white/10" />
            <span className="w-[7px] h-[7px] rounded-full bg-white/10" />
            <span className="w-[7px] h-[7px] rounded-full bg-white/10" />
            <span className="w-[7px] h-[7px] rounded-full bg-white/10" />
            <span className="w-[7px] h-[7px] rounded-full bg-white/10" />
          </div>
        );
      }
      if (variant === 'equilibrada') {
        return (
          <div className="flex items-center gap-[6px] justify-center bg-black/30 rounded-full px-4 py-2 border border-white/[0.04]">
            <span className="w-[7px] h-[7px] rounded-full bg-[#8b5cf6]/90" />
            <span className="w-[7px] h-[7px] rounded-full bg-[#8b5cf6]/90" />
            <span className="w-[7px] h-[7px] rounded-full bg-[#8b5cf6]/90" />
            <span className="w-[7px] h-[7px] rounded-full bg-[#8b5cf6]/90" />
            <span className="w-[7px] h-[7px] rounded-full bg-[#8b5cf6]/90" />
            <span className="w-2 h-3 rounded-full bg-[#a78bfa] shadow-[0_0_8px_rgba(167,139,250,0.9)]" />
            <span className="w-2 h-3 rounded-full bg-[#a78bfa] shadow-[0_0_8px_rgba(167,139,250,0.9)]" />
          </div>
        );
      }
      return (
        <div className="flex items-center gap-[6px] justify-center bg-black/30 rounded-full px-4 py-2 border border-white/[0.04]">
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
          <span className="w-2 h-3 rounded-full bg-[#fb923c] shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
        </div>
      );
    };

    return (
      <div className="min-h-screen bg-[#020214] font-montserrat flex flex-col lg:flex-row overflow-hidden">
        {/* ===== LEFT SIDEBAR — 240px ===== */}
        <aside className="hidden lg:flex fixed left-0 top-0 h-full w-[240px] bg-[#07071a] border-r border-white/[0.06] z-50 flex-col">
          <div className="px-6 pt-6 pb-5 flex items-center gap-3">
            <img src="/focussia.png" alt={i18n.t('focusia_yg42')} className="w-8 h-8 object-contain" />
            <span className="text-[22px] font-bold text-white tracking-tight">{i18n.t('focusia_yg42')}</span>
          </div>

          {/* Steps */}
          <nav className="flex-1 px-4 pt-2 flex flex-col gap-0 relative">
            {/* vertical line */}
            <div className="absolute left-[40px] top-[12px] bottom-[40px] w-px h-50 mt-1 bg-white/[0.08]" />
            {customizationSteps.map((step) => (
              <div key={step.num} className="flex items-center gap-3 px-2 py-3 relative">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shrink-0 relative z-10 ${step.active ? 'bg-[#7c3aed] text-white shadow-[0_0_12px_rgba(124,58,237,0.6)] ring-4 ring-[#7c3aed]/20' : 'bg-[#0f0f2a] border border-white/15 text-white/40'}`}>
                  {step.num}
                </div>
                <span className={`text-[13px] leading-tight whitespace-pre-line ${step.active ? 'text-white font-semibold' : 'text-white/35 font-medium'}`}>{step.label}</span>
              </div>
            ))}
          </nav>

          {/* Info box */}
          <div className="px-4 pb-4">
            <div className="bg-[#0b0b1e] border border-white/[0.07] rounded-xl p-4 flex gap-3">
              <svg className="w-5 h-5 text-[#7c3aed] shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9,12 11,14 15,10" /></svg>
              <p className="text-[11.5px] leading-[1.6] text-white/45 m-0">Esta configuración define la frecuencia e intensidad del acompañamiento, pero <span className="text-[#a78bfa]">{i18n.t('no_modifica_los_canales_de_comunicacion')}</span> ni los horarios de intervención.</p>
            </div>
          </div>

          {/* Help */}
          <div className="px-4 pb-6">
            <button onClick={() => setHelpChatKey('personalizacion')} title={i18n.t('abrir_chat_de_ayuda_con_ia')} className="w-full flex items-center justify-between px-3 py-3 rounded-xl bg-white/[0.04] border border-white/[0.05] hover:bg-white/[0.07] transition-colors group text-left cursor-pointer">
              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-[#7c3aed]/20 border border-[#7c3aed]/30 flex items-center justify-center shrink-0 mt-0.5">
                  <span className="text-[#a78bfa] text-sm font-bold">?</span>
                </div>
                <div className="flex flex-col">
                  <span className="text-[13px] font-medium text-white/80 leading-none">{i18n.t('necesitas_ayuda')}</span>
                  <span className="text-[11px] text-white/35 leading-none mt-1">{i18n.t('te_explicamos_cada_opcion')}</span>
                </div>
              </div>
              <svg className="w-4 h-4 text-white/20 group-hover:text-white/50 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9,18 15,12 9,6" /></svg>
            </button>
          </div>
          <HelpChat
            open={helpChatKey === 'personalizacion'}
            onClose={() => setHelpChatKey(null)}
            pasoLabel={HELP_CONTENT.personalizacion.paso}
            titulo={HELP_CONTENT.personalizacion.titulo}
            bienvenida={HELP_CONTENT.personalizacion.bienvenida}
            contextoAyuda={HELP_CONTENT.personalizacion.contexto}
          />
        </aside>

        {/* ===== CENTER AVATAR PANEL — 280px ===== */}
        <div className="hidden lg:flex fixed left-[240px] top-0 h-full w-[250px] shrink-0 overflow-hidden flex-col bg-[#0a0a2a] border-r border-white/[0.06]">
          <img src={avatarImage} alt={avatarName} className="absolute inset-0 w-full h-full object-cover object-top" style={{ objectPosition: 'center top' }} onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          {/* starry glow */}
          <div className="absolute inset-0 bg-gradient-to-b from-[#1a1aff]/20 via-transparent to-transparent pointer-events-none" />
          <div className="absolute top-[10%] left-1/2 -translate-x-1/2 w-[320px] h-[320px] bg-[#4f46e5]/20 blur-[60px] rounded-full pointer-events-none" />
          <div className="absolute top-[14%] right-[14%] w-[3px] h-[3px] bg-white rounded-full shadow-[0_0_10px_2px_rgba(255,255,255,0.9)] opacity-90" />
          <div className="absolute top-[8%] right-[10%] w-[2px] h-[2px] bg-white rounded-full opacity-60" />
          {/* bottom gradient that fades photo into dark */}
          <div className="absolute inset-0 pointer-events-none" style={{ background: 'linear-gradient(to top, #07071a 0%, #07071a 12%, rgba(7,7,26,0.92) 24%, rgba(7,7,26,0.55) 42%, rgba(7,7,26,0.15) 58%, transparent 72%)' }} />

          <div className="relative z-10 mt-70 px-4 pb-2 flex flex-col gap-6">
            {/* LÍA card — dark navy with subtle border */}
            <div className="rounded-xl bg-[#0e0e28]/85 backdrop-blur-xl border border-white/[0.08] p-2 shadow-[0_8px_32px_rgba(0,0,0,0.5)] w-40 mt-6 ">
              <h3 className="text-[12px] font-extrabold tracking-[0.14em] text-[#a78bfa] mb-3">{liaLabel}</h3>
              <p className="text-[10px] leading-[1.6] text-white/80">{i18n.t('cada_persona_necesita_un_nivel_distinto__vqm3')}</p>
              <p className="text-[10px] leading-[1.6] text-[#a78bfa] font-semibold mt-3">{i18n.t('siempre_podras_cambiarlo_mas_adelante_j0x7')}</p>
            </div>

            {/* Nivel de presencia */}
            <div className="flex flex-col items-center mt-10">
              <h4 className="text-[10px] tracking-[0.22em] text-white/30 font-semibold text-center mb-4">{i18n.t('nivel_de_presencia_bxha')}</h4>
               <img src="/levels.png" alt={i18n.t('levels')} className="w-full mt-4" />
              <div className="w-full flex items-center justify-between px-1">
                <span className="text-[#5eead4] font-semibold text-xs">{i18n.t('suave_w1k2')}</span>
                <div className="flex-1 mx-3 h-px border-t border-dashed border-white/15" />
                <span className="text-[#fb923c] font-semibold text-xs">{i18n.t('exigente_32zz')}</span>
              </div>
            </div>
          </div>
        </div>

        {/* ===== MAIN CONTENT — pl-[540px] ===== */}
        <div className="flex-1 lg:pl-[540px] min-h-screen flex flex-col bg-[#020214] w-full">
          {/* Top bar */}
          <header className="h-[64px] w-[800px] flex items-center justify-between px-6 border-b  bg-[#08081e] sticky top-0 z-30 shrink-0">
            <button onClick={() => goTo(4)} className="flex items-center gap-2 text-white/70 hover:text-white text-sm font-medium transition-colors">
              <span className="w-8 h-8 rounded-full border border-white/10 bg-white/[0.04] flex items-center justify-center">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15,18 9,12 15,6" /></svg>
              </span>
              Volver
            </button>

            <div className="hidden md:flex items-center gap-2 bg-white/[0.06] border border-white/10 px-4 py-2 rounded-full">
              <svg className="w-4 h-4 text-white/60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
              <span className="text-sm font-medium text-white/80">{i18n.t('personalizacion_guiada')}</span>
            </div>

            <div className="flex items-center gap-2">
              <button className="w-9 h-9 rounded-full border border-white/10 bg-white/[0.04] flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[0.08] transition-colors">
                <span className="text-sm font-bold">?</span>
              </button>
              <button className="w-9 h-9 rounded-full border border-white/10 bg-white/[0.04] flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[0.08] transition-colors">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
              </button>
            </div>
          </header>

          {/* Mobile top bar */}
          <div className="lg:hidden flex items-center justify-between px-4 py-3 bg-[#07071e] border-b border-white/10">
            <div className="flex items-center gap-2">
              <img src="/focussia.png" alt={i18n.t('focusia_yg42')} className="w-6 h-6" />
              <span className="text-lg font-bold text-white">{i18n.t('focusia_yg42')}</span>
            </div>
            <div className="flex items-center gap-2 bg-white/5 px-3 py-1.5 rounded-full border border-white/10">
              <svg className="w-3.5 h-3.5 text-purple-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
              <span className="text-xs font-medium text-white/80">{i18n.t('personalizacion_guiada')}</span>
            </div>
          </div>

          <main className="flex-1 px-6 lg:px-10 py-8 lg:py-10 flex flex-col">
            {error && <div className="bg-red-500/10 border border-red-500/20 text-red-400 text-sm rounded-lg p-3 mb-6">{error}</div>}

            {/* Title */}
            <div className="mb-8 lg:mb-10 flex items-start gap-4">
              <span className="text-[36px] md:text-[42px] font-bold text-[#8b5cf6] leading-none -mt-8">1.</span>
              <div>
                <h1 className="text-[24px] lg:text-[33px] font-bold text-white tracking-tight leading-tight -mt-8">{i18n.t('intensidad_del_acompanamiento_9iyy')}</h1>
                <p className="text-[14px] lg:text-[13px] text-white/55 mt-2">{i18n.t('elige_que_tan_presente_quieres_que_este__x12r')}</p>
                <p className="text-[14px] lg:text-[13px] text-[#a78bfa] mt-0.5">{i18n.t('puedes_cambiar_esta_configuracion_cuando_epln')}</p>
              </div>
            </div>

            {/* Cards grid — exactly 3, matching mockup */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 lg:gap-6 flex-1">
              {/* SUAVE */}
              <button onClick={() => setConfigIntensity('suave')} className="group relative flex flex-col items-center text-left">
                <div className={`w-full rounded-xl p-[1px] transition-all duration-300 ${configIntensity === 'suave' ? 'bg-gradient-to-b from-[#14b8a6]/60 to-[#14b8a6]/20 shadow-[0_0_24px_rgba(20,184,166,0.25)]' : 'bg-white/[0.06] group-hover:bg-[#14b8a6]/30'}`}>
                  <div className={`w-full rounded-xl flex flex-col items-center text-center px-6 py-8 h-[350px] transition-colors ${configIntensity === 'suave' ? 'bg-[#061e2a]' : 'bg-[#0a1620] group-hover:bg-[#061e2a]/80'}`}>
                    {/* Icon circle */}
                    <div className="w-[88px] h-[88px] rounded-full bg-[#0f2e3a]  flex items-center justify-center mb-5 shadow-[0_0_20px_rgba(20,184,166,0.15)]">
                      <img src="/moon.png" alt={i18n.t('suave_w1k2')} className="w-[88px] h-[88px] " />
                    </div>
                    <h2 className="text-[18px] font-extrabold tracking-[0.08em] text-[#2dd4bf] mb-3">{i18n.t('suave_dwv6')}</h2>
                    <p className="text-[13px] leading-[1.6] text-white/70 flex-1">{i18n.t('focusia_interviene_solo_en_momentos_impo')}</p>
                    <div className="w-full mt-6 flex flex-col items-center gap-2">
                      <FrequencyBars variant="suave" />
                      <span className="text-xs font-medium text-[#2dd4bf]">{i18n.t('baja_frecuencia')}</span>
                    </div>
                  </div>
                </div>
                <div className={`mt-4 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${configIntensity === 'suave' ? 'border-[#2dd4bf] bg-[#2dd4bf]/20 shadow-[0_0_10px_rgba(45,212,191,0.5)]' : 'border-white/20 group-hover:border-[#2dd4bf]/50'}`}>
                  {configIntensity === 'suave' && <div className="w-2.5 h-2.5 rounded-full bg-[#2dd4bf]" />}
                </div>
              </button>

              {/* EQUILIBRADA — RECOMENDADO */}
              <button onClick={() => setConfigIntensity('equilibrada')} className="group relative flex flex-col items-center text-left -mt-2">
                {/* Badge */}
                <div className="absolute -top-3 left-1/2 -translate-x-1/2 z-20">
                  <div className="bg-gradient-to-r from-[#2563eb] to-[#7c3aed] text-white text-[10px] font-bold px-4 py-1.5 rounded-full flex items-center gap-1.5 shadow-[0_4px_20px_rgba(124,58,237,0.5)] border border-white/20 tracking-wider whitespace-nowrap">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="white"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" /></svg>
                    RECOMENDADO
                  </div>
                </div>
                <div className={`w-full rounded-xl p-[1px] mt-2 transition-all duration-300 ${configIntensity === 'equilibrada' ? 'bg-gradient-to-b from-[#6366f1] via-[#8b5cf6] to-[#7c3aed] shadow-[0_0_36px_rgba(124,58,237,0.45),0_0_60px_rgba(79,70,229,0.25)]' : 'bg-gradient-to-b from-[#6366f1]/50 to-[#7c3aed]/30 shadow-[0_0_24px_rgba(124,58,237,0.2)]'}`}>
                  <div className="w-full rounded-xl bg-[#0f0a1e] flex flex-col items-center text-center px-2 py-4 h-[350px] relative overflow-hidden">
                    <div className="absolute inset-0 bg-gradient-to-b from-[#7c3aed]/[0.08] via-transparent to-transparent pointer-events-none" />
                    <div className=" w-[88px] h-[88px] rounded-full  bg-[#1e1238]  flex items-center justify-center mb-5 relative z-10 shadow-[0_0_20px_rgba(139,92,246,0.25)]">
                      <img src="/balance.png" alt=""className="w-[88px] h-[88px] " />
                    </div>
                    <h2 className="text-[18px] font-extrabold tracking-[0.08em] text-[#a78bfa] mb-3 relative z-10">{i18n.t('equilibrada')}</h2>
                    <p className="text-[13px] leading-[1.6] text-white/70 flex-1 relative z-10">{i18n.t('focusia_acompana_mediante_recordatorios_')}</p>
                    <div className="w-full -mt-6 flex flex-col items-center gap-2 relative z-10">
                     <img src="/equilibrio-1.png" alt={i18n.t('suave_w1k2')} className="w-[150px] h-[40px] -mt-2 " />
                      <span className="text-xs font-medium text-[#a78bfa]">{i18n.t('frecuencia_media')}</span>
                    </div>
                  </div>
                </div>
                <div className={`mt-4 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${configIntensity === 'equilibrada' ? 'border-[#8b5cf6] bg-[#8b5cf6]/20 shadow-[0_0_10px_rgba(139,92,246,0.5)]' : 'border-[#8b5cf6]/40 group-hover:border-[#8b5cf6]'}`}>
                  {configIntensity === 'equilibrada' && <div className="w-2.5 h-2.5 rounded-full bg-[#8b5cf6]" />}
                </div>
              </button>

              {/* EXIGENTE */}
              <button onClick={() => setConfigIntensity('exigente')} className="group relative flex flex-col items-center text-left md:col-span-2 xl:col-span-1">
                <div className={`w-full rounded-xl p-[1px] transition-all duration-300 ${configIntensity === 'exigente' ? 'bg-gradient-to-b from-[#f97316]/60 to-[#ea580c]/20 shadow-[0_0_24px_rgba(249,115,22,0.3)]' : 'bg-white/[0.06] group-hover:bg-[#f97316]/30'}`}>
                  <div className={`w-full rounded-xl flex flex-col items-center text-center px-4 py-6 h-[350px] transition-colors ${configIntensity === 'exigente' ? 'bg-[#1a1208]' : 'bg-[#1a1208]/60 group-hover:bg-[#1a1208]'}`}>
                    <div className="w-[88px] h-[88px] rounded-full bg-[#2a1a08] border border-[#f97316]/30 flex items-center justify-center mb-5 shadow-[0_0_20px_rgba(249,115,22,0.15)] -mt-2">
                     <img src="/rocket.png" alt="" className="w-[88px] h-[88px]" />
                    </div>
                    <h2 className="text-[18px] font-extrabold tracking-[0.08em] text-[#fb923c] mb-3">{i18n.t('exigente_ywkk')}</h2>
                    <p className="text-[13px] leading-[1.6] text-white/70 flex-1 -mt-2">Focusia aumenta la frecuencia de las intervenciones y utiliza mensajes más directos para mantener el compromiso con los objetivos.</p>
                    <div className="w-full -mt-2 flex flex-col items-center gap-2">
                      <img src="/eficiente-1.png" alt={i18n.t('intenso')} className="w-[150px] h-[40px]" />
                      <span className="text-xs font-medium text-[#fb923c]">{i18n.t('alta_frecuencia')}</span>
                    </div>
                  </div>
                </div>
                <div className={`mt-4 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${configIntensity === 'exigente' ? 'border-[#f97316] bg-[#f97316]/20 shadow-[0_0_10px_rgba(249,115,22,0.5)]' : 'border-white/20 group-hover:border-[#f97316]/50'}`}>
                  {configIntensity === 'exigente' && <div className="w-2.5 h-2.5 rounded-full bg-[#f97316]" />}
                </div>
              </button>
            </div>

            {/* Bottom bar */}
            <div className="mt-8 lg:mt-10 flex flex-col lg:flex-row items-center justify-between gap-4 bg-[#0c0c24]  rounded-xl px-4 py-2 lg:px-3">
              <div className="flex items-center gap-4 w-30 lg:w-15 flex-1 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#1a1a35] flex items-center justify-center shrink-0">
                   <img src="/footer_image.png" alt="" />
                 </div>
                <span className="text-sm font-medium text-white/60 whitespace-nowrap">{i18n.t('paso_6_de_11')}</span>
                <div className="hidden sm:flex flex-1 max-w-[380px] items-center justify-between relative mx-2">
                  <div className="absolute left-0 right-0 top-1/2 h-[3px] bg-white/10 -translate-y-1/2 rounded-full" />
                  <div className="absolute left-0 top-1/2 h-[3px] bg-gradient-to-r from-[#2563eb] to-[#7c3aed] -translate-y-1/2 rounded-full" style={{ width: '45%' }} />
                  {Array.from({ length: 11 }, (_, i) => {
                    const n = i + 1;
                    const isCompleted = n < 6;
                    const isCurrent = n === 6;
                    return (
                      <button key={n} onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className={`relative z-10 w-6 h-6 rounded-full flex items-center justify-center shrink-0 border-2 cursor-pointer hover:scale-110 transition-transform ${isCompleted ? 'bg-[#7c3aed] border-[#7c3aed] text-white' : isCurrent ? 'bg-[#7c3aed] border-white shadow-[0_0_0_4px_rgba(124,58,237,0.35)] text-white' : 'bg-[#1e1e36] border-white/15 hover:border-white/40'}`}>
                        {isCompleted ? (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
                        ) : isCurrent ? (
                          <div className="w-2 h-2 bg-white rounded-full" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                {/* mobile stepper simplified */}
                <div className="flex sm:hidden flex-1 items-center justify-between relative mx-2">
                  <div className="absolute left-0 right-0 top-1/2 h-[2px] bg-white/10 -translate-y-1/2 rounded-full" />
                  <div className="absolute left-0 top-1/2 h-[2px] bg-gradient-to-r from-[#2563eb] to-[#7c3aed] -translate-y-1/2 rounded-full" style={{ width: '45%' }} />
                  {Array.from({ length: 6 }, (_, i) => {
                    const n = i + 1;
                    const isCurrent = n === 3;
                    const isCompleted = n < 3;
                    const paso = n + 3;
                    return <button key={n} onClick={() => goToPaso(paso)} title={`Ir al paso ${paso} de 11`} aria-label={`Ir al paso ${paso} de 11`} className={`relative z-10 w-4 h-4 rounded-full cursor-pointer hover:scale-125 transition-transform ${isCompleted || isCurrent ? 'bg-[#7c3aed]' : 'bg-white/10'} ${isCurrent ? 'ring-2 ring-white' : ''}`} />;
                  })}
                </div>
              </div>

              <button onClick={handleSaveIntensity} disabled={saving} className="w-full lg:w-auto bg-gradient-to-r from-[#1d4ed8] to-[#7c3aed] hover:from-[#1e40af] hover:to-[#6d28d9] text-white px-10 py-3.5 rounded-xl font-bold text-sm tracking-wider flex items-center justify-center gap-3 shadow-[0_8px_24px_rgba(124,58,237,0.4)] transition-all disabled:opacity-50 shrink-0">
                {saving ? 'Guardando...' : 'CONTINUAR'}
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12,5 19,12 12,19" /></svg>
              </button>
            </div>
          </main>
        </div>
      </div>
    );
  }

    // Screen 6: Customize Activations - polished 100% photo 6. PANTALLA SEIS
  if (screen === 6) {
    const avatarName6 = avatar?.name || profile?.avatar_name || 'Lía';
    const avatarDisplayName6 = avatarName6.toLowerCase() === 'lia' ? 'LÍA' : avatarName6.toUpperCase();
    const avatarImageMap6: Record<string, string> = {
      ashley: '/Avatars_ciber/Ashley.jpeg',
      conrad: '/Avatars_ciber/Conrad.jpeg',
      john: '/Avatars_ciber/John (2).jpeg',
      lia: '/Avatars_ciber/Lia (3).jpeg',
      monroe: '/Avatars_ciber/Monroe (2).jpeg',
      sophya: '/Avatars_ciber/Sophya (2).jpeg',
    };
    const avatarImg6 = avatarName6
      ? (avatarImageMap6[avatarName6.toLowerCase()] || AVATARS.find(a => a.name.toLowerCase() === avatarName6.toLowerCase())?.file || '/Avatars_ciber/Lia (3).jpeg')
      : '/Avatars_ciber/Lia (3).jpeg';

    const customizationSteps = [
      { num: 1, label: 'Intensidad del acompañamiento' },
      { num: 2, label: 'Tipo de activaciones' },
      { num: 3, label: 'Horarios permitidos' },
      { num: 4, label: 'Tono del avatar' },
    ];

    return (
      <div className="min-h-screen bg-[#0f0e2e] font-montserrat flex overflow-hidden">
        {/* LEFT SIDEBAR 280px #0c0b24 */}
        <aside className="hidden lg:flex w-[230px]  h-[200px] shrink-0 bg-[#0c0b24] flex-col border-r border-white/[0.06] z-30">
          <div className="px-7 pt-7 pb-6 flex items-center gap-3 border-b border-white/[0.06]">
            <img src="/focussia.png" alt={i18n.t('focusia_yg42')} className="w-9 h-9 object-contain" />
            <span className="text-[22px] font-bold tracking-tight text-white">{i18n.t('focusia_yg42')}</span>
          </div>
          <nav className="flex-1 px-5 pt-2 flex flex-col relative">
            <div className="absolute left-[45px] top-[20px] bottom-[20px] w-px h-50 bg-gradient-to-b from-[#7c3aed]/40 via-[#7c3aed]/15 to-white/[0.04] pointer-events-none" />
            {customizationSteps.map((step) => {
              const isActive = step.num === 2;
              const isCompleted = step.num < 2;
              return (
                <div key={step.num} className={`relative flex items-center gap-3.5 px-3 py-[11px] rounded-xl mb-1 transition-all ${isActive ? 'bg-white/[0.07] border border-[#6745CC]/30 shadow-sm' : 'border border-transparent'}`}>
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[12px] font-bold shrink-0 ${isCompleted ? 'bg-[#7c3aed] text-white shadow-md' : isActive ? 'bg-gradient-to-br from-[#5018B1] to-[#6366f1] text-white shadow-[0_0_0_3px_rgba(124,58,237,0.22)]' : 'bg-white/[0.06] border border-white/10 text-white/30'}`}>
                    {isCompleted ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20,6 9,17 4,12" /></svg>
                    ) : (
                      step.num
                    )}
                  </div>
                  <span className={`text-[13px] leading-tight font-medium ${isActive ? 'text-white' : isCompleted ? 'text-white/60' : 'text-white/35'}`}>
                    {step.label}
                  </span>
                </div>
              );
            })}
            <div className="mt-4 mx-1 bg-white/[0.04] border border-white/[0.06] rounded-xl p-4 flex gap-3">
              <div className="">
                <svg className="w-6 h-6 text-[#4020A0]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9,12 11,14 15,10" /></svg>
              </div>
              <p className="text-[11.5px] leading-[1.6] text-white/45 m-0">Los canales que elijas determinan cómo y cuándo Focusia puede ayudarte a mantener tu enfoque y avanzar hacia tus objetivos.</p>
            </div>
          </nav>
          <div className="px-5 pb-10 pt-2 mt-10">
            <div onClick={() => setHelpChatKey('activaciones')} title={i18n.t('abrir_chat_de_ayuda_con_ia')} className="flex items-center justify-between px-3 py-3 rounded-xl bg-white/[0.04] border border-white/[0.05] hover:bg-white/[0.06] transition-colors group cursor-pointer">
              <div className="flex items-center gap-3">
                <div className="">
                  <img src="/question.png" alt={i18n.t('help')} className="w-10 h-10 object-contain" />
                </div>
                <div className="flex flex-col ">
                  <span className="text-[13px] font-medium text-white/85 leading-none">{i18n.t('necesitas_ayuda')}</span>
                  <span className="text-[11px] text-white/35 leading-none mt-1">{i18n.t('te_explicamos_cada_opcion')}</span>
                </div>
              </div>
              <svg className="w-4 h-4 text-white/25 group-hover:text-white/50 transition-colors shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9,18 15,12 9,6" /></svg>
            </div>
          </div>
          <HelpChat
            open={helpChatKey === 'activaciones'}
            onClose={() => setHelpChatKey(null)}
            pasoLabel={HELP_CONTENT.activaciones.paso}
            titulo={HELP_CONTENT.activaciones.titulo}
            bienvenida={HELP_CONTENT.activaciones.bienvenida}
            contextoAyuda={HELP_CONTENT.activaciones.contexto}
          />
        </aside>

        {/* CENTRAL PHOTO PANEL 360px */}
        <div className="hidden lg:flex w-[230px] h-[700px] shrink-0  relative overflow-hidden flex-col">
          <img
            src={avatarImg6 || '/Avatars_ciber/Lia (3).jpeg'}
            alt={avatarDisplayName6}
            className="absolute inset-0 w-full h-full object-cover"
            style={{ objectPosition: 'center top' }}
            onError={(e) => { (e.target as HTMLImageElement).src = '/avartars/Lia.jpeg'; }}
          />
          <div className="absolute inset-0 pointer-events-none"  />
          <div className="absolute top-[12%] right-[14%] w-[2px] h-[2px] bg-white rounded-full shadow-[0_0_8px_1px_rgba(255,255,255,0.9)] opacity-80" />
          <div className="absolute top-[16%] right-[8%] w-[3px] h-[3px] bg-white rounded-full shadow-[0_0_10px_2px_rgba(255,255,255,0.9)] opacity-70" />
            <div className="relative z-10 mt-90 px-10  flex flex-col ">
            <div className="relative bg-[#03021D] w-45 h-40  -mt-20 rounded-md px-2 py-4 pt-2 pb-2 shadow-[0_12px_32px_rgba(155, 16, 219, 0.86)]">
              <div className="absolute -top-[7px] left-7 w-[14px] h-[14px] bg-[#03021D] rotate-45" />
              <div className="flex items-center gap-2 mb-2.5">
                <span className="text-[10px] font-extrabold tracking-[0.12em] text-[#4623C7]">{avatarDisplayName6}</span>
              </div>
              <p className="text-[13px] leading-[1.6] text-white font-medium">
                Así podré comunicarme contigo cuando lo necesites, de la forma que prefieras y en el momento adecuado
              </p>
            </div>
             
          </div>
        </div>

        {/* MAIN AREA */}
        <div className="flex-1 flex flex-col min-w-0  relative">
          {/* Mobile photo - visible only on mobile, hidden on desktop where central 360px panel is shown */}
         <div className="lg:hidden bg-[#020216] relative overflow-visible h-[360px] shrink-0">
  <img 
    src={avatarImg6 || '/Avatars_ciber/Lia (3).jpeg'}
    alt={avatarDisplayName6} 
    className="absolute inset-0 w-full h-full object-cover object-top" 
    onError={(e) => { (e.target as HTMLVideoElement).style.display = 'none'; }} 
  />
  <div className="absolute inset-0" style={{ background: 'linear-gradient(to top, #020216 0%, rgba(2,2,22,0.85) 35%, transparent 70%)' }} />
  
  <div className="absolute bottom-0 left-0 right-0 p-4 flex flex-col gap-3 z-10">
    {/* Tarjeta de diálogo */}
    <div className="bg-white rounded-2xl p-4 shadow-xl relative">
      <div className="absolute -top-2 left-6 w-3 h-3 bg-white rotate-45" />
      <h3 className="text-[#7c3aed] font-bold text-sm tracking-wider mb-1">
        {avatarDisplayName6 || 'LÍA'}
      </h3>
      <p className="text-[12px] leading-relaxed text-[#1e1b3a]">
        Así podré comunicarme contigo <span className="text-[#7c3aed] font-semibold">{i18n.t('de_la_forma_que_prefieras')}</span> y en el momento adecuado.
      </p>
    </div>
    
  </div>
</div>
          <header className="flex items-center justify-between px-4 lg:px-8 py-4 lg:py-5   bg-[#0f0e2e]/80 backdrop-blur-md sticky top-0 z-20 gap-3 -mt-8">
            <button onClick={() => goTo(5)} className="flex items-center gap-2 text-white/55 hover:text-white text-[13px] lg:text-sm font-medium transition-colors shrink-0 ">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15,18 9,12 15,6" /></svg>
              <span className="hidden sm:inline">{i18n.t('volver_mkhq')}</span>
            </button>
            <div className="flex items-center gap-2 bg-[#1a1a2e] border border-white/[0.08] px-4 py-1.5 rounded-full shadow-sm shrink-0">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
              <span className="text-xs font-semibold text-white/85 tracking-wide whitespace-nowrap">{i18n.t('personalizacion_guiada')}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button className="w-8 h-8 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center text-white/40 hover:text-white/70 hover:bg-white/[0.08] transition-colors">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
              </button>
              <button className="w-8 h-8 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center text-white/40 hover:text-white/70 hover:bg-white/[0.08] transition-colors">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
              </button>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto">
            <div className="flex flex-col xl:flex-row gap-6 xl:gap-6 p-4 lg:p-8 pb-0">
              <div className="flex-1 min-w-0">
                <h1 className="text-[26px] lg:text-[28px] font-bold tracking-tight text-white leading-tight mb-2">
                  <span className="text-[#8b5cf6] mr-2">2.</span>Tipo de activaciones
                </h1>
                <p className="text-[13.5px] leading-relaxed text-white/45 mb-6">{i18n.t('elige_de_que_forma_quieres_que_focusia_t')}</p>

                {error && <div className="bg-red-500/10 border border-red-500/20 text-red-300 text-[13px] rounded-xl px-4 py-3 mb-5">{error}</div>}

                <div className="space-y-3">
                  <div onClick={() => setConfigApp(!configApp)} className={`group flex items-center gap-4 px-5 py-4 rounded-2xl border cursor-pointer transition-all ${configApp ? 'bg-white/[0.06] border-[#8b5cf6]/25 shadow-[0_2px_12px_rgba(139,92,246,0.08)]' : 'bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.05] hover:border-white/10'}`}>
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#7c3aed]/20 to-[#6366f1]/20 border border-[#7c3aed]/15 flex items-center justify-center shrink-0">
                      <img src="/panel.png" alt="" className="w-12 h-12 object-contain" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-[13.5px] font-semibold text-white leading-tight">{i18n.t('notificaciones_dentro_de_la_aplicacion')}</h3>
                      <p className="text-[12px] text-white/40 leading-relaxed mt-0.5">{i18n.t('mensajes_visibles_unicamente_dentro_de_f')}</p>
                    </div>
                    <div className="flex flex-col items-center gap-1 shrink-0 ml-2">
                      <button onClick={(e) => { e.stopPropagation(); setConfigApp(!configApp); }} className={`relative w-[46px] h-[26px] rounded-full transition-colors duration-200 ${configApp ? 'bg-gradient-to-r from-[#7c3aed] to-[#6366f1]' : 'bg-white/15'}`}>
                        <span className={`absolute top-[3px] w-[20px] h-[20px] rounded-full bg-white shadow-md transition-all duration-200 ${configApp ? 'left-[23px]' : 'left-[3px]'}`} />
                      </button>
                      <span className={`text-[11px] font-medium ${configApp ? 'text-[#c4b5fd]' : 'text-white/25'}`}>{configApp ? 'Activado' : 'Desactivado'}</span>
                    </div>
                  </div>

                  <div onClick={() => setConfigPush(!configPush)} className={`group flex items-center gap-4 px-5 py-4 rounded-2xl border cursor-pointer transition-all ${configPush ? 'bg-white/[0.06] border-[#3b82f6]/20' : 'bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.05] hover:border-white/10'}`}>
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#3b82f6]/20 to-[#06b6d4]/20 border border-[#3b82f6]/15 flex items-center justify-center shrink-0">
                      <img src="/ring-1.png" alt="" className="w-16 h-12 object-contain" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-[13.5px] font-semibold text-white leading-tight">{i18n.t('notificaciones_push')}</h3>
                      <p className="text-[12px] text-white/40 leading-relaxed mt-0.5">{i18n.t('avisos_enviados_directamente_a_tu_dispos')}</p>
                    </div>
                    <div className="flex flex-col items-center gap-1.5 shrink-0 ml-2">
                      <select value="Intensidad moderada" onChange={() => {}} onClick={(e) => e.stopPropagation()} className="bg-[#1D032E] border border-white/10 text-white/80 text-[12px] font-medium rounded-full px-3.5 py-1.5 outline-none focus:border-[#7c3aed]/40 cursor-pointer">
                        <option>{i18n.t('intensidad_moderada')}</option>
                        <option>{i18n.t('solo_urgentes')}</option>
                        <option>{i18n.t('maxima_intensidad')}</option>
                      </select>
                      <button onClick={(e) => { e.stopPropagation(); setConfigPush(!configPush); }} className={`relative w-[46px] h-[26px] rounded-full transition-colors duration-200 ${configPush ? 'bg-gradient-to-r from-[#3b82f6] to-[#06b6d4]' : 'bg-white/15'}`}>
                        <span className={`absolute top-[3px] w-[20px] h-[20px] rounded-full bg-white shadow-md transition-all duration-200 ${configPush ? 'left-[23px]' : 'left-[3px]'}`} />
                      </button>
                      <span className={`text-[11px] font-medium ${configPush ? 'text-[#93c5fd]' : 'text-white/25'}`}>{configPush ? 'Activado' : 'Desactivado'}</span>
                    </div>
                  </div>

                  <div onClick={() => setConfigWhatsapp(!configWhatsapp)} className={`group flex items-center gap-4 px-5 py-4 rounded-2xl border cursor-pointer transition-all ${configWhatsapp ? 'bg-white/[0.06] border-[#22c55e]/20' : 'bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.05] hover:border-white/10'}`}>
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#22c55e]/20 to-[#16a34a]/20 border border-[#22c55e]/15 flex items-center justify-center shrink-0">
                      <img src="/whatsapp-1.png" alt="" className="w-16 h-12 object-contain" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-[13.5px] font-semibold text-white leading-tight">{i18n.t('mensajes_tipo_whatsapp')}</h3>
                      <p className="text-[12px] text-white/40 leading-relaxed mt-0.5">{i18n.t('mensajes_con_formato_conversacional_para')}</p>
                    </div>
                    <div className="flex flex-col items-center gap-1 shrink-0 ml-2">
                      <button onClick={(e) => { e.stopPropagation(); setConfigWhatsapp(!configWhatsapp); }} className={`relative w-[46px] h-[26px] rounded-full transition-colors duration-200 ${configWhatsapp ? 'bg-gradient-to-r from-[#22c55e] to-[#16a34a]' : 'bg-white/15'}`}>
                        <span className={`absolute top-[3px] w-[20px] h-[20px] rounded-full bg-white shadow-md transition-all duration-200 ${configWhatsapp ? 'left-[23px]' : 'left-[3px]'}`} />
                      </button>
                      <span className={`text-[11px] font-medium ${configWhatsapp ? 'text-[#86efac]' : 'text-white/25'}`}>{configWhatsapp ? 'Activado' : 'Desactivado'}</span>
                    </div>
                  </div>

                  <div onClick={() => setConfigCalls(!configCalls)} className={`group flex items-center gap-4 px-5 py-4 rounded-2xl border cursor-pointer transition-all ${configCalls ? 'bg-white/[0.06] border-[#f97316]/20' : 'bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.05] hover:border-white/10'}`}>
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#f97316]/20 to-[#ea580c]/20 border border-[#f97316]/15 flex items-center justify-center shrink-0">
                      <img src="/phone-1.png" alt="" className="w-16 h-12 object-contain" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-[13.5px] font-semibold text-white leading-tight">{i18n.t('llamadas_simuladas')}</h3>
                      <p className="text-[12px] text-white/40 leading-relaxed mt-0.5">{i18n.t('activaciones_de_alta_prioridad_para_situ')}</p>
                    </div>
                    <div className="flex flex-col items-center gap-1 shrink-0 ml-2">
                      <button onClick={(e) => { e.stopPropagation(); setConfigCalls(!configCalls); }} className={`relative w-[46px] h-[26px] rounded-full transition-colors duration-200 ${configCalls ? 'bg-gradient-to-r from-[#f97316] to-[#ea580c]' : 'bg-white/15'}`}>
                        <span className={`absolute top-[3px] w-[20px] h-[20px] rounded-full bg-white shadow-md transition-all duration-200 ${configCalls ? 'left-[23px]' : 'left-[3px]'}`} />
                      </button>
                      <span className={`text-[11px] font-medium ${configCalls ? 'text-[#fdba74]' : 'text-white/25'}`}>{configCalls ? 'Activado' : 'Desactivado'}</span>
                    </div>
                  </div>
                </div>
              </div>

              <aside className=" w-[200px] h-[400px] mt-8">
                <div className="relative bg-white/[0.04] border border-white/[0.06] rounded-2xl p-6 pt-7 overflow-hidden">
                  <div className="absolute top-0 right-0 w-[56px] h-[56px] overflow-hidden pointer-events-none">
                    <div className="">
                      <img src="/starGreen-1.png" alt="" className='w-8 h-11 ml-4' />
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 mb-5">
                   
                    <span className="text-[10px] font-bold tracking-[0.12em] text-[#86efac]">{i18n.t('configuracion_recomendada')}</span>
                  </div>
                  <div className="space-y-4">
                    <div className="flex items-start gap-3">
                      <div className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${configApp ? 'bg-[#572EC7F5]/20 text-[#AE7BDF]' : 'bg-[#974ADE] text-white/20'}`}>
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d={configApp ? "M5 13l4 4L19 7" : "M5 12h14"} /></svg>
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-white/85 leading-tight">{i18n.t('notificaciones_en_app')}</div>
                        <div className={`text-[11px] mt-0.5 ${configApp ? 'text-[#86efac]' : 'text-white/25'}`}>{configApp ? 'Activadas' : 'Desactivadas'}</div>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="w-4 h-4 rounded-full bg-[#7622C5]/20 text-[#4ade80] flex items-center justify-center shrink-0 mt-0.5">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-white/85 leading-tight">{i18n.t('notificaciones_push')}</div>
                        <div className="text-[11px] text-[#86efac] mt-0.5">{i18n.t('intensidad_moderada')}</div>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${configWhatsapp ? 'bg-[#7622C5]/20 text-[#AE7BDF]' : 'bg-white/10 text-white/20'}`}>
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d={configWhatsapp ? "M5 13l4 4L19 7" : "M5 12h14"} /></svg>
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-white/85 leading-tight">{i18n.t('mensajes_whatsapp')}</div>
                        <div className={`text-[11px] mt-0.5 ${configWhatsapp ? 'text-[#86efac]' : 'text-white/25'}`}>{configWhatsapp ? 'En momentos clave' : 'Desactivados'}</div>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${configCalls ? 'bg-[#22B2C5]/20 text-[#1DBBE2]' : 'bg-white/10 text-white/20'}`}>
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d={configCalls ? "M5 13l4 4L19 7" : "M5 12h14"} /></svg>
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-white/85 leading-tight">{i18n.t('llamadas_simuladas')}</div>
                        <div className={`text-[11px] mt-0.5 ${configCalls ? 'text-[#86efac]' : 'text-white/25'}`}>{configCalls ? 'Activadas' : 'Desactivadas'}</div>
                      </div>
                    </div>
                  </div>
                  <div className="mt-5 pt-2 border-t border-white/[0.06] flex gap-2 ">
                    <img src="/bomb2.png" alt="" className='w-9 h-9 -ml-4' /><p className="text-[11px] leading-[1.5] text-white/35">{i18n.t('esta_configuracion_te_ayudara_a_mantener')}</p>
                  </div>
                </div>
              </aside>
            </div>

            <div className="mt-1 mx-4 lg:mx-8 mb-6 flex flex-col lg:flex-row items-stretch lg:items-center gap-4 ">
              <div className="flex-1 flex items-center gap-3 bg-[#1a1033]/70 lg:bg-[#0c0b24]/70 border border-white/[0.06] rounded-md lg:rounded-md px-4 py-3 backdrop-blur-sm">
                <div className="w-9 h-9 rounded-xl bg-[#1a1a2e] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                  <img src="/footer_image.png" alt="" className="w-full h-full object-cover" onError={(e) => { (e.target as HTMLVideoElement).style.display = 'none'; }} />
                </div>
                <span className="text-xs font-semibold text-white/70 whitespace-nowrap">{i18n.t('paso_7_de_11')}</span>
                <div className="flex-1 flex items-center">
                  <div className="relative flex items-center justify-between w-full max-w-[280px] mx-2">
                    <div className="absolute left-0 right-0 top-1/2 h-px bg-white/10 -translate-y-1/2"></div>
                    <div className="relative flex items-center gap-1.5">
                      {Array.from({ length: 11 }, (_, i) => {
                    const n = i + 1;
                    const isCompleted = n < 7;
                    const isCurrent = n === 7;
                    return (
                            <div
                              key={n}
                              className={`relative z-10 w-5 h-5 lg:w-6 lg:h-6 rounded-full flex items-center justify-center shrink-0 ${
                                isCompleted
                                  ? 'bg-gradient-to-br from-blue-600 to-purple-600 text-white shadow-sm'
                                  : isCurrent
                                  ? 'bg-gradient-to-br from-blue-600 via-indigo-500 to-purple-600 text-white shadow-[0_0_0_3px_rgba(168,85,247,0.25)] ring-2 ring-white/90'
                                  : 'bg-white/15 border border-white/10'
                              }`}
                            >
                              {isCompleted ? (
                                <svg width="10" height="10" fill="none" viewBox="0 0 24 24" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
                              ) : isCurrent ? (
                                <div className="w-1.5 h-1.5 bg-white rounded-full" />
                              ) : null}
                            </div>
                          );
                  })}
                    </div>
                  </div>
                </div>
              </div>
              <button onClick={handleSaveActivations} disabled={saving} className="w-full lg:w-[260px] h-[48px] rounded-xl bg-gradient-to-r from-[#2563eb] to-[#7c3aed] hover:from-[#1d4ed8] hover:to-[#6d28d9] text-white font-bold text-[13px] tracking-[0.08em] flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(37,99,235,0.35)] hover:shadow-[0_10px_28px_rgba(124,58,237,0.4)] transition-all disabled:opacity-50 shrink-0">
                {saving ? 'Guardando...' : 'CONTINUAR'}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12,5 19,12 12,19" /></svg>
              </button>
            </div>
          </div>
        </div>

      </div>
    );
  }

  // Screen 7: Customize Schedule — polished pixel-perfect (photo: 3. Horarios permitidos, 360px central, Lia calendar, 4 cards, Paso 8 de 11)
  if (screen === 7) {
    const avatarName7 = avatar?.name || profile?.avatar_name || 'Lía';
    const avatarDisplayName7 = avatarName7.toLowerCase() === 'lia' ? 'LÍA' : avatarName7.toUpperCase();
    const avatarLavandaMap7: Record<string, string> = {
      ashley: '/Avatar_Schedule/Ashley.jpeg',
      conrad: '/Avatar_Schedule/Conrad.jpeg',
      john: '/Avatar_Schedule/john.jpeg',
      lia: '/Avatar_Schedule/Lia (1).jpeg',
      monroe: '/Avatar_Schedule/Monroe.jpeg',
      sophya: '/Avatar_Schedule/Sophya.jpeg',
    };
    const avatarLavandaImg7 = avatarName7
      ? (avatarLavandaMap7[avatarName7.toLowerCase()] || AVATARS.find(a => a.name.toLowerCase() === avatarName7.toLowerCase())?.file || '/Avatar_Schedule/Lia (1).jpeg')
      : '/Avatar_Schedule/Lia (1).jpeg';

       const customizationSteps = [
      { num: 1, label: 'Intensidad del acompañamiento' },
      { num: 2, label: 'Tipo de activaciones' },
      { num: 3, label: 'Horarios permitidos' },
      { num: 4, label: 'Tono del avatar' },
    ];

    const scheduleCards = [
      {
        value: 'todo_el_dia',
        label: 'Todo el día',
        desc: 'Puedo acompañarte en cualquier momento del día.',
        imgSrc: '/sunBlue.png',
      },
      {
        value: 'horario_laboral',
        label: 'Solo horario laboral',
        desc: 'Activaciones solo durante tu jornada de trabajo.',
        imgSrc: '/corporative.png',
      },
      {
        value: 'manana_tarde',
        label: 'Mañana y tarde',
        desc: 'Te acompaño en las franjas más productivas del día.',
        recommended: true,
        imgSrc: '/sunRelax.png',
      },
      {
        value: 'personalizado',
        label: 'Horario personalizado',
        desc: 'Elige los bloques de tiempo en los que deseas recibir activaciones.',
        imgSrc: '/clockBlue.png',
      },
    ];

    // Panel derecho "CONFIGURACIÓN RECOMENDADA" (mockup 7): icono circular
    // centrado, título morado, descripción y caja de franjas sugeridas.
    const scheduleDetail: Record<string, {
      titulo: string;
      desc: string;
      icono: React.ReactNode;
      franjas: { icono: React.ReactNode; label: string; hora: string; horaClass?: string }[];
    }> = {
      manana_tarde: {
        titulo: 'Mañana y tarde',
        desc: 'Es el equilibrio ideal para mantenerte enfocado sin interrumpir tus momentos personales importantes.',
        icono: (
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v8" /><path d="m4.93 10.93 1.41 1.41" /><path d="M2 18h2" /><path d="M20 18h2" /><path d="m19.07 10.93-1.41 1.41" /><path d="M22 22H2" /><path d="m8 6 4-4 4 4" /><path d="M16 18a4 4 0 0 0-8 0" /></svg>
        ),
        franjas: [
          {
            icono:<img src="sunYellow.png" alt="Mañana" className="w-6 h-6 object-contain shrink-0" /> ,
            label: 'Mañana',
            hora: '08:00 – 12:30',
            horaClass: 'text-[#fbbf24]',
          },
          {
            icono: <img src="sunAfter.png" alt="Tarde" className="w-6 h-6 object-contain shrink-0" />,
            label: 'Tarde',
            hora: '14:30 – 20:30',
            horaClass: 'text-[#fb923c]',
          },
        ],
      },
      todo_el_dia: {
        titulo: 'Todo el día',
        desc: 'Cobertura máxima durante tu jornada activa. Focusia evita la madrugada para proteger tu descanso.',
        icono: (
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#7dd3fc" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" /></svg>
        ),
        franjas: [
          {
            icono: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>,
            label: 'Jornada activa',
            hora: '07:00 – 22:00',
          },
          {
            icono: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>,
            label: 'Descanso',
            hora: '22:00 – 07:00',
          },
        ],
      },
      horario_laboral: {
        titulo: 'Solo horario laboral',
        desc: 'Ideal si quieres separar trabajo y vida personal. Fuera del horario laboral no recibirás activaciones.',
        icono: (
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#34d399" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" /></svg>
        ),
        franjas: [
          {
            icono: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" /></svg>,
            label: 'Laboral',
            hora: '09:00 – 18:00',
          },
          {
            icono: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>,
            label: 'Fin de semana',
            hora: 'Sin activaciones',
            horaClass: 'text-white/50',
          },
        ],
      },
      personalizado: {
        titulo: 'Horario personalizado',
        desc: 'Tú tienes el control total. Focusia solo intervendrá dentro del bloque que definas.',
        icono: (
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
        ),
        franjas: [
          {
            icono: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>,
            label: 'Tu bloque',
            hora: `${configScheduleStart || '07:00'} – ${configScheduleEnd || '15:00'}`,
          },
        ],
      },
    };
    const detail = scheduleDetail[configSchedule] || scheduleDetail['manana_tarde'];

    return (
      <div className="min-h-screen bg-[#0f0e2e] font-montserrat flex overflow-hidden">
        <style>{` 
          .s7-scrollbar::-webkit-scrollbar { width: 4px; height: 4px; }
          .s7-scrollbar::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 999px; }
          @media (max-width: 1023px) {
            .s7-main-pad { padding-bottom: 88px; }
          }
        `}</style>

        {/* LEFT SIDEBAR 264px — steps + LÍA speech + Tú tienes el control + help */}
        <aside className="hidden lg:flex w-[230px]  h-[200px] shrink-0 bg-[#0c0b24] flex-col border-r border-white/[0.06] z-30">
          <div className="px-7 pt-7 pb-6 flex items-center gap-3">
            <img src="/focussia.png" alt={i18n.t('focusia_yg42')} className="w-9 h-9 object-contain" />
            <span className="text-[22px] font-bold tracking-tight text-white">{i18n.t('focusia_yg42')}</span>
          </div>
          <nav className="flex-1 px-5 pt-2 flex flex-col relative">
            <div className="absolute left-[45px] top-[20px] bottom-[20px] w-px h-50 bg-gradient-to-b from-[#7c3aed]/40 via-[#7c3aed]/15 to-white/[0.04] pointer-events-none" />
            {customizationSteps.map((step) => {
              const isActive = step.num === 3;
              const isCompleted = step.num < 3;
              return (
                <div key={step.num} className={`relative flex items-center gap-3.5 px-3 py-[11px] rounded-xl mb-1 transition-all ${isActive ? 'bg-white/[0.07] border border-[#6745CC]/30 shadow-sm' : 'border border-transparent'}`}>
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[12px] font-bold shrink-0 ${isCompleted ? 'bg-[#7c3aed] text-white shadow-md' : isActive ? 'bg-gradient-to-br from-[#5018B1] to-[#6366f1] text-white shadow-[0_0_0_3px_rgba(124,58,237,0.22)]' : 'bg-white/[0.06] border border-white/10 text-white/30'}`}>
                    {isCompleted ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20,6 9,17 4,12" /></svg>
                    ) : (
                      step.num
                    )}
                  </div>
                  <span className={`text-[13px] leading-tight font-medium ${isActive ? 'text-white' : isCompleted ? 'text-white/60' : 'text-white/35'}`}>
                    {step.label}
                  </span>
                </div>
              );
            })}
            
          </nav>
          <div className="px-5 pb-10 pt-2 mt-auto">
            <div onClick={() => setHelpChatKey('horarios')} title={i18n.t('abrir_chat_de_ayuda_con_ia')} className="flex items-center justify-between px-3 py-3 rounded-xl bg-white/[0.04] border border-white/[0.05] hover:bg-white/[0.06] transition-colors group cursor-pointer">
              <div className="flex items-center gap-3">
                <div className="">
                  <img src="/question.png" alt={i18n.t('help')} className="w-10 h-10 object-contain" />
                </div>
                <div className="flex flex-col ">
                  <span className="text-[13px] font-medium text-white/85 leading-none">{i18n.t('necesitas_ayuda')}</span>
                  <span className="text-[11px] text-white/35 leading-none mt-1">{i18n.t('te_explicamos_cada_opcion')}</span>
                </div>
              </div>
              <svg className="w-4 h-4 text-white/25 group-hover:text-white/50 transition-colors shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9,18 15,12 9,6" /></svg>
            </div>
          </div>
          <HelpChat
            open={helpChatKey === 'horarios'}
            onClose={() => setHelpChatKey(null)}
            pasoLabel={HELP_CONTENT.horarios.paso}
            titulo={HELP_CONTENT.horarios.titulo}
            bienvenida={HELP_CONTENT.horarios.bienvenida}
            contextoAyuda={HELP_CONTENT.horarios.contexto}
          />
        </aside>

        {/* CENTRAL PHOTO PANEL 360px — avatar_lavanda, spech bubble lower third, purple calendar/clock icon bottom center */}
        <div className="hidden lg:flex w-[250px] shrink-0 relative overflow-hidden flex-col bg-[#08071f]">
          <img
            src={avatarLavandaImg7}
            alt={avatarDisplayName7}
            className="absolute inset-0 w-full h-full object-cover"
            style={{ objectPosition: 'center top' }}
            onError={(e) => { (e.target as HTMLImageElement).src = '/Avatar_Schedule/Lia (1).jpeg'; }}
          />
          <div className="absolute inset-0 pointer-events-none" style={{ background: 'linear-gradient(to top, #0c0b24 0%, rgba(12,11,36,0.92) 18%, rgba(12,11,36,0.55) 32%, rgba(12,11,36,0.15) 52%, transparent 68%)' }} />
          <div className="absolute top-[10%] right-[14%] w-[2px] h-[2px] bg-white rounded-full shadow-[0_0_8px_1px_rgba(255,255,255,0.9)] opacity-80" />
          <div className="absolute top-[13%] right-[9%] w-[3px] h-[3px] bg-white rounded-full shadow-[0_0_10px_2px_rgba(255,255,255,0.9)] opacity-70" />
          <div className="absolute top-[9%] left-[14%] w-[2px] h-[2px] bg-white rounded-full shadow-[0_0_8px_1px_rgba(255,255,255,0.8)] opacity-60" />

          {/* Speech bubble at lower third */}
          <div className="relative z-10 mt-80 mx-5 mb-[88px] flex flex-col">
            <div className="relative bg-[#1e1b3a] rounded-xl px-5 py-5 shadow-[0_12px_32px_rgba(0, 0, 0, 0.32)]">
              <div className="absolute -top-[7px] left-7 w-[14px] h-[14px] bg-[#1e1b3a] rotate-45" />
              <p className="text-[10px] font-extrabold tracking-[0.13em] text-[#7c3aed] mb-2">{avatarDisplayName7}</p>
              <p className="text-[13px] leading-[1.6] text-white">Establecer límites <span className="text-white ">{i18n.t('tambien_es_parte_del_equilibrio')}</span></p>
              <p className="text-[11.5px] leading-[1.55] text-white mt-2">{i18n.t('cuando_tu_defines_tus_horarios_focusia_r')}</p>
            </div>
          </div>

          
          
        </div>

        {/* MAIN COLUMN */}
        <div className="flex-1 flex flex-col min-w-0 bg-[#0f0e2e] relative">
          {/* Top nav — single header */}
          <header className="flex items-center justify-between px-4 lg:px-8 py-4 lg:py-5 bg-[#0f0e2e]/80 backdrop-blur-md sticky top-0 z-20 gap-3 border-b border-white/[0.06] lg:border-transparent">
            <button onClick={() => goTo(6)} className="flex items-center gap-2 text-white/60 hover:text-white text-[13px] lg:text-sm font-medium transition-colors shrink-0">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15,18 9,12 15,6"/></svg>
              <span>{i18n.t('volver_mkhq')}</span>
            </button>
            <div className="flex items-center gap-2 bg-[#1a1a2e] border border-white/[0.08] px-4 py-1.5 rounded-full shadow-sm shrink-0">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
              <span className="text-xs font-semibold text-white/85 tracking-wide whitespace-nowrap">{i18n.t('personalizacion_guiada')}</span>
            </div>
            <div className="hidden lg:flex items-center gap-2 shrink-0">
              <div className="w-8 h-8 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center text-white/40">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
              </div>
            </div>
            <div className="lg:hidden w-8" />
          </header>

          {/* Mobile photo — visible only on mobile */}
          <div className="lg:hidden bg-[#020216] relative overflow-hidden h-[360px] shrink-0">
            <img
              src={avatarLavandaImg7}
              alt={avatarDisplayName7}
              className="absolute inset-0 w-full h-full object-cover object-top"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
            />
            <div className="absolute inset-0" style={{ background: 'linear-gradient(to top, #020216 0%, rgba(2,2,22,0.85) 35%, transparent 70%)' }} />
            <div className="absolute bottom-0 left-0 right-0 p-4 flex flex-col gap-3 z-10">
              <div className="bg-[#1e1b3a] rounded-2xl p-4 shadow-xl relative">
                <div className="absolute -top-2 left-6 w-3 h-3 bg-[#1e1b3a] rotate-45" />
                <h3 className="text-[#7c3aed] font-bold text-sm tracking-wider mb-1">{avatarDisplayName7 || 'LÍA'}</h3>
                <p className="text-[12px] leading-relaxed text-white">Establecer límites <span className="text-white font-semibold">{i18n.t('tambien_es_parte_del_equilibrio')}</span></p>
              </div>
              <div className="flex justify-center">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#7c3aed] to-[#6366f1] flex items-center justify-center shadow-[0_6px_16px_rgba(124,58,237,0.4)] border border-white/20">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><circle cx="12" cy="15" r="3.2"/><polyline points="12 15 12 12.7 13.6 13.9"/></svg>
                </div>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto s7-scrollbar s7-main-pad">
            <div className="flex flex-col xl:flex-row gap-6 xl:gap-6 p-4 lg:p-8 pb-0">
              {/* Main content — 4 cards */}
              <div className="flex-1 min-w-0">
                <h1 className="text-[26px] lg:text-[28px] font-bold tracking-tight text-white leading-tight mb-2 -mt-8">
                  <span className="text-[#8b5cf6] mr-2">3.</span>Horarios permitidos
                </h1>
                <p className="text-[13.5px] leading-relaxed text-white/45 mb-6">Define en qué horarios Focusia puede acompañarte.<br /><span className="text-[#a78bfa]">Fuera de estos horarios, el sistema no enviará activaciones.</span></p>

                {error && <div className="bg-red-500/10 border border-red-500/20 text-red-300 text-[13px] rounded-xl px-4 py-3 mb-5">{error}</div>}

                <div className="space-y-3">
                  {scheduleCards.map((opt) => {
                    const isSelected = configSchedule === opt.value;
                    return (
                      <button
                        key={opt.value}
                        onClick={() => setConfigSchedule(opt.value)}
                        className={`w-full text-left flex items-center gap-4 px-5 py-4 rounded-2xl border transition-all relative overflow-hidden ${
                          isSelected
                            ? 'bg-white/[0.06] border-[#8b5cf6]/40 shadow-[0_2px_16px_rgba(139,92,246,0.15)]'
                            : 'bg-white/[0.03] border-white/[0.08] hover:bg-white/[0.05] hover:border-white/10'
                        }`}
                      >
                        <div className="  flex items-center justify-center shrink-0 overflow-hidden">
                          <img src={opt.imgSrc} alt={opt.label} className="w-10 h-12 object-contain" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="text-[13.5px] font-semibold text-white leading-tight">{opt.label}</h3>
                          <p className="text-[12px] text-white/60 leading-relaxed mt-0.5">{opt.desc}</p>
                          {opt.recommended && (
                            <div className="flex justify-end mt-1.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[#8b5cf6]/50 bg-[#8b5cf6]/15 text-[#c4b5fd] text-[9.5px] font-bold tracking-wide whitespace-nowrap">
                                <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><polygon points="12,2 15,9 22,9.5 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9.5 9,9" /></svg>
                                RECOMENDADO
                              </span>
                            </div>
                          )}
                        </div>
                        <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${isSelected ? 'bg-[#8b5cf6]/20 border-[#8b5cf6]' : 'bg-white/10 border-white/20'}`}>
                          {isSelected && <div className="w-2.5 h-2.5 rounded-full bg-[#8b5cf6]" />}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {configSchedule === 'personalizado' && (
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white/[0.04] border border-white/[0.06] rounded-2xl p-5">
                    <div>
                      <label className="block text-xs font-semibold tracking-wide text-white/60 mb-2">{i18n.t('desde_06mx')}</label>
                      <input
                        type="time"
                        value={configScheduleStart}
                        onChange={e => setConfigScheduleStart(e.target.value)}
                        className="w-full px-4 py-2.5 bg-[#0c0b24] border border-white/10 rounded-xl text-sm text-white focus:outline-none focus:border-[#7c3aed]/50 focus:ring-2 focus:ring-[#7c3aed]/20 transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold tracking-wide text-white/60 mb-2">{i18n.t('hasta_jgj8')}</label>
                      <input
                        type="time"
                        value={configScheduleEnd}
                        onChange={e => setConfigScheduleEnd(e.target.value)}
                        className="w-full px-4 py-2.5 bg-[#0c0b24] border border-white/10 rounded-xl text-sm text-white focus:outline-none focus:border-[#7c3aed]/50 focus:ring-2 focus:ring-[#7c3aed]/20 transition-all"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* RIGHT PANEL 200px — detalle dinámico según tab seleccionado (mockup 7) */}
              <aside className="w-[230px] shrink-0 -mt-8">
                <div key={configSchedule} className="relative bg-white/[0.04] border border-white/[0.06] rounded-xl p-6 overflow-hidden transition-all duration-300">
                  <div className="flex items-start justify-between mb-5">
                    <p className="text-[11px] font-bold tracking-[0.14em] text-white leading-snug pr-2">CONFIGURACIÓN<br />RECOMENDADA</p>
                      <img src="member.png" alt="Recomendado" className="w-10 h-20 object-contain shrink-0 -mt-10" />
                  </div>
                  <div className="flex flex-col items-center text-center">
                    <img src="sunWhite.png" alt="" className="w-20 h-16 object-contain shrink-0" />
                    <p className="text-[15px] font-bold text-[#a78bfa] leading-tight">{detail.titulo}</p>
                    <p className="text-[11.5px] leading-[1.55] text-white/65 mt-2">{detail.desc}</p>
                  </div>

                  <div className="mt-4 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
                    <p className="text-[10px] font-semibold tracking-[0.12em] text-white/50 text-center mb-2">FRANJAS SUGERIDAS</p>
                    <div className="space-y-1.5">
                      {detail.franjas.map((f, idx) => (
                        <div key={idx} className="flex items-center gap-2.5 px-2 py-1.5">
                          {f.icono}
                          <span className="text-[11.5px] font-semibold text-white/70 flex-1 text-left">{f.label}</span>
                          <span className={`text-[12px] font-bold ${f.horaClass || 'text-white'}`}>{f.hora}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-white/[0.06] flex gap-2.5">
                    <div className="w-7 h-7 rounded-full bg-[#7c3aed]/10 border border-[#7c3aed]/15 flex items-center justify-center shrink-0 mt-0.5">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
                    </div>
                    <p className="text-[11px] leading-[1.55] text-white/45">Podrás ajustar los horarios cuando quieras desde la configuración de Focusia.</p>
                  </div>
                </div>
              </aside>
            </div>

            {/* Footer — Paso 8 de 11 + CONTINUAR */}
            <div className="-mt-10 lg:-mt-6 lg:mx-8 mb-6 flex flex-col lg:flex-row items-stretch lg:items-center gap-4">
              <div className="flex-1 flex items-center gap-3 bg-[#1a1033]/70 lg:bg-[#0c0b24]/70 border border-white/[0.06] rounded-xl lg:rounded-xl px-4 py-3 backdrop-blur-sm min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#1a1a2e] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                  <img src="/footer_image.png" alt="" className="w-full h-full object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                </div>
                <span className="text-xs font-semibold text-white/70 whitespace-nowrap">{i18n.t('paso_8_de_11')}</span>
                <div className="hidden sm:flex flex-1 items-center gap-[6px] ml-2 max-w-[420px]">
                  {Array.from({ length: 11 }, (_, i) => {
                    const n = i + 1;
                    const isCompleted = n <= 7;
                    const isCurrent = n === 8;
                    if (isCompleted) {
                      return <button key={n} onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className="w-6 h-6 rounded-full bg-gradient-to-br from-[#2563eb] to-[#7c3aed] flex items-center justify-center shrink-0 shadow-sm cursor-pointer hover:scale-110 transition-transform"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20,6 9,17 4,12"/></svg></button>;
                    }
                    if (isCurrent) {
                      return <button key={n} onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className="w-6 h-6 rounded-full bg-gradient-to-br from-[#2563eb] to-[#7c3aed] flex items-center justify-center shrink-0 shadow-[0_0_0_3px_rgba(124,58,237,0.3)] ring-2 ring-white/90 cursor-pointer hover:scale-110 transition-transform"><div className="w-2 h-2 bg-white rounded-full" /></button>;
                    }
                    return <button key={n} onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className="w-6 h-6 rounded-full bg-white/10 border border-white/10 shrink-0 cursor-pointer hover:scale-110 hover:border-white/40 transition-transform" />;
                  })}
                </div>
                <div className="flex sm:hidden flex-1 items-center gap-1.5 ml-2">
                  {Array.from({ length: 11 }, (_, i) => {
                    const n = i + 1;
                    const isCompleted = n <= 7;
                    const isCurrent = n === 8;
                    if (isCompleted) return <button key={n} onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className="w-3 h-3 rounded-full bg-[#7c3aed] shrink-0 cursor-pointer hover:scale-125 transition-transform" />;
                    if (isCurrent) return <button key={n} onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className="w-3 h-3 rounded-full bg-[#7c3aed] ring-2 ring-white/70 shrink-0 cursor-pointer hover:scale-125 transition-transform" />;
                    return <button key={n} onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className="w-3 h-3 rounded-full bg-white/15 shrink-0 cursor-pointer hover:scale-125 transition-transform" />;
                  })}
                </div>
              </div>
              <button
                onClick={handleSaveSchedule}
                disabled={saving}
                className="w-full lg:w-[260px] h-[48px] rounded-xl bg-gradient-to-r from-[#2563eb] to-[#7c3aed] hover:from-[#1d4ed8] hover:to-[#6d28d9] text-white font-bold text-[13px] tracking-[0.08em] flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(37,99,235,0.35)] hover:shadow-[0_10px_28px_rgba(124,58,237,0.4)] transition-all disabled:opacity-50 shrink-0 cursor-pointer"
              >
                {saving ? 'Guardando...' : 'CONTINUAR'}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12,5 19,12 12,19"/></svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Screen 8: Customize Tone — pixel-faithful to photo (dark navy, 4 tones)
  if (screen === 8) {
    const avatarName8 = avatar?.name || profile?.avatar_name || 'Lía';
    const avatarDisplayName8 = avatarName8.toLowerCase() === 'lia' ? 'LÍA' : avatarName8.toUpperCase();
    const avatarMap8: Record<string, string> = {
      ashley: '/Avatars_tone/Ashley.jpeg',
      conrad: '/Avatars_tone/Conrad.jpeg',
      john: '/Avatars_tone/john (2).jpeg',
      lia: '/Avatars_tone/Lia (3).jpeg',
      monroe: '/Avatars_tone/Monroe (2).jpeg',
      sophya: '/Avatars_tone/Sophya (2).jpeg',
    };
    const avatarImg8 = avatarMap8[avatarName8.toLowerCase()] || AVATARS.find(a => a.name.toLowerCase() === avatarName8.toLowerCase())?.file || '/Avatars_tone/Lia (3).jpeg';

    const toneOptions = [
      {
        id: 'cercano_motivador',
        label: 'CERCANO Y MOTIVADOR',
        desc: 'Mensajes positivos y alentadores que te impulsan a avanzar con energía y confianza.',
        color: '#22c55e',
        bg: '#061e1a',
        border: 'border-[#22c55e]/25',
        iconBg: 'bg-[#0a2e1f] border-[#22c55e]/40',
        textColor: 'text-[#22c55e]',
        dots: 'green' as const,
      },
      {
        id: 'claro_estrategico',
        label: 'CLARO Y ESTRATÉGICO',
        desc: 'Mensajes directos, organizados y orientados a la toma de decisiones efectivas.',
        color: '#3b82f6',
        bg: '#0a162e',
        border: 'border-[#3b82f6]/25',
        iconBg: 'bg-[#0f1f3a] border-[#3b82f6]/40',
        textColor: 'text-[#3b82f6]',
        dots: 'blue' as const,
      },
      {
        id: 'firme_exigente',
        label: 'FIRME Y EXIGENTE',
        desc: 'Mensajes con mayor nivel de compromiso y presión estratégica para mantener el foco en tus objetivos.',
        color: '#f97316',
        bg: '#1a1208',
        border: 'border-[#f97316]/25',
        iconBg: 'bg-[#2a1a08] border-[#f97316]/40',
        textColor: 'text-[#f97316]',
        dots: 'orange' as const,
      },
      {
        id: 'adaptativo',
        label: 'ADAPTATIVO',
        desc: 'El sistema ajusta automáticamente el tono según tu comportamiento y evolución.',
        color: '#a78bfa',
        bg: '#130f2a',
        border: 'border-[#8b5cf6]/40',
        iconBg: 'bg-[#1e1238] border-[#8b5cf6]/40',
        textColor: 'text-[#a78bfa]',
        dots: 'purple' as const,
        recommended: true,
      },
    ];

    const ToneDots = ({ variant }: { variant: 'green' | 'blue' | 'orange' | 'purple' }) => {
      const map: Record<string, string> = {
        green: 'bg-[#22c55e]',
        blue: 'bg-[#3b82f6]',
        orange: 'bg-[#f97316]',
        purple: 'bg-[#a78bfa]',
      };
      const active = map[variant];
      return (
        <div className="flex items-center gap-[5px] justify-center bg-black/25 rounded-md px-2.5 py-1.5 border border-white/[0.04]">
          {[0,1,2,3].map(i => <span key={i} className={`w-[6px] h-[6px] rounded-full ${active} ${i===3 ? 'shadow-[0_0_8px_currentColor] w-[8px] h-[8px]' : ''}`} style={i===3?{boxShadow:`0 0 8px ${variant==='green'?'#22c55e':variant==='blue'?'#3b82f6':variant==='orange'?'#f97316':'#a78bfa'}`}:undefined} />)}
          {[0,1,2].map(i => <span key={`dim-${i}`} className="w-[6px] h-[6px] rounded-full bg-white/10" />)}
        </div>
      );
    };

    return (
      <div className="min-h-screen bg-[#020214] font-montserrat flex flex-col lg:flex-row overflow-hidden">
        {/* LEFT SIDEBAR */}
        <aside className="hidden lg:flex fixed left-0 top-0 h-full w-[240px] bg-[#07071a] border-r border-white/[0.06] z-50 flex-col">
          <div className="px-6 pt-6 pb-5 flex items-center gap-3">
            <img src="/focussia.png" alt={i18n.t('focusia_yg42')} className="w-8 h-8 object-contain" />
            <span className="text-[22px] font-bold text-white tracking-tight">{i18n.t('focusia_yg42')}</span>
          </div>
          <nav className="flex-1 px-4 pt-2 flex flex-col gap-0 relative">
            <div className="absolute left-[40px] top-[16px] bottom-[40px] w-px  h-50 mt-1 bg-white/[0.08]" />
            {[
              { num: 1, label: 'Intensidad del acompañamiento', done: true },
              { num: 2, label: 'Tipo de activaciones', done: true },
              { num: 3, label: 'Horarios permitidos', done: true },
              { num: 4, label: 'Tono del avatar', done: false, active: true },
            ].map(s => (
              <div key={s.num} className="flex items-center gap-3 px-2 py-3 relative">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shrink-0 relative z-10 ${s.active ? 'bg-[#7c3aed] text-white shadow-[0_0_12px_rgba(124,58,237,0.6)] ring-4 ring-[#7c3aed]/20' : s.done ? 'bg-[#7c3aed] text-white' : 'bg-[#0f0f2a] border border-white/15 text-white/40'}`}>
                  {s.done ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg> : s.num}
                </div>
                <span className={`text-[13px] leading-tight whitespace-pre-line ${s.active ? 'text-white font-semibold' : s.done ? 'text-white/60' : 'text-white/35'}`}>{s.label}</span>
              </div>
            ))}
          </nav>
          <div className="px-4 pb-4">
            <div className="bg-[#0b0b1e] border border-white/[0.07] rounded-xl p-4 flex gap-3">
              <svg className="w-5 h-5 text-[#7c3aed] shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9,12 11,14 15,10" /></svg>
              <p className="text-[11.5px] leading-[1.6] text-white/45 m-0"><span className="text-[#a78bfa] font-medium">{i18n.t('el_tono_de_tu_avatar')}</span> influye en la forma en que recibirás mensajes, sugerencias y recordatorios. El sistema podrá adaptarse a ti para acompañarte mejor.</p>
            </div>
          </div>
          <div className="px-4 pb-6">
            <button onClick={() => setHelpChatKey('tono')} title={i18n.t('abrir_chat_de_ayuda_con_ia')} className="w-full flex items-center justify-between px-3 py-3 rounded-xl bg-white/[0.04] border border-white/[0.05] hover:bg-white/[0.07] transition-colors text-left cursor-pointer">
              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-[#7c3aed]/20 border border-[#7c3aed]/30 flex items-center justify-center shrink-0"><span className="text-[#a78bfa] text-sm font-bold">?</span></div>
                <div className="flex flex-col"><span className="text-[13px] font-medium text-white/80 leading-none">{i18n.t('necesitas_ayuda')}</span><span className="text-[11px] text-white/35 leading-none mt-1">{i18n.t('te_explicamos_cada_opcion')}</span></div>
              </div>
              <svg className="w-4 h-4 text-white/20 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9,18 15,12 9,6" /></svg>
            </button>
          </div>
          <HelpChat
            open={helpChatKey === 'tono'}
            onClose={() => setHelpChatKey(null)}
            pasoLabel={HELP_CONTENT.tono.paso}
            titulo={HELP_CONTENT.tono.titulo}
            bienvenida={HELP_CONTENT.tono.bienvenida}
            contextoAyuda={HELP_CONTENT.tono.contexto}
          />
        </aside>

        {/* CENTER AVATAR PANEL */}
        <div className="hidden lg:flex fixed left-[240px] top-0 h-full w-[250px] shrink-0 overflow-hidden flex-col bg-[#0a0a2a] border-r border-white/[0.06] ">
          <img src={avatarImg8} alt={avatarDisplayName8} className="absolute inset-0 w-full h-full object-cover object-top" style={{ objectPosition: 'center top' }} onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          <div className="absolute inset-0 bg-gradient-to-b from-[#1a1aff]/15 via-transparent to-transparent pointer-events-none" />
          <div className="absolute top-[10%] left-1/2 -translate-x-1/2 w-[200px] h-[200px] bg-[#4f46e5]/15 blur-[50px] rounded-full pointer-events-none" />
          <div className="absolute inset-0 pointer-events-none" />
          <div className="relative z-10 mt-50 px-4 pb-6 flex flex-col gap-5 w-[200px] ">
            <div className="rounded-xl bg-[#0e0e28]/90 backdrop-blur-xl border border-white/[0.08] p-5 shadow-[0_8px_32px_rgba(0,0,0,0.5)] mt-20">
              <h3 className="text-[12px] font-extrabold tracking-[0.14em] text-[#a78bfa] mb-3">{avatarDisplayName8}</h3>
              <p className="text-[10px] leading-[1.6] text-white/80">El tono define cómo me comunicaré contigo en tu día a día. Elige el estilo que mejor se adapta a tu personalidad y objetivos.</p>
              <p className="text-[10px] leading-[1.6] text-[#a78bfa] font-semibold mt-3">{i18n.t('siempre_podras_cambiarlo_cuando_quieras_8o8i')}</p>
            </div>
            {/* wave */}
           
          </div>
        </div>

        {/* MAIN */}
        <div className="flex-1 lg:pl-[540px] min-h-screen flex flex-col bg-[#020214] w-full">
          <header className="h-[64px] flex items-center justify-between px-6 border-b border-white/[0.06] bg-[#08081e] sticky top-0 z-30 shrink-0">
            <button onClick={() => goTo(7)} className="flex items-center gap-2 text-white/70 hover:text-white text-sm font-medium transition-colors">
              <span className="w-8 h-8 rounded-full border border-white/10 bg-white/[0.04] flex items-center justify-center"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15,18 9,12 15,6" /></svg></span>
              Volver
            </button>
            <div className="hidden md:flex items-center gap-2 bg-white/[0.06] border border-white/10 px-4 py-2 rounded-full">
              <svg className="w-4 h-4 text-white/60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
              <span className="text-sm font-medium text-white/80">{i18n.t('personalizacion_guiada')}</span>
            </div>
            <div className="flex items-center gap-2">
              <button className="w-9 h-9 rounded-full border border-white/10 bg-white/[0.04] flex items-center justify-center text-white/60 hover:text-white"><span className="text-sm font-bold">?</span></button>
              <button className="w-9 h-9 rounded-full border border-white/10 bg-white/[0.04] flex items-center justify-center text-white/60 hover:text-white"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg></button>
            </div>
          </header>

          <main className="flex-1 px-6 lg:px-8 py-8 flex flex-col">
            {error && <div className="bg-red-500/10 border border-red-500/20 text-red-400 text-sm rounded-lg p-3 mb-6">{error}</div>}

            <div className="mb-8 flex items-start gap-4 -mt-4">
              <span className="text-[30px] font-bold text-[#8b5cf6] leading-none">4.</span>
              <div>
                <h1 className="text-[28px] lg:text-[30px] font-bold text-white tracking-tight leading-tight">{i18n.t('tono_del_avatar_kac8')}</h1>
                <p className="text-[14px] text-white/55 mt-2">{i18n.t('elige_el_estilo_con_que_tu_avatar_te_aco_tdul')}</p>
                <p className="text-[14px] text-[#a78bfa]">{i18n.t('podras_modificarlo_cuando_quieras_qqsf')}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 lg:gap-4 max-w-[900px]">
              {toneOptions.map(opt => {
                const isSelected = configTone === opt.id;
                return (
                  <button key={opt.id} onClick={() => setConfigTone(opt.id)} className="group relative flex flex-col items-center text-left">
                    {opt.recommended && (
                      <div className="absolute -top-3 left-1/2 -translate-x-1/2 z-20">
                        <div className="bg-gradient-to-r from-[#2563eb] to-[#7c3aed] text-white text-[10px] font-extrabold px-4 py-1.5 rounded-full flex items-center gap-1.5 shadow-[0_4px_20px_rgba(124,58,237,0.5)] border border-white/20 tracking-wider whitespace-nowrap">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="white"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" /></svg>
                          RECOMENDADO
                        </div>
                      </div>
                    )}
                    <div className={`w-full rounded-xl p-[1px] transition-all duration-300 ${isSelected ? (opt.id==='adaptativo' ? 'bg-gradient-to-b from-[#6366f1] via-[#8b5cf6] to-[#7c3aed] shadow-[0_0_32px_rgba(124,58,237,0.45)]' : `shadow-[0_0_24px_${opt.color}30]` ) : 'bg-white/[0.06] group-hover:bg-white/[0.10]'}`} style={isSelected && opt.id!=='adaptativo' ? { background: `linear-gradient(to bottom, ${opt.color}60, ${opt.color}20)` } : undefined}>
                      <div className={` -mt-7 w-full rounded-xl flex flex-col items-center text-center px-4 py-6 h-[248px] ${opt.id==='adaptativo' && isSelected ? 'bg-[#130f2a]' : isSelected ? '' : 'bg-[#0a0f1e]'}`} style={isSelected && opt.id!=='adaptativo' ? { background: opt.bg } : opt.id==='adaptativo' && isSelected ? undefined : { background: '#0a0f1e' }}>
                        <div className={`w-16 h-16 rounded-full flex items-center justify-center mb-3 border shadow-[0_0_20px_rgba(0,0,0,0.3)] ${opt.iconBg} ${opt.recommended && isSelected ? 'mt-2' : ''}`}>
                          {opt.id === 'cercano_motivador' && (
                            <img src="/smile.png" alt="" className='w-10 h-10' />
                          )}
                          {opt.id === 'claro_estrategico' && (
                            <img src="/archer.png" alt="" className='w-10 h-10' />
                          )}
                          {opt.id === 'firme_exigente' && (
                            <img src="/safeOrange.png" alt="" className='w-10 h-10' />
                          )}
                          {opt.id === 'adaptativo' && (
                            <img src="/stars.png" alt="" className='w-10 h-10' />
                          )}
                        </div>
                        <h2 className={`text-[13px] font-extrabold tracking-[0.06em] whitespace-pre-line leading-tight mb-2 ${opt.textColor}`}>{opt.label}</h2>
                        <p className="text-[11.5px] leading-[1.55] text-white/65 flex-1 whitespace-pre-line">{opt.desc}</p>
                        <div className="w-full mt-1 flex justify-center">
                          <ToneDots variant={opt.dots} />
                        </div>
                      </div>
                    </div>
                    <div className={`mt-3.5 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${isSelected ? 'shadow-[0_0_10px_rgba(0,0,0,0.4)]' : 'border-white/15 group-hover:border-white/30'}`} style={isSelected ? { borderColor: opt.color, background: `${opt.color}20` } : undefined}>
                      {isSelected && <div className="w-2.5 h-2.5 rounded-full" style={{ background: opt.color }} />}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Info bar */}
            <div className="mt-6 flex items-center gap-3 bg-[#0c0c24] border border-white/[0.06] rounded-md px-4 py-2">
              <div className="w-10 h-10 rounded-xl bg-[#1e1b4b] flex items-center justify-center shrink-0">
                  <img src="/brain.png" alt="" />
              </div>
              <p className="text-[13px] leading-[1.5] text-white/70">{i18n.t('focusia_aprendera_contigo_y_ajustara_su__s0kn')}</p>
            </div>

            {/* Bottom bar — Paso 9 de 11 */}
            <div className="mt-6 flex flex-col lg:flex-row items-center justify-between gap-4 bg-[#0c0c24] border border-white/[0.06] rounded-md px-4 py-4 lg:px-5">
              <div className="flex items-center gap-4 w-full lg:w-auto flex-1 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#1a1a35]  flex items-center justify-center shrink-0">
                  <img src="/footer_image.png" alt="" />
                </div>
                <span className="text-sm font-medium text-white/60 whitespace-nowrap">{i18n.t('paso_9_de_11')}</span>
                <div className="hidden sm:flex flex-1 max-w-[340px] items-center mx-2">
                  {Array.from({ length: 11 }, (_, i) => {
                    const n = i + 1;
                    const isCompleted = n < 9;
                    const isCurrent = n === 9;
                    return (
                      <div key={n} className="flex items-center shrink-0">
                        <button onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className={`w-3 h-3 rounded-full shrink-0 border-2 flex items-center justify-center cursor-pointer hover:scale-110 transition-transform ${isCompleted ? 'bg-[#7c3aed] border-[#7c3aed]' : isCurrent ? 'bg-[#7c3aed] border-white shadow-[0_0_0_3px_rgba(124,58,237,0.35)]' : 'bg-[#1e1e36] border-white/15 hover:border-white/40'}`}>
                          {isCompleted ? <svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg> : isCurrent ? <div className="w-1 h-1 bg-white rounded-full" /> : null}
                        </button>
                        {n < 11 && <div className={`w-3 h-[2px] ${n < 9 ? 'bg-gradient-to-r from-[#2563eb] to-[#7c3aed]' : 'bg-white/10'}`} />}
                      </div>
                    );
                  })}
                </div>
                <div className="flex sm:hidden flex-1 items-center justify-between relative mx-2">
                  <div className="absolute left-0 right-0 top-1/2 h-[2px] bg-white/10 -translate-y-1/2 rounded-full" />
                  <div className="absolute left-0 top-1/2 h-[2px] bg-gradient-to-r from-[#2563eb] to-[#7c3aed] -translate-y-1/2 rounded-full" style={{ width: '72%' }} />
                  {Array.from({ length: 6 }, (_, i) => <button key={i} onClick={() => goToPaso(i + 6)} title={`Ir al paso ${i + 6} de 11`} aria-label={`Ir al paso ${i + 6} de 11`} className={`relative z-10 w-4 h-4 rounded-full cursor-pointer hover:scale-125 transition-transform ${i<4?'bg-[#7c3aed]':i===4?'bg-[#7c3aed] ring-2 ring-white':'bg-white/10'}`} />)}
                </div>
              </div>
              <button onClick={handleSaveTone} disabled={saving} className="w-full lg:w-auto bg-gradient-to-r from-[#1d4ed8] to-[#7c3aed] hover:from-[#1e40af] hover:to-[#6d28d9] text-white px-14 py-4 rounded-xl font-extrabold text-[15px] tracking-wider flex items-center justify-center gap-3 shadow-[0_8px_24px_rgba(124,58,237,0.4)] transition-all disabled:opacity-50 shrink-0">
                {saving ? 'Guardando...' : 'CONTINUAR'}
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12,5 19,12 12,19" /></svg>
              </button>
            </div>
          </main>
        </div>
      </div>
    );
  }

  // Screen 9: Configuration Summary — pixel-faithful to photo (white + blue curves, 4 cards)
  if (screen === 9) {
    const intensityLabel = { suave: 'Suave', equilibrada: 'Equilibrada', exigente: 'Exigente' }[configIntensity] || 'Equilibrada';
    const intensityDesc = { suave: 'Acompañamiento sutil\nsin intervenciones frecuentes.', equilibrada: 'Acompañamiento estratégico\nsin generar saturación.', exigente: 'Acompañamiento constante\ncon alta presencia.' }[configIntensity] || 'Acompañamiento estratégico\nsin generar saturación.';
    const toneLabel = { cercano_motivador: 'Cercano y motivador', claro_estrategico: 'Claro y estratégico', firme_exigente: 'Firme y exigente', adaptativo: 'Adaptativo' }[configTone] || 'Adaptativo';
    const toneDesc = configTone === 'adaptativo' ? 'El sistema ajusta automáticamente\nel tono según tu comportamiento\ny evolución.' : configTone === 'cercano_motivador' ? 'Mensajes positivos y alentadores.' : configTone === 'claro_estrategico' ? 'Mensajes directos y organizados.' : 'Mensajes con mayor nivel\nde exigencia.';
    const displayName = (userName || profile?.user_first_name || 'Don Roberto').trim() || 'Don Roberto';
    const avatarName9 = avatar?.name || profile?.avatar_name || 'Lía';
    const avatarMap9: Record<string, string> = {
      ashley: '/avartars/Ashley.jpeg',
      conrad: '/avartars/conrad.jpeg',
      john: '/avartars/John.jpeg',
      lia: '/avartars/Lia.jpeg',
      monroe: '/avartars/Monroe.jpeg',
      sophya: '/avartars/Sophya.jpeg',
    };
    const avatarImg9 = avatarMap9[avatarName9.toLowerCase()] || AVATARS.find(a => a.name.toLowerCase() === avatarName9.toLowerCase())?.file || '/avartars/Lia.jpeg';
    const horasLabel = configSchedule === 'todo_el_dia' ? 'Todo el día' : configSchedule === 'horario_laboral' ? 'Horario laboral' : configSchedule === 'personalizado' ? `Personalizado ${configScheduleStart} - ${configScheduleEnd}` : 'Mañana y tarde';

    return (
      <div className="min-h-screen bg-white font-montserrat relative overflow-hidden flex flex-col">
        {/* Blue curved shapes — same as foto */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          <img src="/onda1.png" alt="" draggable={false} style={{ height: '100dvh' }} className="absolute left-0 top-0 h-full w-auto object-cover opacity-100" />
          <img src="/onda2.png" alt="" draggable={false} className="absolute right-0 top-0 h-full w-auto object-cover opacity-100"  />
        </div>

        <div className="relative z-10 w-full max-w-[1120px] mx-auto px-4 lg:px-6 pt-4 pb-6 flex flex-col flex-1">
          {/* Logo */}
          <div className="flex items-center justify-center gap-2 mb-3 -mt-3">
            <img src="/focusia-logo2.png" alt={i18n.t('focusia_yg42')} className="w-15 h-15 object-contain" />
            <span className="font-bold text-slate-800 text-3xl tracking-tight">{i18n.t('focusia_yg42')}</span>
          </div>

          <h1 className="text-[32px] lg:text-[42px] font-bold text-center tracking-tight leading-tight -mt-2">
            <span className="text-slate-900">{i18n.t('listo_eutc')}</span> <span className="text-[#1d2fdc] to-[#7c3aed]">{displayName}.</span>
          </h1>
          <p className="text-center text-[13.5px] leading-[1.6] text-[#334155] mt-2 max-w-[580px] mx-auto">
            Tu sistema inicial ya está configurado.<br />
            Desde ahora Focusia te acompañará según estas preferencias,<br />
            y podrás modificarlas cuando quieras.
          </p>

          {/* Main grid */}
          <div className="mt-8 grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-6 items-start">
            {/* Avatar card */}
            <div className="flex justify-center lg:justify-start">
              <div className="w-[280px] rounded-xl overflow-hidden shadow-[0_12px_40px_rgba(30,47,220,0.25)] border border-white/20 bg-[#1e1bff] -mt-16">
                <div className="relative h-[320px] overflow-hidden bg-[#1e1bff]">
                  <img src={avatarImg9} alt={avatarName9} className="absolute inset-0 w-full h-full object-cover object-top" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                  <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 30%, transparent 40%, rgba(30,27,255,0.35) 85%)' }} />
                  {/* sparkles */}
                  <div className="absolute top-[22%] left-[18%] w-[2px] h-[2px] bg-white rounded-full shadow-[0_0_6px_white]" />
                  <div className="absolute top-[28%] right-[20%] w-[2px] h-[2px] bg-white rounded-full shadow-[0_0_6px_white]" />
                  <div className="absolute top-[14%] right-[28%] w-[1.5px] h-[1.5px] bg-white rounded-full" />
                </div>
                <div className="bg-[#0a0a3a] px-5 py-5">
                  <p className="text-[13px] font-semibold text-[#a78bfa] tracking-wide">{i18n.t('tu_avatar')}</p>
                  <p className="text-[18px] font-bold text-[#a78bfa] mt-0.5">{avatarName9}</p>
                  <p className="text-[13px] leading-[1.4] text-white/80 mt-1">{i18n.t('acompanante_en_enfoque')}<br />{i18n.t('y_proposito')}</p>
                </div>
              </div>
            </div>

            {/* 2x2 cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Intensidad */}
              <div className="bg-white rounded-xl border border-slate-100 shadow-[0_2px_16px_rgba(0,0,0,0.06)] p-5 flex gap-4 h-20">
                <div className="w-[68px] h-[68px] rounded-full bg-[#5b21b6] flex items-center justify-center shrink-0">
                  <svg width="36" height="36" viewBox="0 0 24 24" fill="none"><rect x="3" y="10" width="3" height="8" rx="1.5" fill="white" opacity="0.9" /><rect x="8" y="7" width="3" height="11" rx="1.5" fill="white" opacity="0.7" /><rect x="13" y="4" width="3" height="14" rx="1.5" fill="white" /><rect x="18" y="2" width="3" height="16" rx="1.5" fill="white" opacity="0.5" /></svg>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-slate-800 leading-tight">{i18n.t('intensidad_del_acompanamiento_9iyy')}</p>
                  <p className="text-[16px] font-bold text-[#5b21b6] mt-1">{intensityLabel}</p>
                  <p className="text-[12.5px] leading-[1.5] text-slate-500 mt-1 whitespace-pre-line">{intensityDesc}</p>
                </div>
              </div>

              {/* Activaciones */}
              <div className="bg-white rounded-xl border border-slate-100 shadow-[0_2px_16px_rgba(0,0,0,0.06)] p-5 flex gap-4 h-40">
                <div className="w-[68px] h-[68px] rounded-full bg-[#0f2f9d] flex flex-col items-center justify-center shrink-0 gap-1 py-2">
                     <img src="/icons-2.png" alt="" className="w-15 h-15" />
                  
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-slate-800">{i18n.t('activaciones_habilitadas')}</p>
                  <div className="mt-2 space-y-1.5">
                    <div className="flex items-center gap-2 text-[12px]"><span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0 ${configApp ? 'bg-[#5b21b6] text-white' : 'bg-slate-200'}`}>{configApp ? '✓' : ''}</span><span className={configApp ? 'text-slate-700' : 'text-slate-400 line-through'}>{i18n.t('notificaciones_dentro_de_la_app')}</span></div>
                    <div className="flex items-center gap-2 text-[12px]"><span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0 ${configPush ? 'bg-[#5b21b6] text-white' : 'bg-slate-200'}`}>{configPush ? '✓' : ''}</span><span className={configPush ? 'text-slate-700' : 'text-slate-400 line-through'}>Notificaciones Push (moderadas)</span></div>
                    <div className="flex items-center gap-2 text-[12px]"><span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0 ${configWhatsapp ? 'bg-[#5b21b6] text-white' : 'bg-slate-200'}`}>{configWhatsapp ? '✓' : ''}</span><span className={configWhatsapp ? 'text-slate-700' : 'text-slate-400 line-through'}>{i18n.t('mensajes_tipo_whatsapp')}</span></div>
                    <div className="flex items-center gap-2 text-[12px]"><span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0 ${!configCalls ? 'bg-slate-300 text-white' : 'bg-[#5b21b6] text-white'}`}>{!configCalls ? '–' : '✓'}</span><span className="text-slate-500">{i18n.t('llamadas_simuladas_desactivadas')}</span></div>
                  </div>
                </div>
              </div>

              {/* Horarios */}
              <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_2px_16px_rgba(0,0,0,0.06)] p-5 flex gap-4">
                <div className="w-[68px] h-[68px] rounded-full bg-[#065f46] flex items-center justify-center shrink-0">
                  <svg width="60" height="60" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2"><circle cx="12" cy="12" r="8" /><polyline points="12,8 12,12 15,13" /></svg>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-slate-800">{i18n.t('horarios_permitidos')}</p>
                  <p className="text-[16px] font-bold text-[#065f46] mt-1">{horasLabel}</p>
                  {configSchedule === 'manana_tarde' ? (
                    <div className="mt-1 space-y-0.5 text-[12.5px]">
                      <div className="flex gap-4"><span className="text-slate-500 w-14">{i18n.t('manana_4ucv')}</span><span className="font-medium text-slate-700">08:00 - 12:30</span></div>
                      <div className="flex gap-4"><span className="text-slate-500 w-14">{i18n.t('tarde_m5wq')}</span><span className="font-medium text-slate-700">14:30 - 20:30</span></div>
                    </div>
                  ) : <p className="text-[12.5px] text-slate-500 mt-1">{configSchedule === 'todo_el_dia' ? '24 horas activo' : configSchedule === 'personalizado' ? `${configScheduleStart} - ${configScheduleEnd}` : '08:00 - 20:30'}</p>}
                  <p className="text-[12px] leading-[1.5] text-slate-500 mt-1">{i18n.t('fuera_de_esas_horas_focusia')}<br />{i18n.t('no_enviara_activaciones')}</p>
                </div>
              </div>

              {/* Tono */}
              <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_2px_16px_rgba(0,0,0,0.06)] p-5 flex gap-4">
                <div className="w-[68px] h-[68px] rounded-full bg-[#5b21b6] flex items-center justify-center shrink-0">
                  <img src="/message.png" alt=""  className="w-12 h-12"/>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-slate-800">{i18n.t('tono_del_avatar_kac8')}</p>
                  <p className="text-[16px] font-bold text-[#5b21b6] mt-1">{toneLabel}</p>
                  <p className="text-[12.5px] leading-[1.5] text-slate-500 mt-1 whitespace-pre-line">{toneDesc}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Info bar */}
          <div className="mt-145 bg-[#f0f0ff] border border-[#e0e0ff] rounded-xl px-4 py-3 flex gap-3 items-center w-[800px] absolute right-1">
            <span className="w-8 h-8 rounded-full bg-white border border-[#c4b5fd] flex items-center justify-center shrink-0"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9.5 12l2 2 3-3" /><path d="M12 7l1 1.5L15 9l-1.5 1.5L12 12l-1.5-1.5L9 9l2-0.5z" /></svg></span>
            <p className="text-[12.5px] leading-[1.5] text-[#475569]">{i18n.t('todas_estas_configuraciones_podras_cambi')}<br className="hidden sm:block" /> siempre que lo necesites desde tu Centro de Configuración.</p>
          </div>

          {error && <div className="mt-4 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3">{error}</div>}

          {/* Dashed separator */}
          <div className="mt-8 border-t border-dashed border-slate-200" />

          {/* Bottom bar */}
          <div className="mt-6 flex flex-col lg:flex-row items-center justify-between gap-4">
            <button onClick={() => goTo(8)} className="w-full lg:w-auto px-6 py-3 rounded-xl border border-[#7c3aed] bg-white text-[#5b21b6] font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#f5f3ff] transition-colors">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12,19 5,12 12,5" /></svg>
              Volver
            </button>

            <div className="flex items-center gap-3 flex-1 justify-center lg:max-w-[420px]">
              <div className="flex items-center gap-2 w-full max-w-[320px]">
                {Array.from({ length: 11 }, (_, i) => {
                  const n = i + 1;
                  const isCompleted = n < 9;
                  const isCurrent = n === 9;
                  return (
                    <div key={n} className="flex-1 flex items-center">
                      <button onClick={() => goToPaso(n)} title={`Ir al paso ${n} de 11`} aria-label={`Ir al paso ${n} de 11`} className={`w-3 h-3 lg:w-3.5 lg:h-3.5 rounded-full shrink-0 border-2 flex items-center justify-center cursor-pointer hover:scale-125 transition-transform ${isCompleted ? 'bg-[#5b21b6] border-[#5b21b6]' : isCurrent ? 'bg-[#5b21b6] border-[#5b21b6] ring-4 ring-[#ddd6fe]' : 'bg-white border-slate-300 hover:border-[#5b21b6]'}`}>
                        {isCompleted ? <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3"><path d="M5 13l4 4L19 7" /></svg> : isCurrent ? <div className="w-1 h-1 bg-white rounded-full" /> : null}
                      </button>
                      {n < 11 && <div className={`flex-1 h-[2px] mx-1 ${n < 9 ? 'bg-[#5b21b6]' : 'bg-slate-200'}`} />}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="text-center lg:hidden w-full -mt-2">
              <p className="text-xs text-slate-500">{i18n.t('paso_9_de_11')}</p>
            </div>

            <div className="flex gap-3 w-full lg:w-auto">
              <button onClick={handleEditConfig} className="flex-1 lg:flex-none px-5 py-3 rounded-xl border border-[#c4b5fd] bg-white text-[#5b21b6] font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#f5f3ff] transition-colors whitespace-nowrap">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5b21b6" strokeWidth="1.8"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                Editar configuración
              </button>
              <button onClick={handleConfirm} disabled={saving} className="flex-1 lg:flex-none px-6 py-3 rounded-xl bg-gradient-to-r from-[#1d2fdc] to-[#7c3aed] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(29,47,220,0.35)] hover:shadow-[0_10px_24px_rgba(124,58,237,0.4)] transition-all disabled:opacity-50 whitespace-nowrap">
                <span className="w-6 h-6 rounded-full border-2 border-white/80 flex items-center justify-center shrink-0"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5"><path d="M5 13l4 4L19 7" /></svg></span>
                {saving ? 'Confirmando...' : 'Confirmar configuración'}
              </button>
            </div>
          </div>
          <p className="hidden lg:block text-center text-xs text-slate-500 mt-2">{i18n.t('paso_9_de_11')}</p>

          {/* Security */}
          <div className="mt-6 flex justify-center">
            <div className="inline-flex items-center gap-2 bg-[#f1f0ff] rounded-full px-4 py-2">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5b21b6" strokeWidth="1.8"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /><circle cx="12" cy="16" r="1.5" fill="#5b21b6" /></svg>
              <span className="text-[11.5px] text-slate-600">{i18n.t('tu_informacion_esta_protegida_y_sincroni_wau7')}</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Screen 10: Mi perfil — diseño PANTALLA OCHO (fondo blanco + ondas)
  if (screen === 10) {
    const avatarKey10 = (avatar?.name || profile?.avatar_name || 'lia').toLowerCase();
    const avatarMap10: Record<string, string> = {
      ashley: '/avartars/Ashley.jpeg',
      conrad: '/avartars/conrad.jpeg',
      john: '/avartars/John.jpeg',
      lia: '/avartars/Lia.jpeg',
      monroe: '/avartars/Monroe.jpeg',
      sophya: '/avartars/Sophya.jpeg',
    };
    const photoSrc10 = avatarPhoto || avatarMap10[avatarKey10] || '/avartars/Lia.jpeg';
    const initial10 = (profileName || userName || 'U').trim().charAt(0).toUpperCase() || 'U';

    return (
      <div className='min-h-screen bg-white font-montserrat relative overflow-hidden flex flex-col'>
        <div className='absolute inset-0 pointer-events-none overflow-hidden'>
          <img src='/onda1.png' alt='' draggable={false} style={{ height: '100dvh' }} className='absolute left-0 top-0 h-full w-auto object-cover opacity-100' />
          <img src='/onda2.png' alt='' draggable={false} className='absolute right-0 top-0 h-full w-auto object-cover opacity-100' />
        </div>

        <div className='relative z-10 w-full max-w-[600px] mx-auto px-4 pt-8 pb-8 flex flex-col flex-1 items-center'>
          <div className='flex items-center gap-2'>
            <img src='/focusia-logo2.png' alt='Focusia' className='w-8 h-8 object-contain' />
            <span className='font-extrabold text-slate-900 text-2xl tracking-tight'>Focusia</span>
          </div>

          <h1 className='text-[30px] lg:text-[34px] font-extrabold text-slate-900 tracking-tight mt-3'>Mi perfil.</h1>
          <p className='text-center text-[13px] leading-[1.55] text-slate-500 mt-2 max-w-[430px]'>
            Puedes volver a “Mi perfil” desde tu foto de perfil,<br />en la esquina superior derecha del dashboard.
          </p>

          <div className='w-full max-w-[520px] mt-6 bg-white rounded-md border border-black-100 shadow-[0_8px_32px_rgba(15,23,42,0.08)] p-5'>
            <div className='flex flex-col sm:flex-row gap-5 items-center sm:items-start'>
              <div className='flex flex-col items-center gap-3 shrink-0'>
                <div className='w-[110px] h-[110px] rounded-full overflow-hidden bg-slate-100 border border-slate-100'>
                  {photoSrc10 ? (
                    <img src={photoSrc10} alt='Foto de perfil' className='w-full h-full object-cover' onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                  ) : (
                    <div className='w-full h-full flex items-center justify-center text-slate-400 text-2xl font-bold'>{initial10}</div>
                  )}
                </div>
                <input ref={profileFileRef} type='file' accept='image/*' className='hidden' onChange={handleProfilePhoto} />
                <button onClick={() => profileFileRef.current?.click()} className='px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-[12.5px] font-medium flex items-center gap-2 hover:bg-slate-50 transition-colors'>
                  <svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round'><path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' /><polyline points='17,8 12,3 7,8' /><line x1='12' y1='3' x2='12' y2='15' /></svg>
                  Subir foto
                </button>
              </div>

              <div className='flex-1 w-full space-y-3 min-w-0'>
                <div>
                  <label className='block text-[11px] text-slate-400 mb-1'>Nombre</label>
                  <input value={profileName} onChange={(e) => setProfileName(e.target.value)} placeholder='Roberto' className='w-full px-3.5 py-2.5 rounded-lg border border-black-200 bg-white text-[13px] text-slate-800 focus:outline-none focus:border-[#7c3aed] transition-colors' />
                </div>
                <div>
                  <label className='block text-[11px] text-slate-400 mb-1'>Correo electrónico</label>
                  <input value={profileEmail} readOnly placeholder='roberto@ejemplo.com' className='w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-800 focus:outline-none cursor-default' />
                </div>
              </div>
            </div>

            <div className='my-4 border-t border-slate-100' />
            <div className='flex justify-center'>
              <button onClick={handleLogout10} className='px-5 py-2.5 rounded-lg border border-red-200 bg-white text-red-500 text-[12.5px] font-semibold flex items-center gap-2 hover:bg-red-50 transition-colors'>
                <svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round'><path d='M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' /><polyline points='16,17 21,12 16,7' /><line x1='21' y1='12' x2='9' y2='12' /></svg>
                Cerrar sesión
              </button>
            </div>
          </div>

          <button onClick={handleContinuar10} disabled={savingProfile || saving} className='w-full max-w-[520px] mt-5 py-3.5 rounded-xl bg-gradient-to-r from-[#1d2fdc] to-[#7c3aed] text-white font-bold text-[15px] shadow-[0_8px_24px_rgba(29,47,220,0.35)] hover:shadow-[0_10px_28px_rgba(124,58,237,0.4)] transition-all disabled:opacity-50 flex items-center justify-center'>
            {savingProfile ? 'Guardando...' : saving ? 'Finalizando...' : 'Continuar'}
          </button>

          {error && <div className='mt-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3 w-full max-w-[520px]'>{error}</div>}

          <div className='mt-5 flex items-center justify-center flex-wrap'>
            {Array.from({ length: 11 }, (_, i) => {
              const n = i + 1;
              const isCompleted = n < 10;
              const isCurrent = n === 10;
              return (
                <div key={n} className='flex items-center'>
                  <button onClick={() => goToPaso(n)} title={'Ir al paso ' + n + ' de 11'} aria-label={'Ir al paso ' + n + ' de 11'} className={'w-3 h-3 rounded-full shrink-0 border-2 flex items-center justify-center cursor-pointer hover:scale-110 transition-transform ' + (isCompleted ? 'bg-[#1d2fdc] border-[#1d2fdc]' : isCurrent ? 'bg-[#7c3aed] border-[#7c3aed] shadow-[0_0_0_3px_rgba(124,58,237,0.3)]' : 'bg-white border-slate-300')}>
                    {isCompleted ? <svg width='7' height='7' viewBox='0 0 24 24' fill='none' stroke='white' strokeWidth='4' strokeLinecap='round' strokeLinejoin='round'><path d='M5 13l4 4L19 7' /></svg> : null}
                  </button>
                  {n < 11 && <div className={'w-3 h-[2px] ' + (n < 10 ? 'bg-[#1d2fdc]' : 'bg-slate-200')} />}
                </div>
              );
            })}
          </div>
          <p className='text-center text-[12px] text-slate-500 mt-2'>Paso 10 de 11</p>

          <div className='mt-4 flex items-center gap-2'>
            <svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='#7c3aed' strokeWidth='2'><path d='M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' /><polyline points='9,12 11,14 15,10' /></svg>
            <span className='text-[11.5px] text-slate-600'>Tu información está protegida y sincronizada en todos los dispositivos.</span>
          </div>
        </div>
      </div>
    );
  }
  // Screen 11: ¡Listo! + video de bienvenida — diseño (fondo blanco + ondas)
  if (screen === 11) {
    const displayName11 = (userName || profile?.user_first_name || 'Don Roberto').trim() || 'Don Roberto';
    return (
      <div className='min-h-screen bg-white font-montserrat relative overflow-hidden flex flex-col'>
        <div className='absolute inset-0 pointer-events-none overflow-hidden'>
          <img src='/onda1.png' alt='' draggable={false} style={{ height: '100dvh' }} className='absolute left-0 top-0 h-full w-auto object-cover opacity-100' />
          <img src='/onda2.png' alt='' draggable={false} className='absolute right-0 top-0 h-full w-auto object-cover opacity-100' />
        </div>

        <div className='relative z-10 w-full max-w-[600px] mx-auto px-4 pt-8 pb-8 flex flex-col flex-1 items-center'>
          <div className='flex items-center gap-2'>
            <img src='/focusia-logo2.png' alt='Focusia' className='w-8 h-8 object-contain' />
            <span className='font-extrabold text-slate-900 text-2xl tracking-tight'>Focusia</span>
          </div>

          <h1 className='text-[30px] lg:text-[36px] font-extrabold tracking-tight leading-tight mt-3 text-center'>
            <span className='text-[#1d2fdc]'>¡Listo, </span>
            <span className='bg-gradient-to-r from-[#7c3aed] to-[#a855f7] bg-clip-text text-transparent'>{displayName11}!</span>
          </h1>
          <p className='text-center text-[13px] leading-[1.6] text-slate-500 mt-2'>
            Tu espacio en Focusia ya está preparado.<br />Recorre la aplicación paso a paso con tu avatar.
          </p>

          {/* Video de bienvenida */}
          <div className='w-full max-w-[520px] mt-6 rounded-2xl overflow-hidden bg-[#050518] border border-[#1e1b4b] shadow-[0_16px_48px_rgba(5,5,24,0.45)]'>
            <div className='relative aspect-video bg-[#070722] flex items-center justify-center overflow-hidden'>
              <div className='absolute inset-0 pointer-events-none'>
                <div className='absolute -right-10 top-0 w-[70%] h-[140%] rounded-[50%] border border-[#7c3aed]/30' style={{ transform: 'rotate(-18deg)' }} />
                <div className='absolute -right-6 top-10 w-[55%] h-[120%] rounded-[50%] border border-[#2563eb]/25' style={{ transform: 'rotate(-18deg)' }} />
                <div className='absolute inset-0' style={{ background: 'radial-gradient(ellipse at 70% 40%, rgba(124,58,237,0.22) 0%, transparent 60%)' }} />
              </div>
              <video ref={videoRef} src='/focusia_intro.mp4' className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} playsInline preload='metadata' onClick={(e) => { const v = e.currentTarget; if (v.paused) v.play().catch(()=>{}); else v.pause(); }} onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)} onError={(e) => { (e.target as HTMLVideoElement).style.display = 'none'; }} />
              <div className={`absolute inset-0 flex flex-col items-center justify-center ${isPlaying ? 'pointer-events-none opacity-0' : 'opacity-100'} transition-opacity duration-300`} style={{ background: 'radial-gradient(ellipse at 50% 60%, rgba(30,27,255,0.25) 0%, transparent 70%)' }}>
                <div className='flex items-center gap-3'>
                  <img src='/focussia.png' alt='' className='w-12 h-12 object-contain' onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                  <span className='text-white text-[34px] font-bold tracking-tight'>Focusia</span>
                </div>
                <p className='text-white/80 text-[13px] mt-2'>Planifica con propósito. Vive con enfoque.</p>
              </div>
              {!isPlaying && (
                <button onClick={() => { videoRef.current?.play().catch(()=>{}); }} className='absolute inset-0 m-auto w-14 h-14 rounded-full bg-white/15 border border-white/30 backdrop-blur flex items-center justify-center hover:bg-white/25 transition-colors z-10'>
                  <svg width='22' height='22' viewBox='0 0 24 24' fill='white'><polygon points='6,4 20,12 6,20' /></svg>
                </button>
              )}
            </div>
            <div className='flex items-center gap-3 px-4 py-2.5 bg-[#0a0a24] border-t border-white/10'>
              <button onClick={() => { if (videoRef.current) { if (videoRef.current.paused) videoRef.current.play().catch(()=>{}); else videoRef.current.pause(); } }} className='text-white hover:text-white/70'>
                {isPlaying ? <svg width='18' height='18' viewBox='0 0 24 24' fill='white'><rect x='6' y='4' width='4' height='16' rx='1' /><rect x='14' y='4' width='4' height='16' rx='1' /></svg> : <svg width='18' height='18' viewBox='0 0 24 24' fill='white'><polygon points='6,4 20,12 6,20' /></svg>}
              </button>
              <span className='text-white/70 text-xs font-medium whitespace-nowrap'>0:00 / 0:15</span>
              <div className='flex-1 h-[3px] bg-white/15 rounded-full relative overflow-hidden'>
                <div className='absolute left-0 top-0 h-full w-[8%] bg-gradient-to-r from-[#7c3aed] to-[#2563eb] rounded-full' />
                <div className='absolute left-[8%] top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[#7c3aed] shadow' />
              </div>
              <button className='text-white/70 hover:text-white'><svg width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8'><polygon points='11,5 6,9 2,9 2,15 6,15 11,19' fill='currentColor' stroke='none' /><path d='M15.5 8.5a5 5 0 0 1 0 7' /></svg></button>
              <button className='text-white/70 hover:text-white'><svg width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8'><circle cx='12' cy='12' r='3' /><path d='M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1 0 2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z' /></svg></button>
              <button className='text-white/70 hover:text-white'><svg width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8'><path d='M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3' /></svg></button>
            </div>
          </div>

          <button onClick={handleStartTour} disabled={saving} className='w-full max-w-[520px] mt-5 py-3.5 rounded-xl bg-gradient-to-r from-[#1d2fdc] to-[#7c3aed] text-white font-bold text-[15px] shadow-[0_8px_24px_rgba(29,47,220,0.35)] hover:shadow-[0_10px_28px_rgba(124,58,237,0.4)] transition-all disabled:opacity-50 flex items-center justify-center gap-3'>
            {saving ? 'Iniciando...' : 'Iniciar visita guiada'}
            <svg width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2.5'><line x1='5' y1='12' x2='19' y2='12' /><polyline points='12,5 19,12 12,19' /></svg>
          </button>

          {error && <div className='mt-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3 w-full max-w-[520px]'>{error}</div>}

          <div className='mt-5 flex items-center justify-center flex-wrap'>
            {Array.from({ length: 11 }, (_, i) => {
              const n = i + 1;
              const isCompleted = n < 11;
              const isCurrent = n === 11;
              return (
                <div key={n} className='flex items-center'>
                  <button onClick={() => goToPaso(n)} title={'Ir al paso ' + n + ' de 11'} aria-label={'Ir al paso ' + n + ' de 11'} className={'w-3 h-3 rounded-full shrink-0 border-2 flex items-center justify-center cursor-pointer hover:scale-110 transition-transform ' + (isCompleted ? 'bg-[#1d2fdc] border-[#1d2fdc]' : isCurrent ? 'bg-[#7c3aed] border-[#7c3aed] shadow-[0_0_0_3px_rgba(124,58,237,0.3)]' : 'bg-white border-slate-300')}>
                    {isCompleted ? <svg width='7' height='7' viewBox='0 0 24 24' fill='none' stroke='white' strokeWidth='4' strokeLinecap='round' strokeLinejoin='round'><path d='M5 13l4 4L19 7' /></svg> : null}
                  </button>
                  {n < 11 && <div className={'w-3 h-[2px] ' + (n < 11 ? 'bg-[#1d2fdc]' : 'bg-slate-200')} />}
                </div>
              );
            })}
          </div>
          <p className='text-center text-[12px] text-slate-500 mt-2'>Paso 11 de 11</p>

          <div className='mt-4 flex items-center gap-2'>
            <svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='#7c3aed' strokeWidth='2'><path d='M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' /><polyline points='9,12 11,14 15,10' /></svg>
            <span className='text-[11.5px] text-slate-600'>Tu información está protegida y sincronizada en todos los dispositivos.</span>
          </div>
        </div>
      </div>
    );
  }
  return null;
}

function Sparkles(props: any) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
    </svg>
  );
}
