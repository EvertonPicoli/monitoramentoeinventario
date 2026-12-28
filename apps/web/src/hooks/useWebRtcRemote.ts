import { useCallback, useEffect, useRef, useState } from 'react';
import type { HubConnection } from '@microsoft/signalr';

export type WebRtcConnectionState = 'idle' | 'connecting' | 'p2p' | 'fallback';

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

interface UseWebRtcRemoteOptions {
  connection: HubConnection | null;
  sessionId: string | null;
  enabled?: boolean;
  onRemoteStream?: (stream: MediaStream) => void;
  onVideoFrame?: (jpegData: ArrayBuffer) => void;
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
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const inputChannelRef = useRef<RTCDataChannel | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);

  const cleanup = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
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
      return;
    }

    let cancelled = false;
    const pendingCandidates: RTCIceCandidateInit[] = [];
    let remoteDescSet = false;
    setState('connecting');

    const handleSignal = async (signal: WebRtcSignalDto) => {
      if (cancelled || !signal || signal.sessionId !== sessionId) return;
      const pc = pcRef.current;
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
        if (!pc || !remoteDescSet) {
          pendingCandidates.push(candidateInit);
          return;
        }
        try {
          await pc.addIceCandidate(candidateInit);
        } catch {
          // ignora candidato tardio/inválido
        }
        return;
      }

      if (signal.type === 'answer' && signal.sdp && pc) {
        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
          if (cancelled) return;
          remoteDescSet = true;
          const buffered = pendingCandidates.splice(0);
          for (const c of buffered) {
            if (cancelled) break;
            try {
              await pc.addIceCandidate(c);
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

        const dc = pc.createDataChannel('infrawatch-input', { ordered: true });
        inputChannelRef.current = dc;

        const videoDc = pc.createDataChannel('infrawatch-video', { ordered: true, maxRetransmits: 0 });
        videoDc.binaryType = 'arraybuffer';
        videoDc.onmessage = (event) => {
          if (event.data instanceof ArrayBuffer && onVideoFrame) {
            onVideoFrame(event.data);
          }
        };

        pc.ontrack = (event) => {
          const stream = event.streams[0];
          if (stream && onRemoteStream) {
            onRemoteStream(stream);
          }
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
          } else if (
            pc.connectionState === 'failed' ||
            pc.connectionState === 'disconnected' ||
            pc.connectionState === 'closed'
          ) {
            setState('fallback');
          }
        };

        // Timeout de segurança: se não fechar P2P/TURN em 15s, permanece no Relay SignalR/JPEG.
        fallbackTimerRef.current = window.setTimeout(() => {
          if (!cancelled && pc.connectionState !== 'connected') {
            console.warn('[WebRTC] timeout (15s), falling back to SignalR Relay. state=', pc.connectionState);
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
        if (!cancelled) setState('fallback');
      }
    };

    void startNegotiation();

    return () => {
      cancelled = true;
      connection.off('ReceiveWebRtcSignal', handleSignal);
      cleanup();
    };
  }, [cleanup, connection, enabled, onRemoteStream, sessionId]);

  return {
    webRtcState: state,
    isP2PConnected: state === 'p2p',
    sendInputP2P,
  };
}
