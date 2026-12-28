import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebRtcRemote, type WebRtcConnectionState } from '@/hooks/useWebRtcRemote';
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
  ArrowUp,
  CheckCircle2,
  Download,
  FileText,
  Folder,
  FolderOpen,
  Gauge,
  HardDrive,
  Home,
  Keyboard,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Power,
  RefreshCw,
  Sliders,
  Terminal,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api, getAccessToken, getApiBaseUrl } from '@/lib/api';
import { cn, formatBytes, formatDateTime } from '@/lib/format';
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

type StreamPresetId = 'fluid' | 'balanced' | 'sharp' | 'uhd';

interface StreamPreset {
  id: StreamPresetId;
  label: string;
  quality: number;
  maxFps: number;
  scalePercent: number;
}

const STREAM_PRESETS: readonly StreamPreset[] = [
  { id: 'fluid', label: 'Fluido (25 FPS)', quality: 55, maxFps: 25, scalePercent: 75 },
  { id: 'balanced', label: 'Equilibrado (20 FPS)', quality: 68, maxFps: 20, scalePercent: 80 },
  { id: 'sharp', label: 'Alta Nitidez (15 FPS)', quality: 85, maxFps: 15, scalePercent: 100 },
  { id: 'uhd', label: 'Ultra HD (30 FPS)', quality: 80, maxFps: 30, scalePercent: 100 },
] as const;

const QUALITY_OPTIONS = [
  { label: '45%', value: 45 },
  { label: '55%', value: 55 },
  { label: '68%', value: 68 },
  { label: '80%', value: 80 },
  { label: '85%', value: 85 },
] as const;

const FPS_OPTIONS = [5, 10, 15, 20, 25, 30] as const;

const SCALE_OPTIONS = [60, 75, 80, 85, 100] as const;

const INITIAL_SETTINGS: RemoteStreamSettings = {
  quality: 68,
  maxFps: 20,
  scalePercent: 80,
  monitorIndex: 0,
};

const STREAM_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB

interface RemoteFileInitResponse {
  transferId: string;
  chunkUploadUrl: string;
  downloadUrl: string;
  downloadToken: string;
}

interface RemoteFileStatusResponse {
  transferId: string;
  status: string;
  bytesReceived: number;
  totalSizeBytes: number;
  errorMessage?: string | null;
}

interface UploadProgressState {
  fileName: string;
  percent: number;
  bytesSent: number;
  totalBytes: number;
  speedMBps: number;
}

interface DownloadProgressState {
  fileName: string;
  percent: number;
  bytesReceived: number;
  totalBytes: number;
}

function resolveApiUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const base = getApiBaseUrl().replace(/\/+$/, '');
  const path = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${base}${path}`;
}

interface RemoteFileEntry {
  name: string;
  fullPath: string;
  isDirectory: boolean;
  isDrive?: boolean;
  sizeBytes: number;
  lastModifiedUtc?: string | null;
}

interface RemoteFileListPayload {
  sessionId?: string;
  currentPath?: string;
  parentPath?: string | null;
  entries?: RemoteFileEntry[];
  error?: string | null;
}

interface RemoteFileChunkPayload {
  sessionId?: string;
  transferId?: string;
  fileName?: string;
  chunkIndex: number;
  totalChunks: number;
  dataBase64?: string;
  fileSize?: number;
}

interface RemoteFileTransferResultPayload {
  sessionId?: string;
  transferId?: string;
  success: boolean;
  message?: string | null;
  fileName?: string | null;
  direction?: string | null;
}

interface ActiveDownloadState {
  fileName: string;
  chunks: Uint8Array[];
  totalChunks: number;
  receivedCount: number;
  fileSize: number;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const length = binary.length;
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getParentDirectoryPath(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '');
  if (!normalized) return '';
  // Raiz de unidade Windows, ex: "C:"
  if (/^[a-zA-Z]:$/.test(normalized)) return '';
  const lastSep = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  if (lastSep < 0) return '';
  const parent = normalized.slice(0, lastSep);
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`;
  return parent;
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  return new Blob([base64ToUint8Array(base64) as BlobPart], { type: mimeType });
}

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
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const connectionRef = useRef<HubConnection | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const [hubConnection, setHubConnection] = useState<HubConnection | null>(null);
  const [webRtcSessionId, setWebRtcSessionId] = useState<string | null>(null);
  const settingsRef = useRef<RemoteStreamSettings>(INITIAL_SETTINGS);
  const lastMouseMoveTsRef = useRef<number>(0);

  // Controle de decodificação assíncrona GPU (createImageBitmap) com drop-oldest queue (tamanho 1)
  const isDecodingRef = useRef<boolean>(false);
  const pendingFrameRef = useRef<RemoteFrame | null>(null);
  const readyBitmapRef = useRef<{ bitmap: ImageBitmap; width: number; height: number } | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const canvasCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const hasReceivedFrameRef = useRef<boolean>(false);
  const hasRtpStreamRef = useRef<boolean>(false);
  const videoFrameSamplesRef = useRef<Array<{ ts: number; frames: number }>>([]);
  const webRtcStateRef = useRef<WebRtcConnectionState>('idle');
  const webRtcRttMsRef = useRef<number | null>(null);
  const latestLatencyMsRef = useRef<number | null>(null);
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
  const [hasRtpStream, setHasRtpStream] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isCanvasFocused, setIsCanvasFocused] = useState<boolean>(false);

  // Estado do painel de Transferência de Arquivos
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currentPathRef = useRef<string>('');
  const activeDownloadsRef = useRef<Map<string, ActiveDownloadState>>(new Map());
  const [isFilesOpen, setIsFilesOpen] = useState<boolean>(false);
  const [currentPath, setCurrentPath] = useState<string>('');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [fileEntries, setFileEntries] = useState<RemoteFileEntry[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState<boolean>(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [transferBanner, setTransferBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const downloadPollTimerRef = useRef<number | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressState | null>(null);

  // Busca dados básicos do equipamento para cabeçalho e fallback (chave isolada para não conflitar com DeviceDetailEnvelope)
  const deviceQuery = useQuery({
    queryKey: ['remote-device-info', id],
    queryFn: async (): Promise<DeviceDetail> => {
      const raw = await api.get<DeviceDetailEnvelope | DeviceDetail>(`/api/v1/devices/${id}`);
      return raw && typeof raw === 'object' && 'device' in raw && raw.device
        ? raw.device
        : (raw as DeviceDetail);
    },
    enabled: Boolean(id),
  });

  const displayTitle =
    deviceQuery.data?.displayName ||
    deviceHostname ||
    deviceQuery.data?.hostname ||
    'Equipamento Remoto';
  const deviceIp = deviceQuery.data?.primaryIpAddress || deviceQuery.data?.ipAddress;

  const resetRtpVideo = useCallback(() => {
    hasRtpStreamRef.current = false;
    setHasRtpStream(false);
    videoFrameSamplesRef.current = [];
    const video = videoRef.current;
    if (video) {
      video.onloadedmetadata = null;
      video.onresize = null;
      video.onloadeddata = null;
      video.onplaying = null;
      if (video.srcObject) {
        video.srcObject = null;
      }
    }
  }, []);

  // Atualiza FPS real e latência a cada 500ms (evita re-renders React a 25-30Hz)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = performance.now();

      if (hasRtpStreamRef.current && videoRef.current) {
        const totalFrames = videoRef.current.getVideoPlaybackQuality?.()?.totalVideoFrames;
        if (typeof totalFrames === 'number') {
          const samples = videoFrameSamplesRef.current;
          samples.push({ ts: now, frames: totalFrames });
          while (samples.length > 2 && now - samples[1].ts >= 950) {
            samples.shift();
          }
          if (samples.length >= 2) {
            const oldest = samples[0];
            const elapsedSec = (now - oldest.ts) / 1000;
            const deltaFrames = Math.max(0, totalFrames - oldest.frames);
            setActualFps(elapsedSec > 0 ? Math.round(deltaFrames / elapsedSec) : 0);
          }
        }
      } else {
        videoFrameSamplesRef.current = [];
        const recent = frameTimestampsRef.current.filter((ts) => now - ts <= 1000);
        frameTimestampsRef.current = recent;
        setActualFps(recent.length);
      }

      if (webRtcStateRef.current === 'p2p' && webRtcRttMsRef.current !== null) {
        setLatencyMs(webRtcRttMsRef.current);
      } else if (webRtcStateRef.current !== 'p2p') {
        setLatencyMs(latestLatencyMsRef.current);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  // Limpeza de recursos GPU/rAF ao desmontar o componente
  useEffect(() => {
    const videoEl = videoRef.current;
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (readyBitmapRef.current) {
        readyBitmapRef.current.bitmap.close();
        readyBitmapRef.current = null;
      }
      if (downloadPollTimerRef.current !== null) {
        window.clearInterval(downloadPollTimerRef.current);
        downloadPollTimerRef.current = null;
      }
      if (videoEl) {
        videoEl.srcObject = null;
      }
      pendingFrameRef.current = null;
    };
  }, []);

  // Sincroniza estado de Tela Cheia
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Desenha o bitmap pronto no próximo vsync via requestAnimationFrame e libera memória GPU imediatamente
  const scheduleCanvasPaint = useCallback(() => {
    if (rafIdRef.current !== null) return;

    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      const ready = readyBitmapRef.current;
      readyBitmapRef.current = null;
      if (!ready) return;

      const { bitmap, width, height } = ready;
      try {
        const targetCanvas = canvasRef.current;
        if (!targetCanvas) return;

        const w = width || bitmap.width;
        const h = height || bitmap.height;
        if (w <= 0 || h <= 0) return;

        if (targetCanvas.width !== w || targetCanvas.height !== h) {
          targetCanvas.width = w;
          targetCanvas.height = h;
          if (!hasRtpStreamRef.current) {
            setResolution({ width: w, height: h });
          }
        }

        let ctx = canvasCtxRef.current;
        if (!ctx || ctx.canvas !== targetCanvas) {
          ctx = targetCanvas.getContext('2d', {
            alpha: false,
            desynchronized: true,
          });
          canvasCtxRef.current = ctx;
        }

        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'medium';
          ctx.drawImage(bitmap, 0, 0, w, h);
        }
      } finally {
        bitmap.close();
      }
    });
  }, []);

  // Decodificação assíncrona fora da main thread com createImageBitmap + drop-oldest queue (tamanho 1)
  const renderFrame = useCallback(
    (frame: RemoteFrame) => {
      if (!canvasRef.current || !frame.imageBase64) return;

      if (isDecodingRef.current) {
        // Drop-oldest: mantém apenas o frame mais recente, descartando intermediários
        pendingFrameRef.current = frame;
        return;
      }

      isDecodingRef.current = true;

      const mimeType = frame.format?.toLowerCase() === 'png' ? 'image/png' : 'image/jpeg';

      void (async () => {
        try {
          const blob = base64ToBlob(frame.imageBase64, mimeType);
          const bitmap = await createImageBitmap(blob);

          // Se um bitmap anterior ainda não foi desenhado neste vsync, libera-o antes de substituir
          if (readyBitmapRef.current) {
            readyBitmapRef.current.bitmap.close();
          }

          readyBitmapRef.current = {
            bitmap,
            width: frame.width || bitmap.width,
            height: frame.height || bitmap.height,
          };

          scheduleCanvasPaint();
        } catch {
          // ignora frame corrompido ou abortado
        } finally {
          isDecodingRef.current = false;
          const queued = pendingFrameRef.current;
          if (queued) {
            pendingFrameRef.current = null;
            renderFrame(queued);
          }
        }
      })();
    },
    [scheduleCanvasPaint]
  );

  // Envia evento de entrada (mouse/teclado) pelo SignalR em modo fire-and-forget (sem bloqueio de ACK)
  const p2pFrameSeqRef = useRef<number>(0);
  const p2pLastDrawnSeqRef = useRef<number>(0);
  const p2pIsDecodingRef = useRef<boolean>(false);
  const p2pPendingRef = useRef<{ seq: number; blob: Blob } | null>(null);
  const p2pChunkBuffersRef = useRef<Map<number, { total: number; received: number; parts: Uint8Array[] }>>(new Map());

  const handleRemoteStream = useCallback((stream: MediaStream) => {
    const video = videoRef.current;
    if (!video) return;

    video.srcObject = stream;

    const activateWhenDecoded = () => {
      if (video.srcObject !== stream) return;
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setResolution({ width: video.videoWidth, height: video.videoHeight });
        if (!hasRtpStreamRef.current) {
          hasRtpStreamRef.current = true;
          setHasRtpStream(true);
          hasReceivedFrameRef.current = true;
          setHasReceivedFrame(true);
          const initialFrames = video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
          videoFrameSamplesRef.current = [{ ts: performance.now(), frames: initialFrames }];
        }
      }
    };

    video.onloadedmetadata = () => {
      if (video.srcObject !== stream) return;
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setResolution({ width: video.videoWidth, height: video.videoHeight });
      }
      void video.play().catch(() => {});
    };

    video.onresize = () => {
      if (video.srcObject !== stream) return;
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setResolution({ width: video.videoWidth, height: video.videoHeight });
        if (video.readyState >= 2) {
          activateWhenDecoded();
        }
      }
    };

    video.onloadeddata = () => {
      activateWhenDecoded();
      void video.play().catch(() => {});
    };

    video.onplaying = () => {
      activateWhenDecoded();
    };

    void video.play().catch(() => {});
  }, []);

  const handleP2PVideoFrame = useCallback((rawData: ArrayBuffer) => {
    if (hasRtpStreamRef.current) return;
    const view = new DataView(rawData);
    let seq: number;
    let jpegBlobPart: BlobPart;

    // Detecta header chunked de 8 bytes: [uint32 seq LE][uint16 chunkIndex LE][uint16 totalChunks LE]
    if (rawData.byteLength > 8 && !(view.getUint8(0) === 0xff && view.getUint8(1) === 0xd8)) {
      seq = view.getUint32(0, true);
      if (seq <= p2pLastDrawnSeqRef.current) {
        return; // descarta imediatamente pacote antigo fora de ordem
      }
      const chunkIndex = view.getUint16(4, true);
      const totalChunks = view.getUint16(6, true);
      if (totalChunks === 0 || chunkIndex >= totalChunks) return;

      const payload = new Uint8Array(rawData, 8);
      if (totalChunks === 1) {
        jpegBlobPart = payload;
      } else {
        const buffers = p2pChunkBuffersRef.current;
        let entry = buffers.get(seq);
        if (!entry) {
          entry = { total: totalChunks, received: 0, parts: new Array<Uint8Array>(totalChunks) };
          buffers.set(seq, entry);
          // Mantém no máximo 2 frames parciais em montagem (descarta antigos imediatamente)
          if (buffers.size > 2) {
            const oldestKey = Math.min(...buffers.keys());
            buffers.delete(oldestKey);
          }
        }
        if (!entry.parts[chunkIndex]) {
          entry.parts[chunkIndex] = payload;
          entry.received++;
        }
        if (entry.received < entry.total) return; // aguarda demais chunks de 16KB
        buffers.delete(seq);
        let totalLen = 0;
        for (const p of entry.parts) totalLen += p.byteLength;
        const assembled = new Uint8Array(totalLen);
        let pos = 0;
        for (const p of entry.parts) {
          assembled.set(p, pos);
          pos += p.byteLength;
        }
        jpegBlobPart = assembled;
      }
    } else {
      seq = ++p2pFrameSeqRef.current;
      jpegBlobPart = rawData;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const blob = new Blob([jpegBlobPart], { type: 'image/jpeg' });
    const decodeAndDraw = (targetSeq: number, targetBlob: Blob) => {
      p2pIsDecodingRef.current = true;
      void createImageBitmap(targetBlob).then((bitmap) => {
        if (targetSeq <= p2pLastDrawnSeqRef.current) {
          bitmap.close();
          return;
        }
        p2pLastDrawnSeqRef.current = targetSeq;
        if (!hasReceivedFrameRef.current) {
          hasReceivedFrameRef.current = true;
          setHasReceivedFrame(true);
        }
        if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          if (!hasRtpStreamRef.current) {
            setResolution({ width: bitmap.width, height: bitmap.height });
          }
        }
        const ctx = canvasCtxRef.current || canvas.getContext('2d', { alpha: false });
        if (ctx) {
          canvasCtxRef.current = ctx;
          ctx.drawImage(bitmap, 0, 0);
          frameTimestampsRef.current.push(performance.now());
        }
        bitmap.close();
      }).catch(() => {
        // ignora frame corrompido/parcial
      }).finally(() => {
        p2pIsDecodingRef.current = false;
        const queued = p2pPendingRef.current;
        if (queued) {
          p2pPendingRef.current = null;
          decodeAndDraw(queued.seq, queued.blob);
        }
      });
    };

    if (p2pIsDecodingRef.current) {
      // Fila drop-oldest de tamanho 1: nunca empilha createImageBitmap em rajadas
      p2pPendingRef.current = { seq, blob };
      return;
    }
    decodeAndDraw(seq, blob);
  }, []);

  const { webRtcState, transportMode, rttMs, sendInputP2P } = useWebRtcRemote({
    connection: hubConnection,
    sessionId: webRtcSessionId,
    enabled: connectionState === 'connected',
    onRemoteStream: handleRemoteStream,
    onVideoFrame: handleP2PVideoFrame,
  });

  useEffect(() => {
    webRtcStateRef.current = webRtcState;
    webRtcRttMsRef.current = rttMs;
    if (webRtcState === 'fallback') {
      resetRtpVideo();
    } else if (webRtcState === 'p2p' && rttMs !== null) {
      setLatencyMs(rttMs);
    }
  }, [resetRtpVideo, rttMs, webRtcState]);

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

    if (sendInputP2P(payload)) {
      return;
    }

    void conn.send('SendInput', payload).catch(() => {
      // ignora erro transitório em eventos de alta frequência
    });
  }, [sendInputP2P]);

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
    setWebRtcSessionId(null);
    resetRtpVideo();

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
      setHubConnection(null);
    }

    setConnectionState('ended');
    setStatusMessage('Sessão remota encerrada com segurança pelo operador.');
  }, [resetRtpVideo]);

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
    setWebRtcSessionId(null);
    resetRtpVideo();

    if (conn) {
      if (sessionId && conn.state === HubConnectionState.Connected) {
        await conn.invoke('EndSession', sessionId, 'Operador retornou ao equipamento').catch(() => {});
      }
      await conn.stop().catch(() => {});
      connectionRef.current = null;
      setHubConnection(null);
    }

    navigate(id ? `/devices/${id}` : '/devices');
  }, [id, navigate, resetRtpVideo]);

  // Conexão SignalR automática ao montar ou ao clicar em "Tentar Conectar Novamente"
  useEffect(() => {
    if (!id) return;

    let cancelled = false;
    setConnectionState('connecting');
    setStatusMessage('Estabelecendo canal seguro com o agente Windows...');
    setInlineError(null);
    setHasReceivedFrame(false);
    hasReceivedFrameRef.current = false;
    resetRtpVideo();
    setResolution(null);
    setLatencyMs(null);
    latestLatencyMsRef.current = null;
    frameTimestampsRef.current = [];
    pendingFrameRef.current = null;
    p2pFrameSeqRef.current = 0;
    p2pLastDrawnSeqRef.current = 0;
    p2pIsDecodingRef.current = false;
    p2pPendingRef.current = null;
    p2pChunkBuffersRef.current.clear();
    if (readyBitmapRef.current) {
      readyBitmapRef.current.bitmap.close();
      readyBitmapRef.current = null;
    }
    sessionIdRef.current = null;
    setWebRtcSessionId(null);

    const hubUrl = `${getApiBaseUrl()}/hubs/remote`;
    const connection = new HubConnectionBuilder()
      .withUrl(hubUrl, {
        accessTokenFactory: () => getAccessToken() ?? '',
      })
      .withAutomaticReconnect([0, 2000, 5000, 10000])
      .configureLogging(LogLevel.Warning)
      .build();

    connectionRef.current = connection;
    setHubConnection(connection);

    connection.on('ReceiveFrame', (frame: RemoteFrame) => {
      if (cancelled || hasRtpStreamRef.current) return;
      const nowPerf = performance.now();
      frameTimestampsRef.current.push(nowPerf);

      if (frame.timestampUtc) {
        const parsed = Date.parse(frame.timestampUtc);
        if (!Number.isNaN(parsed)) {
          const diff = Math.max(0, Math.min(9999, Date.now() - parsed));
          latestLatencyMsRef.current = Math.round(diff);
        }
      }

      if (!hasReceivedFrameRef.current) {
        hasReceivedFrameRef.current = true;
        setHasReceivedFrame(true);
      }
      renderFrame(frame);
    });

    connection.on(
      'ReceiveMonitors',
      (arg1: string | RemoteMonitorInfo[], arg2?: RemoteMonitorInfo[]) => {
        if (cancelled) return;
        const monitorList = Array.isArray(arg2) ? arg2 : Array.isArray(arg1) ? arg1 : [];
        if (monitorList.length > 0) {
          setMonitors(monitorList);
        }
      }
    );

    connection.on(
      'SessionEnded',
      (arg1?: string | { sessionId?: string; reason?: string }, arg2?: string) => {
        if (cancelled) return;
        const reason =
          typeof arg2 === 'string' && arg2.trim().length > 0
            ? arg2
            : typeof arg1 === 'object' && arg1?.reason
              ? arg1.reason
              : typeof arg1 === 'string' && !/^[0-9a-f-]{36}$/i.test(arg1)
                ? arg1
                : 'A sessão remota foi encerrada.';
        sessionIdRef.current = null;
        setWebRtcSessionId(null);
        resetRtpVideo();
        setConnectionState('ended');
        setStatusMessage(reason);
      }
    );

    connection.on(
      'SessionError',
      (arg1?: string | { message?: string }, arg2?: string) => {
        if (cancelled) return;
        const message =
          typeof arg2 === 'string' && arg2.trim().length > 0
            ? arg2
            : typeof arg1 === 'object' && arg1?.message
              ? arg1.message
              : typeof arg1 === 'string' && !/^[0-9a-f-]{36}$/i.test(arg1)
                ? arg1
                : 'Erro durante a sessão de acesso remoto.';
        setInlineError(message);
      }
    );

    // Eventos de Transferência de Arquivos (Listagem, Download em chunks e Resultado)
    connection.on(
      'ReceiveFileList',
      (arg1: string | RemoteFileListPayload, arg2?: RemoteFileListPayload) => {
        if (cancelled) return;
        const payload = (typeof arg1 === 'object' && arg1 !== null ? arg1 : arg2) ?? {};
        setIsLoadingFiles(false);
        if (payload.error) {
          setFilesError(payload.error);
          return;
        }
        const nextPath = payload.currentPath ?? '';
        currentPathRef.current = nextPath;
        setCurrentPath(nextPath);
        setParentPath(
          payload.parentPath !== undefined
            ? payload.parentPath
            : nextPath
              ? getParentDirectoryPath(nextPath)
              : null
        );
        setFileEntries(Array.isArray(payload.entries) ? payload.entries : []);
        setFilesError(null);
      }
    );

    connection.on(
      'ReceiveFileChunkFromAgent',
      (arg1: string | RemoteFileChunkPayload, arg2?: RemoteFileChunkPayload) => {
        if (cancelled) return;
        const chunk = (typeof arg1 === 'object' && arg1 !== null ? arg1 : arg2) as
          | RemoteFileChunkPayload
          | undefined;
        if (!chunk || !chunk.transferId || !chunk.dataBase64) return;

        const { transferId, chunkIndex, totalChunks, dataBase64 } = chunk;
        const safeTotal = Math.max(1, totalChunks || 1);
        let state = activeDownloadsRef.current.get(transferId);
        if (!state) {
          state = {
            fileName: chunk.fileName || 'arquivo-remoto',
            chunks: new Array<Uint8Array>(safeTotal),
            totalChunks: safeTotal,
            receivedCount: 0,
            fileSize: chunk.fileSize || 0,
          };
          activeDownloadsRef.current.set(transferId, state);
        }

        const decoded = base64ToUint8Array(dataBase64);
        if (!state.chunks[chunkIndex]) {
          state.receivedCount += 1;
        }
        state.chunks[chunkIndex] = decoded;

        const percent = Math.min(100, Math.round((state.receivedCount / state.totalChunks) * 100));
        setDownloadProgress({
          fileName: state.fileName,
          percent,
          bytesReceived: Math.round((state.receivedCount / state.totalChunks) * (state.fileSize || 0)),
          totalBytes: state.fileSize || 0,
        });

        if (chunkIndex === safeTotal - 1 || state.receivedCount >= state.totalChunks) {
          const orderedChunks = state.chunks.filter(Boolean) as BlobPart[];
          const blob = new Blob(orderedChunks, { type: 'application/octet-stream' });
          const objectUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = objectUrl;
          link.download = state.fileName;
          document.body.appendChild(link);
          link.click();
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

          activeDownloadsRef.current.delete(transferId);
          setDownloadProgress(null);
          setTransferBanner({
            type: 'success',
            message: `Arquivo "${state.fileName}" baixado com sucesso.`,
          });
        }
      }
    );

    connection.on(
      'ReceiveFileTransferResult',
      (
        arg1: string | RemoteFileTransferResultPayload,
        arg2?: RemoteFileTransferResultPayload
      ) => {
        if (cancelled) return;
        const result = (typeof arg1 === 'object' && arg1 !== null ? arg1 : arg2) as
          | RemoteFileTransferResultPayload
          | undefined;
        if (!result) return;

        if (result.success) {
          setTransferBanner({
            type: 'success',
            message: result.message || 'Transferência de arquivo concluída com sucesso.',
          });
          setUploadProgress(null);
          const conn = connectionRef.current;
          const activeSessionId = sessionIdRef.current;
          if (
            conn &&
            activeSessionId &&
            conn.state === HubConnectionState.Connected &&
            result.direction?.toLowerCase() !== 'download'
          ) {
            setIsLoadingFiles(true);
            void conn.invoke('RequestFileList', activeSessionId, currentPathRef.current).catch(() => {
              setIsLoadingFiles(false);
            });
          }
        } else {
          setUploadProgress(null);
          if (result.transferId) {
            activeDownloadsRef.current.delete(result.transferId);
            setDownloadProgress(null);
          }
          setTransferBanner({
            type: 'error',
            message: result.message || 'Falha na transferência de arquivo.',
          });
        }
      }
    );

    connection.onreconnecting(() => {
      if (cancelled) return;
      resetRtpVideo();
      setWebRtcSessionId(null);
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
          setWebRtcSessionId(result.sessionId);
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
        setWebRtcSessionId(null);
        resetRtpVideo();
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
        setWebRtcSessionId(result.sessionId);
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
  }, [id, reconnectToken, renderFrame, resetRtpVideo]);

  // Cálculo de coordenadas normalizadas (0..1) em relação ao elemento de vídeo/canvas visível
  const getNormalizedCoords = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const normalizedX = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const normalizedY = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return { normalizedX, normalizedY };
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    if (connectionState !== 'connected') return;
    const now = performance.now();
    if (now - lastMouseMoveTsRef.current < 16) return;
    lastMouseMoveTsRef.current = now;

    const coords = getNormalizedCoords(e);
    if (!coords) return;
    sendInput({
      inputType: 'MouseMove',
      normalizedX: coords.normalizedX,
      normalizedY: coords.normalizedY,
    });
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLElement>) => {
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

  const handleCanvasMouseUp = (e: React.MouseEvent<HTMLElement>) => {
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

  const handleCanvasWheel = (e: React.WheelEvent<HTMLElement>) => {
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

  // Solicita listagem de pastas/unidades do computador remoto
  const requestFileList = useCallback((targetPath: string) => {
    const conn = connectionRef.current;
    const sessionId = sessionIdRef.current;
    if (!conn || !sessionId || conn.state !== HubConnectionState.Connected) {
      setFilesError('Sessão remota não está conectada.');
      return;
    }
    setIsLoadingFiles(true);
    setFilesError(null);
    void conn.invoke('RequestFileList', sessionId, targetPath).catch((err: unknown) => {
      setIsLoadingFiles(false);
      setFilesError(
        err instanceof Error ? err.message : 'Não foi possível listar os arquivos remotos.'
      );
    });
  }, []);

  const handleToggleFilesPanel = () => {
    setIsFilesOpen((prev) => {
      const next = !prev;
      if (next && connectionState === 'connected') {
        requestFileList(currentPathRef.current);
      }
      return next;
    });
  };

  const handleDownloadFile = async (entry: RemoteFileEntry) => {
    const conn = connectionRef.current;
    const sessionId = sessionIdRef.current;
    if (!conn || !sessionId || conn.state !== HubConnectionState.Connected) {
      setTransferBanner({ type: 'error', message: 'Sessão remota desconectada.' });
      return;
    }
    if (!id) {
      setTransferBanner({ type: 'error', message: 'Identificador do equipamento inválido.' });
      return;
    }

    if (downloadPollTimerRef.current !== null) {
      window.clearInterval(downloadPollTimerRef.current);
      downloadPollTimerRef.current = null;
    }

    setTransferBanner(null);
    setDownloadProgress({
      fileName: entry.name,
      percent: 0,
      bytesReceived: 0,
      totalBytes: entry.sizeBytes || 0,
    });

    try {
      const init = await api.post<RemoteFileInitResponse>('/api/v1/remote-files/init', {
        deviceId: id,
        fileName: entry.name,
        remoteDirectory: currentPathRef.current,
        totalSizeBytes: entry.sizeBytes,
        direction: 'Download',
      });

      const { transferId, chunkUploadUrl, downloadUrl, downloadToken } = init;
      await conn.invoke(
        'RequestStreamDownload',
        sessionId,
        entry.fullPath,
        transferId,
        chunkUploadUrl,
        downloadToken
      );

      const apiUrl = getApiBaseUrl().replace(/\/+$/, '');
      const statusUrl = resolveApiUrl(
        `/api/v1/remote-files/${encodeURIComponent(transferId)}/status?token=${encodeURIComponent(downloadToken)}`
      );

      downloadPollTimerRef.current = window.setInterval(() => {
        void (async () => {
          try {
            const resp = await fetch(statusUrl, {
              headers: {
                Authorization: `Bearer ${getAccessToken() ?? ''}`,
              },
            });
            if (!resp.ok) {
              throw new Error(`Falha ao consultar status (${resp.status}).`);
            }
            const status = (await resp.json()) as RemoteFileStatusResponse;
            const totalBytes = status.totalSizeBytes || entry.sizeBytes || 0;
            const bytesReceived = status.bytesReceived || 0;
            const percent =
              totalBytes > 0 ? Math.min(100, Math.round((bytesReceived / totalBytes) * 100)) : 0;

            setDownloadProgress({
              fileName: entry.name,
              percent,
              bytesReceived,
              totalBytes,
            });

            if (status.status === 'Ready') {
              if (downloadPollTimerRef.current !== null) {
                window.clearInterval(downloadPollTimerRef.current);
                downloadPollTimerRef.current = null;
              }
              const href = /^https?:\/\//i.test(downloadUrl)
                ? downloadUrl
                : `${apiUrl}${downloadUrl.startsWith('/') ? downloadUrl : `/${downloadUrl}`}`;
              const a = document.createElement('a');
              a.href = href;
              a.download = entry.name;
              document.body.appendChild(a);
              a.click();
              a.remove();

              setDownloadProgress(null);
              setTransferBanner({
                type: 'success',
                message: `Download de "${entry.name}" iniciado no navegador.`,
              });
            } else if (status.status === 'Failed' || status.status === 'Error') {
              if (downloadPollTimerRef.current !== null) {
                window.clearInterval(downloadPollTimerRef.current);
                downloadPollTimerRef.current = null;
              }
              setDownloadProgress(null);
              setTransferBanner({
                type: 'error',
                message: status.errorMessage || `Falha ao preparar o arquivo "${entry.name}".`,
              });
            }
          } catch (pollErr) {
            if (downloadPollTimerRef.current !== null) {
              window.clearInterval(downloadPollTimerRef.current);
              downloadPollTimerRef.current = null;
            }
            setDownloadProgress(null);
            setTransferBanner({
              type: 'error',
              message:
                pollErr instanceof Error
                  ? pollErr.message
                  : 'Erro ao acompanhar o progresso do download.',
            });
          }
        })();
      }, 1500);
    } catch (err) {
      if (downloadPollTimerRef.current !== null) {
        window.clearInterval(downloadPollTimerRef.current);
        downloadPollTimerRef.current = null;
      }
      setDownloadProgress(null);
      setTransferBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao solicitar download do arquivo.',
      });
    }
  };

  const handleUploadFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const conn = connectionRef.current;
    const sessionId = sessionIdRef.current;
    if (!conn || !sessionId || conn.state !== HubConnectionState.Connected) {
      setTransferBanner({ type: 'error', message: 'Sessão remota desconectada.' });
      return;
    }

    if (!id) {
      setTransferBanner({ type: 'error', message: 'Identificador do equipamento inválido.' });
      return;
    }

    const destinationDir = currentPathRef.current;
    if (!destinationDir) {
      setTransferBanner({
        type: 'error',
        message: 'Abra uma unidade ou pasta remota antes de enviar um arquivo.',
      });
      return;
    }

    setTransferBanner(null);
    setUploadProgress({
      fileName: file.name,
      percent: 0,
      bytesSent: 0,
      totalBytes: file.size,
      speedMBps: 0,
    });

    const startTime = performance.now();

    try {
      const init = await api.post<RemoteFileInitResponse>('/api/v1/remote-files/init', {
        deviceId: id,
        fileName: file.name,
        remoteDirectory: destinationDir,
        totalSizeBytes: file.size,
        direction: 'Upload',
      });

      const { transferId, chunkUploadUrl, downloadUrl, downloadToken } = init;
      const baseChunkUrl = resolveApiUrl(chunkUploadUrl);
      const separator = baseChunkUrl.includes('?') ? '&' : '?';

      let offset = 0;
      while (offset < file.size || (file.size === 0 && offset === 0)) {
        const end = Math.min(file.size, offset + STREAM_CHUNK_SIZE);
        const chunk = file.slice(offset, end);
        const url = `${baseChunkUrl}${separator}offset=${offset}&token=${encodeURIComponent(downloadToken)}`;

        const resp = await fetch(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunk,
        });

        if (!resp.ok) {
          throw new Error(`Falha ao enviar bloco binário (HTTP ${resp.status}).`);
        }

        offset = end;
        const elapsedSec = Math.max(0.001, (performance.now() - startTime) / 1000);
        const speedMBps = offset / (1024 * 1024) / elapsedSec;
        const percent =
          file.size > 0 ? Math.min(100, Math.round((offset / file.size) * 100)) : 100;

        setUploadProgress({
          fileName: file.name,
          percent,
          bytesSent: offset,
          totalBytes: file.size,
          speedMBps,
        });

        if (file.size === 0) break;
      }

      await conn.invoke(
        'NotifyStreamUploadReady',
        sessionId,
        transferId,
        file.name,
        destinationDir,
        downloadUrl
      );

      setUploadProgress(null);
      setTransferBanner({
        type: 'success',
        message: `Arquivo "${file.name}" enviado. O agente está gravando no PC remoto.`,
      });
      requestFileList(destinationDir);
    } catch (err) {
      setUploadProgress(null);
      setTransferBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao enviar o arquivo para o PC remoto.',
      });
    }
  };

  const activePresetId: StreamPresetId | 'custom' =
    STREAM_PRESETS.find(
      (p) =>
        p.quality === settings.quality &&
        p.maxFps === settings.maxFps &&
        p.scalePercent === settings.scalePercent
    )?.id ?? 'custom';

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
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                  webRtcState === 'p2p' && transportMode === 'turn'
                    ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-300'
                    : webRtcState === 'p2p'
                      ? 'border border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                      : webRtcState === 'connecting'
                        ? 'border border-amber-500/40 bg-amber-500/20 text-amber-300'
                        : 'border border-slate-600/60 bg-slate-700/70 text-slate-300'
                )}
                title={
                  webRtcState === 'p2p' && transportMode === 'turn'
                    ? 'Conectado via WebRTC UDP (TURN Brasil de baixa latência)'
                    : webRtcState === 'p2p'
                      ? 'Conectado diretamente P2P (WebRTC)'
                      : webRtcState === 'connecting'
                        ? 'Negociando conexão direta P2P...'
                        : 'Usando Relay seguro via VPS (SignalR)'
                }
              >
                {webRtcState === 'p2p' && transportMode === 'turn'
                  ? 'TURN Brasil'
                  : webRtcState === 'p2p'
                    ? 'P2P Direto'
                    : webRtcState === 'connecting'
                      ? 'P2P...'
                      : 'Relay VPS'}
              </span>
            </span>
            <span
              className="inline-flex items-center gap-1"
              title={
                webRtcState === 'p2p'
                  ? 'Latência RTT real da conexão WebRTC'
                  : 'Latência estimada do frame'
              }
            >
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
          {/* Modo (Preset Rápido) */}
          <label
            className="inline-flex items-center gap-1 rounded-lg border border-brand-500/40 bg-brand-500/10 px-2 py-1 text-[11px] text-brand-300"
            title="Preset de desempenho e qualidade"
          >
            <Sliders className="h-3 w-3 text-brand-400" />
            <span className="hidden xl:inline">Modo</span>
            <select
              aria-label="Modo de transmissão"
              value={activePresetId}
              disabled={connectionState !== 'connected'}
              onChange={(e) => {
                const preset = STREAM_PRESETS.find((p) => p.id === e.target.value);
                if (preset) {
                  applyStreamSettings({
                    quality: preset.quality,
                    maxFps: preset.maxFps,
                    scalePercent: preset.scalePercent,
                  });
                }
              }}
              className="bg-transparent font-semibold text-slate-100 focus:outline-none disabled:opacity-50"
            >
              {STREAM_PRESETS.map((preset) => (
                <option
                  key={preset.id}
                  value={preset.id}
                  className="bg-slate-900 text-slate-100"
                >
                  {preset.label}
                </option>
              ))}
              {activePresetId === 'custom' && (
                <option value="custom" className="bg-slate-900 text-slate-300">
                  Personalizado
                </option>
              )}
            </select>
          </label>

          {/* Qualidade */}
          <label
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-400"
            title="Qualidade JPEG"
          >
            <span className="hidden 2xl:inline">Qualidade</span>
            <select
              aria-label="Qualidade da imagem"
              value={settings.quality}
              disabled={connectionState !== 'connected'}
              onChange={(e) => applyStreamSettings({ quality: Number(e.target.value) })}
              className="bg-transparent font-mono font-medium text-slate-100 focus:outline-none disabled:opacity-50"
            >
              {QUALITY_OPTIONS.map((q) => (
                <option key={q.value} value={q.value} className="bg-slate-900 text-slate-100">
                  Q {q.label}
                </option>
              ))}
            </select>
          </label>

          {/* FPS */}
          <label
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-400"
            title="FPS máximo"
          >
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

          {/* Escala */}
          <label
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-400"
            title="Escala da resolução capturada"
          >
            <span className="hidden 2xl:inline">Escala</span>
            <select
              aria-label="Escala da resolução"
              value={settings.scalePercent}
              disabled={connectionState !== 'connected'}
              onChange={(e) => applyStreamSettings({ scalePercent: Number(e.target.value) })}
              className="bg-transparent font-mono font-medium text-slate-100 focus:outline-none disabled:opacity-50"
            >
              {SCALE_OPTIONS.map((scale) => (
                <option key={scale} value={scale} className="bg-slate-900 text-slate-100">
                  {scale}%
                </option>
              ))}
            </select>
          </label>

          {/* Seletor dinâmico de Telas / Monitores (1 clique para até 6 telas) */}
          {monitors.length > 1 && monitors.length <= 6 ? (
            <div
              className="inline-flex items-center gap-1 rounded-lg border border-brand-500/40 bg-slate-800/90 p-0.5 text-[11px]"
              role="group"
              aria-label="Selecionar tela do computador remoto"
            >
              <span className="inline-flex items-center gap-1 px-1.5 text-slate-400">
                <Monitor className="h-3 w-3 text-brand-400" />
                <span className="hidden xl:inline">Telas</span>
              </span>
              {monitors.map((m) => {
                const isActive = settings.monitorIndex === m.index;
                return (
                  <button
                    key={m.index}
                    type="button"
                    disabled={connectionState !== 'connected'}
                    onClick={() => applyStreamSettings({ monitorIndex: m.index })}
                    title={`Monitor ${m.index + 1}${m.isPrimary ? ' (Principal)' : ''} · ${m.width}×${m.height}`}
                    className={cn(
                      'rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold transition disabled:opacity-40',
                      isActive
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'text-slate-300 hover:bg-slate-700 hover:text-white'
                    )}
                  >
                    Tela {m.index + 1}
                    {m.isPrimary ? ' ★' : ''}
                  </button>
                );
              })}
            </div>
          ) : monitors.length > 0 ? (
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
                    Tela {m.index + 1}
                    {m.isPrimary ? ' (Principal)' : ''} · {m.width}×{m.height}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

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

          {/* Arquivos (Transferência de Arquivos sem desconectar) */}
          <button
            type="button"
            disabled={connectionState !== 'connected'}
            onClick={handleToggleFilesPanel}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40',
              isFilesOpen
                ? 'border-brand-500/60 bg-brand-600/20 text-brand-200'
                : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:border-slate-600 hover:bg-slate-700'
            )}
            title="Transferência de arquivos (enviar e baixar)"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Arquivos</span>
          </button>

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
        {/* Vídeo nativo WebRTC RTP/UDP (VP8 com playout de latência mínima) */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          disablePictureInPicture
          onMouseMove={handleCanvasMouseMove}
          onMouseDown={handleCanvasMouseDown}
          onMouseUp={handleCanvasMouseUp}
          onWheel={handleCanvasWheel}
          onContextMenu={(e) => e.preventDefault()}
          className={cn(
            'h-auto w-auto max-h-full max-w-full cursor-crosshair rounded border border-slate-800/80 bg-black shadow-2xl',
            connectionState === 'connected' && hasRtpStream ? 'block' : 'hidden'
          )}
        />

        {/* Canvas de vídeo remoto (Fallback DataChannel / SignalR JPEG) */}
        <canvas
          ref={canvasRef}
          onMouseMove={handleCanvasMouseMove}
          onMouseDown={handleCanvasMouseDown}
          onMouseUp={handleCanvasMouseUp}
          onWheel={handleCanvasWheel}
          onContextMenu={(e) => e.preventDefault()}
          className={cn(
            'max-h-full max-w-full cursor-crosshair rounded border border-slate-800/80 bg-black shadow-2xl',
            connectionState === 'connected' && hasReceivedFrame && !hasRtpStream
              ? 'block'
              : 'hidden'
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

        {/* Painel lateral de Transferência de Arquivos (sobreposto sem desconectar a tela remota) */}
        {isFilesOpen && (
          <aside
            aria-label="Transferência de arquivos remotos"
            onKeyDown={(e) => e.stopPropagation()}
            onKeyUp={(e) => e.stopPropagation()}
            className="absolute inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-slate-800 bg-slate-900/98 shadow-2xl backdrop-blur"
          >
            {/* Cabeçalho do Painel */}
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-brand-400" />
                <h2 className="text-sm font-semibold text-white">Arquivos Remotos</h2>
              </div>
              <button
                type="button"
                onClick={() => setIsFilesOpen(false)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                title="Fechar painel de arquivos"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Barra de Navegação */}
            <div className="flex flex-col gap-2 border-b border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => requestFileList('')}
                  disabled={isLoadingFiles}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
                  title="Início (Unidades)"
                >
                  <Home className="h-3.5 w-3.5" />
                  <span>Unidades</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    requestFileList(parentPath ?? getParentDirectoryPath(currentPath))
                  }
                  disabled={isLoadingFiles || !currentPath}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
                  title="Subir (..)"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                  <span>..</span>
                </button>
                <div
                  className="min-w-0 flex-1 truncate rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-300"
                  title={currentPath || 'Este Computador (Unidades)'}
                >
                  {currentPath || 'Unidades do Computador'}
                </div>
                <button
                  type="button"
                  onClick={() => requestFileList(currentPath)}
                  disabled={isLoadingFiles}
                  className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
                  title="Atualizar"
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', isLoadingFiles && 'animate-spin')} />
                </button>
              </div>

              {/* Botão Enviar Arquivo */}
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => void handleUploadFileSelected(e)}
              />
              <button
                type="button"
                disabled={connectionState !== 'connected' || Boolean(uploadProgress) || !currentPath}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Enviar Arquivo para este PC</span>
              </button>
            </div>

            {/* Banner de sucesso/erro */}
            {transferBanner && (
              <div
                className={cn(
                  'mx-3 mt-3 flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs',
                  transferBanner.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-red-500/40 bg-red-500/10 text-red-300'
                )}
              >
                <div className="flex items-start gap-2">
                  {transferBanner.type === 'success' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="leading-snug">{transferBanner.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setTransferBanner(null)}
                  className="text-current opacity-70 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Barra de Progresso de Upload */}
            {uploadProgress && (
              <div className="mx-3 mt-3 rounded-lg border border-brand-500/30 bg-brand-500/10 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 text-brand-200">
                  <span className="truncate font-medium">Enviando: {uploadProgress.fileName}</span>
                  <span className="font-mono tabular-nums">{uploadProgress.percent}%</span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] text-brand-200/80">
                  <span className="tabular-nums">
                    {formatBytes(uploadProgress.bytesSent)} / {formatBytes(uploadProgress.totalBytes)}
                  </span>
                  <span className="tabular-nums">
                    {uploadProgress.speedMBps.toFixed(1)} MB/s
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-brand-500 transition-all duration-150"
                    style={{ width: `${uploadProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {/* Barra de Progresso de Download */}
            {downloadProgress && (
              <div className="mx-3 mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 text-emerald-200">
                  <span className="truncate font-medium">Baixando: {downloadProgress.fileName}</span>
                  <span className="font-mono tabular-nums">{downloadProgress.percent}%</span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-emerald-200/80 tabular-nums">
                  {formatBytes(downloadProgress.bytesReceived)} / {formatBytes(downloadProgress.totalBytes)}
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-150"
                    style={{ width: `${downloadProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {/* Listagem de Pastas e Arquivos */}
            <div className="flex-1 overflow-y-auto p-3">
              {isLoadingFiles ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-slate-400">
                  <Loader2 className="h-5 w-5 animate-spin text-brand-400" />
                  <span>Carregando arquivos remotos...</span>
                </div>
              ) : filesError ? (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
                  {filesError}
                </div>
              ) : fileEntries.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-slate-500">
                  <FolderOpen className="h-6 w-6 opacity-50" />
                  <span>Pasta vazia ou nenhum item encontrado.</span>
                </div>
              ) : (
                <ul className="divide-y divide-slate-800/70 rounded-lg border border-slate-800 bg-slate-950/50">
                  {fileEntries.map((entry) => {
                    if (entry.isDirectory) {
                      return (
                        <li key={entry.fullPath}>
                          <button
                            type="button"
                            onClick={() => requestFileList(entry.fullPath)}
                            className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-xs transition hover:bg-slate-800/70"
                          >
                            {entry.isDrive ? (
                              <HardDrive className="h-4 w-4 shrink-0 text-brand-400" />
                            ) : (
                              <Folder className="h-4 w-4 shrink-0 text-amber-400" />
                            )}
                            <span className="min-w-0 flex-1 truncate font-medium text-slate-200">
                              {entry.name}
                            </span>
                            {entry.lastModifiedUtc && (
                              <span className="shrink-0 font-mono text-[10px] text-slate-500">
                                {formatDateTime(entry.lastModifiedUtc)}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    }

                    return (
                      <li
                        key={entry.fullPath}
                        className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs transition hover:bg-slate-800/40"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-slate-200" title={entry.name}>
                              {entry.name}
                            </p>
                            <p className="font-mono text-[10px] text-slate-500">
                              {formatBytes(entry.sizeBytes)}
                              {entry.lastModifiedUtc
                                ? ` · ${formatDateTime(entry.lastModifiedUtc)}`
                                : ''}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDownloadFile(entry)}
                          disabled={Boolean(downloadProgress)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:border-brand-500/60 hover:bg-brand-600 hover:text-white disabled:opacity-40"
                          title={`Baixar ${entry.name}`}
                        >
                          <Download className="h-3 w-3" />
                          <span>Baixar</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        )}
      </main>
    </div>
  );
}
