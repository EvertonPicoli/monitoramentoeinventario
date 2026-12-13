import { useEffect, useState } from 'react';
import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from '@microsoft/signalr';
import { useQueryClient } from '@tanstack/react-query';
import { getAccessToken, getApiBaseUrl } from '@/lib/api';

export type RealtimeStatus = 'connected' | 'reconnecting' | 'disconnected';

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
