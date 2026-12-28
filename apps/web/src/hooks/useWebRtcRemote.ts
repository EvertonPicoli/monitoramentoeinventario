import { useCallback, useEffect, useRef, useState } from 'react';
import type { HubConnection } from '@microsoft/signalr';

export type WebRtcConnectionState = 'idle' | 'connecting' | 'p2p' | 'fallback';
export type WebRtcTransportMode = 'none' | 'p2p' | 'turn';

interface WebRtcIceServerDto {
  urls: string[];
  username?: string | null;
  credential?: string | null;
}

interface WebRtcSignalDto {
  sessionId: string;
  type: 'offer' | 'answer' | 'candidate';
  sdp?: string | null;
  candidate?: string | null;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

interface CandidatePairReport {
  id: string;
  type: string;
  state?: string;
  nominated?: boolean;
  selected?: boolean;
  currentRoundTripTime?: number;
  localCandidateId?: string;
  remoteCandidateId?: string;
}

interface CandidateReport {
  id: string;
  type: string;
  candidateType?: string;
}

interface UseWebRtcRemoteOptions {
  connection: HubConnection | null;
  sessionId: string | null;
  enabled?: boolean;
  onRemoteStream?: (stream: MediaStream) => void;
  onVideoFrame?: (jpegData: ArrayBuffer) => void;
}

function extractActiveStats(
  stats: RTCStatsReport
): { rttMs: number | null; mode: 'p2p' | 'turn' } | null {
  const transports: Array<{ selectedCandidatePairId?: string }> = [];
  const candidates = new Map<string, CandidateReport>();
  const pairs: CandidatePairReport[] = [];

  stats.forEach((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const report = raw as Record<string, unknown>;
    const type = report.type;
    if (type === 'transport') {
      transports.push(report as { selectedCandidatePairId?: string });
    } else if (type === 'local-candidate' || type === 'remote-candidate') {
      candidates.set(String(report.id), report as unknown as CandidateReport);
    } else if (type === 'candidate-pair') {
      pairs.push(report as unknown as CandidatePairReport);
    }
  });

  const selectedPairId = transports.find(
    (t) => typeof t.selectedCandidatePairId === 'string'
  )?.selectedCandidatePairId;

  const activePair =
    pairs.find((p) => p.state === 'succeeded' && (p.nominated || p.selected)) ??
    (selectedPairId
      ? pairs.find((p) => p.id === selectedPairId && p.state === 'succeeded')
      : undefined) ??
    pairs.find((p) => p.state === 'succeeded');

  if (!activePair) return null;

  const rttMs =
    typeof activePair.currentRoundTripTime === 'number'
      ? Math.round(activePair.currentRoundTripTime * 1000)
      : null;

  const localCand = activePair.localCandidateId
    ? candidates.get(activePair.localCandidateId)
    : undefined;
  const remoteCand = activePair.remoteCandidateId
    ? candidates.get(activePair.remoteCandidateId)
    : undefined;

  const isRelay =
    localCand?.candidateType === 'relay' || remoteCand?.candidateType === 'relay';

  return {
    rttMs,
    mode: isRelay ? 'turn' : 'p2p',
  };
}

/**
 * Gerencia a negociação WebRTC P2P direta (técnico <-> agente) usando o SignalR
 * apenas para sinalização. Se o agente não suportar WebRTC ou o firewall bloquear P2P,
 * cai automaticamente para o modo 'fallback' (SignalR/JPEG atual) sem interromper a sessão.
 */
export function useWebRtcRemote({
  connection,
  sessionId,
  enabled = true,
  onRemoteStream,
  onVideoFrame,
}: UseWebRtcRemoteOptions) {
  const [state, setState] = useState<WebRtcConnectionState>('idle');
  const [transportMode, setTransportMode] = useState<WebRtcTransportMode>('none');
  const [rttMs, setRttMs] = useState<number | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const inputChannelRef = useRef<RTCDataChannel | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const statsTimerRef = useRef<number | null>(null);

  const onRemoteStreamRef = useRef(onRemoteStream);
  const onVideoFrameRef = useRef(onVideoFrame);

  useEffect(() => {
    onRemoteStreamRef.current = onRemoteStream;
  }, [onRemoteStream]);

  useEffect(() => {
    onVideoFrameRef.current = onVideoFrame;
  }, [onVideoFrame]);

  const cleanup = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    if (statsTimerRef.current !== null) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    try {
      inputChannelRef.current?.close();
    } catch {
      // ignora
    }
    inputChannelRef.current = null;

    try {
      pcRef.current?.close();
    } catch {
      // ignora
    }
    pcRef.current = null;
  }, []);

  const sendInputP2P = useCallback((payload: unknown): boolean => {
    const ch = inputChannelRef.current;
    if (!ch || ch.readyState !== 'open') return false;
    try {
      ch.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || !connection || !sessionId || typeof RTCPeerConnection === 'undefined') {
      cleanup();
      setState('idle');
      setTransportMode('none');
      setRttMs(null);
      return;
    }

    let cancelled = false;
    const pendingCandidates: RTCIceCandidateInit[] = [];
    let remoteDescSet = false;

    setState('connecting');
    setTransportMode('none');
    setRttMs(null);

    const handleSignal = async (signal: WebRtcSignalDto) => {
      if (cancelled || !signal || signal.sessionId !== sessionId) return;
      console.info('[WebRTC] received signal:', signal.type, signal.candidate ?? '');

      if (signal.type === 'candidate' && signal.candidate) {
        const cleanMid = signal.sdpMid && signal.sdpMid.length > 0 ? signal.sdpMid : undefined;
        const cleanMLineIndex =
          signal.sdpMLineIndex ?? (cleanMid === undefined ? 0 : undefined);
        const candidateInit: RTCIceCandidateInit = {
          candidate: signal.candidate,
          sdpMid: cleanMid,
          sdpMLineIndex: cleanMLineIndex,
        };

        const pc = pcRef.current;
        if (!pc || !remoteDescSet) {
          pendingCandidates.push(candidateInit);
          return;
        }

        try {
          await pc.addIceCandidate(candidateInit);
        } catch {
          // ignora candidato inválido/tardio sem derrubar a negociação
        }
        return;
      }

      if (signal.type === 'answer' && signal.sdp) {
        const pc = pcRef.current;
        if (!pc) return;
        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
          if (cancelled) return;
          remoteDescSet = true;

          const buffered = pendingCandidates.splice(0);
          for (const candidateInit of buffered) {
            if (cancelled) break;
            try {
              await pc.addIceCandidate(candidateInit);
            } catch {
              // ignora candidato individual incompatível
            }
          }
        } catch {
          // se falhar sinalização, mantém fallback SignalR ativo
        }
      }
    };

    connection.on('ReceiveWebRtcSignal', handleSignal);

    const startNegotiation = async () => {
      try {
        const iceServersDto = await connection.invoke<WebRtcIceServerDto[]>('GetIceServers');
        if (cancelled) return;
        console.info('[WebRTC] ICE servers:', iceServersDto);

        const iceServers: RTCIceServer[] = (iceServersDto ?? []).map((s) => ({
          urls: s.urls,
          ...(s.username ? { username: s.username } : {}),
          ...(s.credential ? { credential: s.credential } : {}),
        }));

        const pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;

        const pollStats = async () => {
          if (cancelled || pc.connectionState !== 'connected') return;
          try {
            const stats = await pc.getStats();
            if (cancelled || pc.connectionState !== 'connected') return;
            const extracted = extractActiveStats(stats);
            if (extracted) {
              setRttMs(extracted.rttMs);
              setTransportMode(extracted.mode);
            }
          } catch {
            // ignora erro transitório em getStats
          }
        };

        const dc = pc.createDataChannel('infrawatch-input', { ordered: true });
        inputChannelRef.current = dc;

        // ordered: false + maxRetransmits: 0 elimina Head-of-Line Blocking (efeito "em onda") do SCTP.
        // A ordenação é garantida pelo header uint32 seq de 4 bytes em cada pacote binário.
        const videoDc = pc.createDataChannel('infrawatch-video', { ordered: false, maxRetransmits: 0 });
        videoDc.binaryType = 'arraybuffer';
        videoDc.onmessage = (event) => {
          if (event.data instanceof ArrayBuffer) {
            onVideoFrameRef.current?.(event.data);
          }
        };

        pc.ontrack = (event) => {
          const receiver = event.receiver as RTCRtpReceiver & {
            playoutDelayHint?: number;
            jitterBufferTarget?: number;
          };
          try {
            if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
          } catch {
            // ignora em browsers que não suportam o hint
          }
          try {
            if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
          } catch {
            // ignora em browsers que não suportam o hint
          }
          const stream = event.streams?.[0] ?? new MediaStream([event.track]);
          onRemoteStreamRef.current?.(stream);
        };

        pc.onicecandidate = (event) => {
          if (!event.candidate || cancelled) return;
          void connection.invoke('SendWebRtcSignal', {
            sessionId,
            type: 'candidate',
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
          });
        };

        pc.onconnectionstatechange = () => {
          if (cancelled) return;
          console.info('[WebRTC] connectionState:', pc.connectionState);
          if (pc.connectionState === 'connected') {
            if (fallbackTimerRef.current !== null) {
              window.clearTimeout(fallbackTimerRef.current);
              fallbackTimerRef.current = null;
            }
            setState('p2p');
            void pollStats();
            if (statsTimerRef.current !== null) {
              window.clearInterval(statsTimerRef.current);
            }
            statsTimerRef.current = window.setInterval(() => {
              void pollStats();
            }, 1000);
          } else if (
            pc.connectionState === 'failed' ||
            pc.connectionState === 'closed'
          ) {
            cleanup();
            setTransportMode('none');
            setRttMs(null);
            setState('fallback');
          }
        };

        // Timeout de segurança: se não fechar P2P/TURN em 15s, encerra o peer pendente e permanece no Relay SignalR/JPEG.
        fallbackTimerRef.current = window.setTimeout(() => {
          if (!cancelled && pc.connectionState !== 'connected') {
            console.warn('[WebRTC] timeout (15s), falling back to SignalR Relay. state=', pc.connectionState);
            cleanup();
            setTransportMode('none');
            setRttMs(null);
            setState('fallback');
          }
        }, 15000);

        const offer = await pc.createOffer({ offerToReceiveVideo: true });
        if (cancelled) return;
        await pc.setLocalDescription(offer);

        await connection.invoke('SendWebRtcSignal', {
          sessionId,
          type: 'offer',
          sdp: offer.sdp,
        });
      } catch {
        if (!cancelled) {
          setTransportMode('none');
          setRttMs(null);
          setState('fallback');
        }
      }
    };

    void startNegotiation();

    return () => {
      cancelled = true;
      connection.off('ReceiveWebRtcSignal', handleSignal);
      cleanup();
    };
  }, [cleanup, connection, enabled, sessionId]);

  return {
    webRtcState: state,
    transportMode,
    rttMs,
    isP2PConnected: state === 'p2p',
    sendInputP2P,
  };
}
