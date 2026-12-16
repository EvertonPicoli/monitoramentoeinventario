import { useEffect, useState } from 'react';
import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from '@microsoft/signalr';
import { useQueryClient } from '@tanstack/react-query';
import { getAccessToken, getApiBaseUrl } from '@/lib/api';
import type { SupportTicketRealtimeAlert } from '@/types/api';

export type RealtimeStatus = 'connected' | 'reconnecting' | 'disconnected';

export const TICKET_ALERT_EVENT_NAME = 'infrawatch:ticket-alert';

function buildTicketRealtimeAlert(
  eventType: 'opened' | 'message',
  rawPayload: unknown
): SupportTicketRealtimeAlert | null {
  if (!rawPayload || typeof rawPayload !== 'object') return null;

  const payload = rawPayload as Record<string, unknown>;
  const nestedTicket =
    payload.ticket && typeof payload.ticket === 'object'
      ? (payload.ticket as Record<string, unknown>)
      : null;
  const nestedMessage =
    payload.message && typeof payload.message === 'object'
      ? (payload.message as Record<string, unknown>)
      : null;

  const senderType = String(
    nestedMessage?.senderType ?? payload.senderType ?? ''
  );

  // Não exibe toast intrusivo quando a própria equipe técnica envia mensagem
  if (eventType === 'message' && senderType === 'Technician') {
    return null;
  }

  const ticketId = String(
    nestedTicket?.id ?? payload.ticketId ?? payload.id ?? ''
  );
  if (!ticketId) return null;

  const ticketNumber =
    (nestedTicket?.ticketNumber ?? payload.ticketNumber) as string | undefined;
  const requesterName = String(
    nestedMessage?.senderName ??
      nestedTicket?.requesterName ??
      payload.requesterName ??
      payload.senderName ??
      'Usuário'
  );
  const deviceHostname = String(
    nestedTicket?.deviceHostname ??
      payload.deviceHostname ??
      payload.hostname ??
      'Equipamento'
  );
  const subject = (nestedTicket?.subject ?? payload.subject) as string | undefined;
  const messagePreview = (nestedMessage?.body ??
    payload.body ??
    nestedTicket?.lastMessagePreview ??
    payload.lastMessagePreview ??
    payload.initialMessage) as string | undefined;

  return {
    id: `${eventType}-${ticketId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    eventType,
    ticketId,
    ticketNumber,
    requesterName,
    deviceHostname,
    subject,
    messagePreview,
    receivedAt: new Date().toISOString(),
  };
}

export function useTelemetryHub(
  enabled: boolean,
  tenantId?: string | null
): {
  status: RealtimeStatus;
  lastEventAt: Date | null;
} {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RealtimeStatus>('disconnected');
  const [lastEventAt, setLastEventAt] = useState<Date | null>(null);

  useEffect(() => {
    if (!enabled) {
      setStatus('disconnected');
      return;
    }

    const token = getAccessToken();
    if (!token) {
      setStatus('disconnected');
      return;
    }

    const baseUrl = getApiBaseUrl();
    const hubUrl = `${baseUrl}/hubs/telemetry`;

    const connection: HubConnection = new HubConnectionBuilder()
      .withUrl(hubUrl, {
        accessTokenFactory: () => getAccessToken() || '',
      })
      .withAutomaticReconnect([0, 2000, 5000, 10000, 30000])
      .configureLogging(LogLevel.Warning)
      .build();

    const touch = () => setLastEventAt(new Date());

    connection.on('TelemetryReceived', () => {
      touch();
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['device-telemetry'] });
      void queryClient.invalidateQueries({ queryKey: ['sensors-tree'] });
      void queryClient.invalidateQueries({ queryKey: ['sensor-series'] });
    });

    connection.on('DeviceStatusChanged', () => {
      touch();
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['device-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    });

    connection.on('AlertCreated', () => {
      touch();
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
    });

    connection.on('AlertUpdated', () => {
      touch();
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
    });

    connection.on('HardwareChangeDetected', () => {
      touch();
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['changes'] });
      void queryClient.invalidateQueries({ queryKey: ['hardware-changes'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    });

    connection.on('InventoryUpdated', () => {
      touch();
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['device-detail'] });
    });

    const invalidateTickets = () => {
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['ticket-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    };

    connection.on('SupportTicketOpened', (payload: unknown) => {
      touch();
      invalidateTickets();
      const alert = buildTicketRealtimeAlert('opened', payload);
      if (alert) {
        window.dispatchEvent(
          new CustomEvent<SupportTicketRealtimeAlert>(TICKET_ALERT_EVENT_NAME, {
            detail: alert,
          })
        );
      }
    });

    connection.on('SupportTicketMessage', (payload: unknown) => {
      touch();
      invalidateTickets();
      const alert = buildTicketRealtimeAlert('message', payload);
      if (alert) {
        window.dispatchEvent(
          new CustomEvent<SupportTicketRealtimeAlert>(TICKET_ALERT_EVENT_NAME, {
            detail: alert,
          })
        );
      }
    });

    connection.on('SupportTicketUpdated', () => {
      touch();
      invalidateTickets();
    });

    const joinTenant = async () => {
      if (tenantId && connection.state === HubConnectionState.Connected) {
        try {
          await connection.invoke('JoinTenantGroup', tenantId);
        } catch {
          // ignora falha ao ingressar no grupo do tenant
        }
      }
    };

    connection.onreconnecting(() => setStatus('reconnecting'));
    connection.onreconnected(() => {
      setStatus('connected');
      void joinTenant();
    });
    connection.onclose(() => setStatus('disconnected'));

    let cancelled = false;

    const start = async () => {
      try {
        setStatus('reconnecting');
        await connection.start();
        if (!cancelled && connection.state === HubConnectionState.Connected) {
          setStatus('connected');
          await joinTenant();
        }
      } catch {
        if (!cancelled) {
          setStatus('disconnected');
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      void connection.stop();
    };
  }, [enabled, tenantId, queryClient]);

  return { status, lastEventAt };
}
