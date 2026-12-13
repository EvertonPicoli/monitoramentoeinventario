import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from '@microsoft/signalr';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Gauge,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  Power,
  RefreshCw,
  Terminal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api, getAccessToken, getApiBaseUrl } from '@/lib/api';
import { cn } from '@/lib/format';
import type {
  DeviceDetail,
  DeviceDetailEnvelope,
  RemoteFrame,
  RemoteInputEvent,
  RemoteMonitorInfo,
  RemoteMouseButton,
  RemoteSessionStartResult,
  RemoteStreamSettings,
} from '@/types/api';

type ConsoleConnectionState = 'connecting' | 'connected' | 'unavailable' | 'ended';

const QUALITY_OPTIONS = [
  { label: 'Baixa (45%)', value: 45, scalePercent: 75 },
  { label: 'Média (65%)', value: 65, scalePercent: 85 },
  { label: 'Alta (85%)', value: 85, scalePercent: 100 },
] as const;

const FPS_OPTIONS = [5, 10, 15, 20] as const;

const INITIAL_SETTINGS: RemoteStreamSettings = {
  quality: 65,
  maxFps: 10,
  scalePercent: 85,
  monitorIndex: 0,
};

function mapMouseButton(button: number): RemoteMouseButton {
  if (button === 2) return 'Right';
  if (button === 1) return 'Middle';
  return 'Left';
}

function resolveVirtualKeyCode(e: React.KeyboardEvent): number {
  if (e.keyCode && e.keyCode > 0) return e.keyCode;
  const codeMap: Record<string, number> = {
    Backspace: 0x08,
    Tab: 0x09,
    Enter: 0x0d,
    ShiftLeft: 0x10,
    ShiftRight: 0x10,
    ControlLeft: 0x11,
    ControlRight: 0x11,
    AltLeft: 0x12,
    AltRight: 0x12,
    Pause: 0x13,
    CapsLock: 0x14,
    Escape: 0x1b,
    Space: 0x20,
    PageUp: 0x21,
    PageDown: 0x22,
    End: 0x23,
    Home: 0x24,
    ArrowLeft: 0x25,
    ArrowUp: 0x26,
    ArrowRight: 0x27,
    ArrowDown: 0x28,
    Insert: 0x2d,
    Delete: 0x2e,
    MetaLeft: 0x5b,
    MetaRight: 0x5c,
  };
  if (codeMap[e.code]) return codeMap[e.code];
  if (e.key.length === 1) return e.key.toUpperCase().charCodeAt(0);
  return 0;
}

export function RemoteAccessPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const connectionRef = useRef<HubConnection | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const settingsRef = useRef<RemoteStreamSettings>(INITIAL_SETTINGS);
  const lastMouseMoveTsRef = useRef<number>(0);

  // Controle de decodificação de frames sem acúmulo de fila
  const imageDecoderRef = useRef<HTMLImageElement | null>(null);
  const isDecodingRef = useRef<boolean>(false);
  const pendingFrameRef = useRef<RemoteFrame | null>(null);
  const frameTimestampsRef = useRef<number[]>([]);

  const [connectionState, setConnectionState] = useState<ConsoleConnectionState>('connecting');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [reconnectToken, setReconnectToken] = useState(0);

  const [deviceHostname, setDeviceHostname] = useState<string>('');
  const [settings, setSettings] = useState<RemoteStreamSettings>(INITIAL_SETTINGS);
  const [monitors, setMonitors] = useState<RemoteMonitorInfo[]>([]);
  const [resolution, setResolution] = useState<{ width: number; height: number } | null>(null);
  const [actualFps, setActualFps] = useState<number>(0);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [hasReceivedFrame, setHasReceivedFrame] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isCanvasFocused, setIsCanvasFocused] = useState<boolean>(false);

  // Busca dados básicos do equipamento para cabeçalho e fallback
  const deviceQuery = useQuery({
    queryKey: ['device-detail', id],
    queryFn: async (): Promise<DeviceDetail> => {
      const raw = await api.get<DeviceDetailEnvelope | DeviceDetail>(`/api/v1/devices/${id}`);
      return raw && typeof raw === 'object' && 'device' in raw && raw.device
        ? raw.device
        : (raw as DeviceDetail);
    },
    enabled: Boolean(id),
  });

  const displayTitle =
    deviceHostname ||
    deviceQuery.data?.displayName ||
    deviceQuery.data?.hostname ||
    'Equipamento Remoto';
  const deviceIp = deviceQuery.data?.primaryIpAddress || deviceQuery.data?.ipAddress;

  // Atualiza FPS real recebido a cada 500ms
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = performance.now();
      const recent = frameTimestampsRef.current.filter((ts) => now - ts <= 1000);
      frameTimestampsRef.current = recent;
      setActualFps(recent.length);
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  // Sincroniza estado de Tela Cheia
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Renderização de frame JPEG no canvas preservando proporção
  const renderFrame = useCallback((frame: RemoteFrame) => {
    const canvas = canvasRef.current;
    if (!canvas || !frame.imageBase64) return;

    if (isDecodingRef.current) {
      pendingFrameRef.current = frame;
      return;
    }

    isDecodingRef.current = true;

    if (!imageDecoderRef.current) {
      imageDecoderRef.current = new Image();
    }
    const img = imageDecoderRef.current;

    img.onload = () => {
      const targetCanvas = canvasRef.current;
      if (targetCanvas) {
        const w = frame.width || img.naturalWidth;
        const h = frame.height || img.naturalHeight;
        if (w > 0 && h > 0) {
          if (targetCanvas.width !== w || targetCanvas.height !== h) {
            targetCanvas.width = w;
            targetCanvas.height = h;
            setResolution({ width: w, height: h });
          }
          const ctx = targetCanvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);
          }
        }
      }

      isDecodingRef.current = false;
      const queued = pendingFrameRef.current;
      if (queued) {
        pendingFrameRef.current = null;
        renderFrame(queued);
      }
    };

    img.onerror = () => {
      isDecodingRef.current = false;
      pendingFrameRef.current = null;
    };

    const mimeFormat = frame.format?.toLowerCase() === 'png' ? 'png' : 'jpeg';
    img.src = `data:image/${mimeFormat};base64,${frame.imageBase64}`;
  }, []);

  // Envia evento de entrada (mouse/teclado) pelo SignalR
  const sendInput = useCallback((event: Omit<RemoteInputEvent, 'sessionId'>) => {
    const conn = connectionRef.current;
    const sessionId = sessionIdRef.current;
    if (!conn || !sessionId || conn.state !== HubConnectionState.Connected) return;

    const payload: RemoteInputEvent = {
      sessionId,
      normalizedX: 0,
      normalizedY: 0,
      button: 'Left',
      wheelDelta: 0,
      virtualKeyCode: 0,
      key: null,
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
      ...event,
    };

    void conn.invoke('SendInput', payload).catch(() => {
      // ignora erro transitório em eventos de alta frequência
    });
  }, []);

  // Atualiza configurações de stream em tempo real sem desconectar
  const applyStreamSettings = useCallback((partial: Partial<RemoteStreamSettings>) => {
    setSettings((prev) => {
      const next: RemoteStreamSettings = { ...prev, ...partial };
      settingsRef.current = next;

      const conn = connectionRef.current;
      const sessionId = sessionIdRef.current;
      if (conn && sessionId && conn.state === HubConnectionState.Connected) {
        void conn.invoke('UpdateStreamSettings', sessionId, next).catch(() => {
          setInlineError('Não foi possível aplicar as configurações de transmissão.');
        });
      }
      return next;
    });
  }, []);

  // Desconectar manualmente
  const handleDisconnect = useCallback(async () => {
    const conn = connectionRef.current;
    const sessionId = sessionIdRef.current;
    sessionIdRef.current = null;

    if (conn) {
      if (sessionId && conn.state === HubConnectionState.Connected) {
        try {
          await conn.invoke('EndSession', sessionId, 'Encerrado pelo operador');
        } catch {
          // ignora erro ao encerrar
        }
      }
      try {
        await conn.stop();
      } catch {
        // ignora erro ao parar conexão
      }
      connectionRef.current = null;
    }

    setConnectionState('ended');
    setStatusMessage('Sessão remota encerrada com segurança pelo operador.');
  }, []);

  // Voltar ao equipamento encerrando a sessão se ativa
  const handleBackToDevice = useCallback(async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignora
      }
    }
    const conn = connectionRef.current;
    const sessionId = sessionIdRef.current;
    sessionIdRef.current = null;

    if (conn) {
      if (sessionId && conn.state === HubConnectionState.Connected) {
        await conn.invoke('EndSession', sessionId, 'Operador retornou ao equipamento').catch(() => {});
      }
      await conn.stop().catch(() => {});
      connectionRef.current = null;
    }

    navigate(id ? `/devices/${id}` : '/devices');
  }, [id, navigate]);

  // Conexão SignalR automática ao montar ou ao clicar em "Tentar Conectar Novamente"
  useEffect(() => {
    if (!id) return;

    let cancelled = false;
    setConnectionState('connecting');
    setStatusMessage('Estabelecendo canal seguro com o agente Windows...');
    setInlineError(null);
    setHasReceivedFrame(false);
    setResolution(null);
    setLatencyMs(null);
    frameTimestampsRef.current = [];
    sessionIdRef.current = null;

    const hubUrl = `${getApiBaseUrl()}/hubs/remote`;
    const connection = new HubConnectionBuilder()
      .withUrl(hubUrl, {
        accessTokenFactory: () => getAccessToken() ?? '',
      })
      .withAutomaticReconnect([0, 2000, 5000, 10000])
      .configureLogging(LogLevel.Warning)
      .build();

    connectionRef.current = connection;

    connection.on('ReceiveFrame', (frame: RemoteFrame) => {
      if (cancelled) return;
      const nowPerf = performance.now();
      frameTimestampsRef.current.push(nowPerf);

      if (frame.timestampUtc) {
        const parsed = Date.parse(frame.timestampUtc);
        if (!Number.isNaN(parsed)) {
          const diff = Math.max(0, Math.min(9999, Date.now() - parsed));
          setLatencyMs(Math.round(diff));
        }
      }

      setHasReceivedFrame(true);
      renderFrame(frame);
    });

    connection.on('ReceiveMonitors', (monitorList: RemoteMonitorInfo[]) => {
      if (cancelled || !Array.isArray(monitorList)) return;
      setMonitors(monitorList);
    });

    connection.on('SessionEnded', (payload?: string | { sessionId?: string; reason?: string }) => {
      if (cancelled) return;
      const reason =
        typeof payload === 'string'
          ? payload
          : payload?.reason || 'A sessão remota foi encerrada.';
      sessionIdRef.current = null;
      setConnectionState('ended');
      setStatusMessage(reason);
    });

    connection.on('SessionError', (payload?: string | { message?: string }) => {
      if (cancelled) return;
      const message =
        typeof payload === 'string'
          ? payload
          : payload?.message || 'Erro durante a sessão de acesso remoto.';
      setInlineError(message);
    });

    connection.onreconnecting(() => {
      if (cancelled) return;
      setConnectionState('connecting');
      setStatusMessage('Reconectando ao canal remoto...');
    });

    connection.onreconnected(async () => {
      if (cancelled) return;
      try {
        const result = await connection.invoke<RemoteSessionStartResult>(
          'StartSession',
          id,
          settingsRef.current
        );
        if (cancelled) return;
        if (result.status === 'Failed' || result.status === 'Rejected') {
          setConnectionState('unavailable');
          setStatusMessage(
            result.message || 'O agente Windows não está disponível no canal remoto.'
          );
        } else {
          sessionIdRef.current = result.sessionId;
          if (result.deviceHostname) setDeviceHostname(result.deviceHostname);
          setConnectionState('connected');
          setStatusMessage(null);
        }
      } catch (err) {
        if (!cancelled) {
          setConnectionState('unavailable');
          setStatusMessage(
            err instanceof Error ? err.message : 'Falha ao restabelecer a sessão remota.'
          );
        }
      }
    });

    connection.onclose(() => {
      if (!cancelled && sessionIdRef.current) {
        sessionIdRef.current = null;
        setConnectionState('ended');
        setStatusMessage('Conexão com o servidor remoto encerrada.');
      }
    });

    const connectAndStart = async () => {
      try {
        await connection.start();
        if (cancelled) {
          await connection.stop().catch(() => {});
          return;
        }

        const result = await connection.invoke<RemoteSessionStartResult>(
          'StartSession',
          id,
          settingsRef.current
        );

        if (cancelled) return;

        if (result.deviceHostname) {
          setDeviceHostname(result.deviceHostname);
        }

        if (result.status === 'Failed' || result.status === 'Rejected') {
          setConnectionState('unavailable');
          setStatusMessage(
            result.message ||
              'O agente Windows deste equipamento não está conectado ao canal de acesso remoto.'
          );
          return;
        }

        sessionIdRef.current = result.sessionId;
        setConnectionState('connected');
        setStatusMessage(null);
        window.setTimeout(() => viewportRef.current?.focus(), 100);
      } catch (err) {
        if (cancelled) return;
        setConnectionState('unavailable');
        setStatusMessage(
          err instanceof Error
            ? err.message
            : 'Não foi possível estabelecer conexão com o hub de acesso remoto.'
        );
      }
    };

    void connectAndStart();

    return () => {
      cancelled = true;
      const activeSessionId = sessionIdRef.current;
      sessionIdRef.current = null;
      connectionRef.current = null;

      if (activeSessionId && connection.state === HubConnectionState.Connected) {
        void connection
          .invoke('EndSession', activeSessionId, 'Operador encerrou a janela')
          .catch(() => {})
          .finally(() => {
            void connection.stop().catch(() => {});
          });
      } else {
        void connection.stop().catch(() => {});
      }
    };
  }, [id, reconnectToken, renderFrame]);

  // Cálculo de coordenadas normalizadas (0..1) em relação ao canvas renderizado
  const getNormalizedCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const normalizedX = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const normalizedY = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return { normalizedX, normalizedY };
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (connectionState !== 'connected') return;
    const now = performance.now();
    if (now - lastMouseMoveTsRef.current < 40) return;
    lastMouseMoveTsRef.current = now;

    const coords = getNormalizedCoords(e);
    if (!coords) return;
    sendInput({
      inputType: 'MouseMove',
      normalizedX: coords.normalizedX,
      normalizedY: coords.normalizedY,
    });
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (connectionState !== 'connected') return;
    e.preventDefault();
    viewportRef.current?.focus();

    const coords = getNormalizedCoords(e);
    if (!coords) return;
    sendInput({
      inputType: 'MouseDown',
      normalizedX: coords.normalizedX,
      normalizedY: coords.normalizedY,
      button: mapMouseButton(e.button),
    });
  };

  const handleCanvasMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (connectionState !== 'connected') return;
    e.preventDefault();

    const coords = getNormalizedCoords(e);
    if (!coords) return;
    sendInput({
      inputType: 'MouseUp',
      normalizedX: coords.normalizedX,
      normalizedY: coords.normalizedY,
      button: mapMouseButton(e.button),
    });
  };

  const handleCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (connectionState !== 'connected') return;
    e.preventDefault();

    const coords = getNormalizedCoords(e);
    if (!coords) return;
    const wheelDelta = e.deltaY < 0 ? 120 : -120;
    sendInput({
      inputType: 'MouseWheel',
      normalizedX: coords.normalizedX,
      normalizedY: coords.normalizedY,
      wheelDelta,
    });
  };

  const handleViewportKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (connectionState !== 'connected') return;
    e.preventDefault();
    e.stopPropagation();

    sendInput({
      inputType: 'KeyDown',
      virtualKeyCode: resolveVirtualKeyCode(e),
      key: e.key,
      ctrl: e.ctrlKey,
      alt: e.altKey,
      shift: e.shiftKey,
      meta: e.metaKey,
    });
  };

  const handleViewportKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (connectionState !== 'connected') return;
    e.preventDefault();
    e.stopPropagation();

    sendInput({
      inputType: 'KeyUp',
      virtualKeyCode: resolveVirtualKeyCode(e),
      key: e.key,
      ctrl: e.ctrlKey,
      alt: e.altKey,
      shift: e.shiftKey,
      meta: e.metaKey,
    });
  };

  const sendSpecialKey = (label: 'Win' | 'Alt+Tab' | 'Escape') => {
    if (connectionState !== 'connected') return;
    viewportRef.current?.focus();

    if (label === 'Win') {
      sendInput({ inputType: 'SpecialKey', key: 'Win', virtualKeyCode: 0x5b, meta: true });
    } else if (label === 'Alt+Tab') {
      sendInput({ inputType: 'SpecialKey', key: 'Alt+Tab', virtualKeyCode: 0x09, alt: true });
    } else {
      sendInput({ inputType: 'SpecialKey', key: 'Escape', virtualKeyCode: 0x1b });
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await (containerRef.current ?? document.documentElement).requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignora restrição de fullscreen do navegador
    }
  };

  const statusBadge = {
    connecting: {
      label: 'Conectando...',
      classes: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
      dot: 'bg-sky-400 animate-pulse',
    },
    connected: {
      label: 'Conectado',
      classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      dot: 'bg-emerald-400 animate-pulse',
    },
    unavailable: {
      label: 'Agente Indisponível',
      classes: 'border-red-500/40 bg-red-500/15 text-red-300',
      dot: 'bg-red-400',
    },
    ended: {
      label: 'Encerrado',
      classes: 'border-slate-600 bg-slate-800 text-slate-300',
      dot: 'bg-slate-400',
    },
  }[connectionState];

  return (
    <div
      ref={containerRef}
      className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100 select-none"
    >
      {/* Barra Superior Corporativa Compacta */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-900/95 px-3 py-2 backdrop-blur">
        {/* Esquerda: Voltar + Equipamento + Status + Telemetria do Stream */}
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleBackToDevice()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700"
            title="Voltar para o equipamento"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Voltar</span>
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <Monitor className="h-4 w-4 shrink-0 text-brand-400" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate font-mono text-sm font-bold text-white">
                  {displayTitle}
                </h1>
                {deviceIp && (
                  <span className="hidden font-mono text-[11px] text-slate-400 md:inline">
                    {deviceIp}
                  </span>
                )}
              </div>
            </div>
          </div>

          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
              statusBadge.classes
            )}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', statusBadge.dot)} />
            {statusBadge.label}
          </span>

          {/* Indicadores ao vivo: Resolução, FPS real e Latência */}
          <div className="hidden items-center gap-3 border-l border-slate-800 pl-3 font-mono text-[11px] text-slate-400 lg:flex">
            <span className="inline-flex items-center gap-1" title="Resolução recebida">
              <Monitor className="h-3 w-3 text-slate-500" />
              <span className="tabular-nums text-slate-200">
                {resolution ? `${resolution.width}×${resolution.height}` : '—'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1" title="Taxa de quadros real recebida">
              <Gauge className="h-3 w-3 text-slate-500" />
              <span className="tabular-nums text-slate-200">{actualFps} FPS</span>
            </span>
            <span className="inline-flex items-center gap-1" title="Latência estimada do frame">
              <Activity className="h-3 w-3 text-slate-500" />
              <span
                className={cn(
                  'tabular-nums',
                  latencyMs != null && latencyMs > 300
                    ? 'text-amber-400'
                    : latencyMs != null
                      ? 'text-emerald-400'
                      : 'text-slate-400'
                )}
              >
                {latencyMs != null ? `${latencyMs} ms` : '—'}
              </span>
            </span>
          </div>
        </div>

        {/* Direita: Controles em Tempo Real */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Qualidade */}
          <label className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-400">
            <span className="hidden xl:inline">Qualidade</span>
            <select
              aria-label="Qualidade da imagem"
              value={settings.quality}
              disabled={connectionState !== 'connected'}
              onChange={(e) => {
                const selected = QUALITY_OPTIONS.find((q) => q.value === Number(e.target.value));
                if (selected) {
                  applyStreamSettings({
                    quality: selected.value,
                    scalePercent: selected.scalePercent,
                  });
                }
              }}
              className="bg-transparent font-medium text-slate-100 focus:outline-none disabled:opacity-50"
            >
              {QUALITY_OPTIONS.map((q) => (
                <option key={q.value} value={q.value} className="bg-slate-900 text-slate-100">
                  {q.label}
                </option>
              ))}
            </select>
          </label>

          {/* FPS */}
          <label className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-400">
            <span>FPS</span>
            <select
              aria-label="FPS máximo"
              value={settings.maxFps}
              disabled={connectionState !== 'connected'}
              onChange={(e) => applyStreamSettings({ maxFps: Number(e.target.value) })}
              className="bg-transparent font-mono font-medium text-slate-100 focus:outline-none disabled:opacity-50"
            >
              {FPS_OPTIONS.map((fps) => (
                <option key={fps} value={fps} className="bg-slate-900 text-slate-100">
                  {fps}
                </option>
              ))}
            </select>
          </label>

          {/* Seletor dinâmico de Monitor */}
          {monitors.length > 0 && (
            <label className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-400">
              <Monitor className="h-3 w-3 text-slate-400" />
              <select
                aria-label="Selecionar monitor"
                value={settings.monitorIndex}
                disabled={connectionState !== 'connected'}
                onChange={(e) => applyStreamSettings({ monitorIndex: Number(e.target.value) })}
                className="max-w-[170px] bg-transparent font-medium text-slate-100 focus:outline-none disabled:opacity-50"
              >
                {monitors.map((m) => (
                  <option key={m.index} value={m.index} className="bg-slate-900 text-slate-100">
                    Monitor {m.index + 1}
                    {m.isPrimary ? ' (Principal)' : ''} · {m.width}×{m.height}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Atalhos Rápidos */}
          <div className="hidden items-center gap-1 border-l border-slate-800 pl-2 sm:flex">
            <button
              type="button"
              disabled={connectionState !== 'connected'}
              onClick={() => sendSpecialKey('Win')}
              className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-[11px] font-semibold text-slate-200 transition hover:border-brand-500/60 hover:bg-slate-700 disabled:opacity-40"
              title="Enviar tecla Windows"
            >
              Win
            </button>
            <button
              type="button"
              disabled={connectionState !== 'connected'}
              onClick={() => sendSpecialKey('Alt+Tab')}
              className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-[11px] font-semibold text-slate-200 transition hover:border-brand-500/60 hover:bg-slate-700 disabled:opacity-40"
              title="Enviar Alt+Tab"
            >
              Alt+Tab
            </button>
            <button
              type="button"
              disabled={connectionState !== 'connected'}
              onClick={() => sendSpecialKey('Escape')}
              className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-[11px] font-semibold text-slate-200 transition hover:border-brand-500/60 hover:bg-slate-700 disabled:opacity-40"
              title="Enviar tecla Esc"
            >
              Esc
            </button>
          </div>

          {/* Tela Cheia */}
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700"
            title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>

          {/* Desconectar */}
          {connectionState === 'connected' || connectionState === 'connecting' ? (
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500/40"
            >
              <Power className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Desconectar</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setReconnectToken((v) => v + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Reconectar</span>
            </button>
          )}
        </div>
      </header>

      {/* Aviso inline discreto de erro */}
      {inlineError && (
        <div className="flex items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-950/60 px-4 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{inlineError}</span>
          </div>
          <button
            type="button"
            onClick={() => setInlineError(null)}
            className="text-amber-300 hover:text-white"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Viewport Principal do Console Remoto */}
      <main
        ref={viewportRef}
        tabIndex={0}
        onFocus={() => setIsCanvasFocused(true)}
        onBlur={() => setIsCanvasFocused(false)}
        onKeyDown={handleViewportKeyDown}
        onKeyUp={handleViewportKeyUp}
        className="relative flex flex-1 items-center justify-center overflow-hidden bg-slate-950 p-2 outline-none"
      >
        {/* Canvas de vídeo remoto */}
        <canvas
          ref={canvasRef}
          onMouseMove={handleCanvasMouseMove}
          onMouseDown={handleCanvasMouseDown}
          onMouseUp={handleCanvasMouseUp}
          onWheel={handleCanvasWheel}
          onContextMenu={(e) => e.preventDefault()}
          className={cn(
            'max-h-full max-w-full cursor-crosshair rounded border border-slate-800/80 bg-black shadow-2xl',
            connectionState === 'connected' && hasReceivedFrame ? 'block' : 'hidden'
          )}
        />

        {/* Overlay: Conectando ou aguardando primeiro frame */}
        {(connectionState === 'connecting' ||
          (connectionState === 'connected' && !hasReceivedFrame)) && (
          <div className="flex max-w-md flex-col items-center gap-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
            <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600/15 text-brand-400">
              <Wifi className="h-7 w-7 animate-pulse" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {connectionState === 'connecting'
                  ? 'Conectando ao Equipamento...'
                  : 'Aguardando primeiro quadro de vídeo...'}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                {statusMessage ||
                  'Negociando sessão remota direta com o agente Windows em tempo real.'}
              </p>
            </div>
            <div className="h-1 w-48 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-brand-500" />
            </div>
          </div>
        )}

        {/* Overlay: Agente Indisponível */}
        {connectionState === 'unavailable' && (
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/95 p-7 shadow-2xl">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-400">
                <WifiOff className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-white">
                  Agente Indisponível para Acesso Remoto
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {statusMessage ||
                    'O computador não está conectado ao canal de acesso remoto no momento.'}
                </p>
              </div>
            </div>

            <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/80 p-4 text-xs text-slate-300">
              <div className="flex items-center gap-2 font-semibold text-slate-200">
                <Terminal className="h-3.5 w-3.5 text-brand-400" />
                <span>Como habilitar o agente neste computador</span>
              </div>
              <ol className="mt-2.5 list-decimal space-y-1.5 pl-4 text-slate-400">
                <li>
                  Verifique se o serviço <code className="font-mono text-slate-200">InfraWatchAgent</code> está em execução no Windows (ou inicie o executável do agente).
                </li>
                <li>
                  No PowerShell como Administrador, execute:{' '}
                  <code className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
                    Start-Service InfraWatchAgent
                  </code>
                </li>
                <li>
                  Confirme que o equipamento possui acesso de rede ao servidor InfraWatch via WebSocket (<code className="font-mono text-slate-200">/hubs/remote</code>).
                </li>
              </ol>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => void handleBackToDevice()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
              >
                Voltar ao Equipamento
              </button>
              <button
                type="button"
                onClick={() => setReconnectToken((v) => v + 1)}
                className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Tentar Conectar Novamente
              </button>
            </div>
          </div>
        )}

        {/* Overlay: Sessão Encerrada */}
        {connectionState === 'ended' && (
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/95 p-7 text-center shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800 text-slate-300">
              <Power className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-white">Sessão Remota Encerrada</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              {statusMessage || 'A conexão remota foi finalizada.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleBackToDevice()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
              >
                Voltar ao Equipamento
              </button>
              <button
                type="button"
                onClick={() => setReconnectToken((v) => v + 1)}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Conectar Novamente
              </button>
            </div>
          </div>
        )}

        {/* Indicador discreto de captura de teclado */}
        {connectionState === 'connected' && hasReceivedFrame && (
          <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full border border-slate-800/90 bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-400 backdrop-blur">
            <Keyboard
              className={cn(
                'h-3 w-3',
                isCanvasFocused ? 'text-emerald-400' : 'text-slate-500'
              )}
            />
            <span>
              {isCanvasFocused
                ? 'Teclado e mouse ativos na tela remota'
                : 'Clique na tela para capturar teclado'}
            </span>
          </div>
        )}
      </main>
    </div>
  );
}
