import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Package,
  Radio,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, getAccessToken, getApiBaseUrl } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatRelativeTime } from '@/lib/format';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { AgentItem } from '@/types/api';

interface AgentRelease {
  id: string;
  version: string;
  fileName: string;
  fileSizeBytes: number;
  sha256: string;
  notes?: string | null;
  uploadedAtUtc?: string;
  publishedAtUtc?: string;
  createdAtUtc?: string;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function AgentsPage() {
  const { selectedCompanyId, hasPermission, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canManageOta = Boolean(user?.isSuperAdmin || hasPermission('agents.manage'));

  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<{ version: string; sha256: string } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deployFeedback, setDeployFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [deployingTarget, setDeployingTarget] = useState<string | null>(null);
  const [updatingDeviceIds, setUpdatingDeviceIds] = useState<Set<string>>(() => new Set());
  const [deletingAgentId, setDeletingAgentId] = useState<string | null>(null);
  const [deletingReleaseId, setDeletingReleaseId] = useState<string | null>(null);
  const [agentToDelete, setAgentToDelete] = useState<{ id: string; hostname: string } | null>(null);

  const agentsQuery = useQuery({
    queryKey: ['agents', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<AgentItem[] | { items: AgentItem[] }>('/api/v1/agents', {
        companyId: selectedCompanyId || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 20_000,
  });

  const releasesQuery = useQuery({
    queryKey: ['agent-updates'],
    queryFn: async () => {
      const res = await api.get<AgentRelease[] | { items: AgentRelease[] }>('/api/v1/agent-updates');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 30_000,
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile) throw new Error('Selecione um arquivo .msi para publicar.');
      if (!version.trim()) throw new Error('Informe a versão (ex.: 1.0.21).');

      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('version', version.trim());
      if (notes.trim()) {
        formData.append('notes', notes.trim());
      }

      const token = getAccessToken();
      const base = getApiBaseUrl();
      const url = `${base}/api/v1/agent-updates/upload`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: formData,
      });

      if (!response.ok) {
        let msg = `Falha no upload (HTTP ${response.status}).`;
        try {
          const data = (await response.json()) as { message?: string; detail?: string; title?: string };
          msg = data.message || data.detail || data.title || msg;
        } catch {
          // usa fallback
        }
        throw new Error(msg);
      }

      return (await response.json()) as { version?: string; sha256?: string };
    },
    onSuccess: (data) => {
      setUploadError(null);
      setUploadSuccess({
        version: data.version || version.trim(),
        sha256: data.sha256 || '',
      });
      setVersion('');
      setNotes('');
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      void queryClient.invalidateQueries({ queryKey: ['agent-updates'] });
    },
    onError: (err) => {
      setUploadSuccess(null);
      setUploadError(err instanceof Error ? err.message : 'Erro ao publicar atualização.');
    },
  });

  const deployMutation = useMutation({
    mutationFn: async (params: { releaseId: string; deviceId?: string; deployAll?: boolean; targetKey: string }) => {
      setDeployingTarget(params.targetKey);
      setDeployFeedback(null);
      await api.post(`/api/v1/agent-updates/${params.releaseId}/deploy`, {
        ...(params.deployAll ? { deployAll: true } : { deviceId: params.deviceId }),
      });
    },
    onSuccess: (_data, variables) => {
      if (variables.deployAll) {
        const latestNorm = String(latestVersion ?? '').trim().replace(/^v/i, '');
        const ids = (agentsQuery.data ?? [])
          .filter((a) => latestNorm && String(a.agentVersion ?? '').trim().replace(/^v/i, '') !== latestNorm)
          .map((a) => a.deviceId)
          .filter(Boolean);
        setUpdatingDeviceIds((prev) => new Set([...prev, ...ids]));
      } else if (variables.deviceId) {
        const devId = variables.deviceId;
        setUpdatingDeviceIds((prev) => new Set([...prev, devId]));
      }
      setDeployFeedback({
        type: 'success',
        message: variables.deployAll
          ? 'Comando de atualização enviado para todos os agentes.'
          : 'Comando de atualização enviado para o dispositivo.',
      });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err) => {
      setDeployFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao disparar atualização.',
      });
    },
    onSettled: () => {
      setDeployingTarget(null);
    },
  });

  const deleteAgentMutation = useMutation({
    mutationFn: async (id: string) => {
      setDeletingAgentId(id);
      setDeployFeedback(null);
      await api.delete(`/api/v1/agents/${id}`);
    },
    onSuccess: () => {
      setAgentToDelete(null);
      setDeployFeedback({
        type: 'success',
        message: 'Comando de desinstalação enviado. O agente, o computador e todas as suas métricas foram excluídos do sistema.',
      });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setAgentToDelete(null);
      setDeployFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao excluir agente.',
      });
    },
    onSettled: () => {
      setDeletingAgentId(null);
    },
  });

  const deleteReleaseMutation = useMutation({
    mutationFn: async (id: string) => {
      setDeletingReleaseId(id);
      setDeployFeedback(null);
      await api.delete(`/api/v1/agent-updates/${id}`);
    },
    onSuccess: () => {
      setDeployFeedback({
        type: 'success',
        message: 'Versão excluída com sucesso.',
      });
      void queryClient.invalidateQueries({ queryKey: ['agent-updates'] });
    },
    onError: (err) => {
      setDeployFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao excluir versão.',
      });
    },
    onSettled: () => {
      setDeletingReleaseId(null);
    },
  });

  if (agentsQuery.isLoading) return <LoadingState message="Carregando agentes Windows..." />;
  if (agentsQuery.isError) return <ErrorState error={agentsQuery.error} onRetry={() => void agentsQuery.refetch()} />;

  const items = agentsQuery.data ?? [];
  const releases = releasesQuery.data ?? [];
  const latestRelease = releases[0] ?? null;
  const latestVersion = latestRelease?.version ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Agentes Windows
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Controle de versões instaladas, perfis de monitoramento, status de heartbeat e ciclo de auto-atualização.
          </p>
        </div>
        <button type="button" onClick={() => navigate('/companies')} className="iw-btn-primary text-xs">
          <KeyRound className="h-4 w-4" />
          Emitir Token de Instalação
        </button>
      </div>

      {canManageOta && (
        <div className="iw-card p-5 space-y-5">
          <div className="flex items-center gap-2">
            <Package className="h-5 w-5 text-brand-600 dark:text-brand-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Gerenciador de Atualização do Agente (OTA)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Publique novos pacotes .msi e distribua atualizações remotamente para os endpoints.
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setUploadSuccess(null);
              setUploadError(null);
              uploadMutation.mutate();
            }}
            className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end"
          >
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Versão
              </label>
              <input
                type="text"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="1.0.21"
                required
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Notas da versão (opcional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Correções de estabilidade e novos sensores"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Arquivo (.msi)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".msi"
                required
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 file:mr-2 file:rounded file:border-0 file:bg-slate-100 file:px-2 file:py-1 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-200 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:file:bg-slate-800 dark:file:text-slate-200"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={uploadMutation.isPending}
                className="iw-btn-primary w-full justify-center text-xs disabled:opacity-60"
              >
                {uploadMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                Publicar Atualização
              </button>
            </div>
          </form>

          {uploadSuccess && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <span className="font-semibold">Versão {uploadSuccess.version} publicada com sucesso.</span>
                {uploadSuccess.sha256 && (
                  <div className="mt-0.5 font-mono text-[11px] break-all">
                    SHA-256: {uploadSuccess.sha256}
                  </div>
                )}
              </div>
            </div>
          )}

          {uploadError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {uploadError}
            </div>
          )}

          {deployFeedback && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                deployFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300'
              }`}
            >
              {deployFeedback.message}
            </div>
          )}

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
              Versões Publicadas
            </div>
            {releases.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {releasesQuery.isLoading ? 'Carregando versões...' : 'Nenhuma atualização publicada ainda.'}
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-slate-50/70 text-[11px] uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/30">
                  <tr>
                    <th className="px-4 py-2.5">Versão</th>
                    <th className="px-4 py-2.5">Arquivo</th>
                    <th className="px-4 py-2.5">Tamanho</th>
                    <th className="px-4 py-2.5">SHA-256</th>
                    <th className="px-4 py-2.5">Publicado em</th>
                    <th className="px-4 py-2.5 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {releases.map((release) => {
                    const targetKey = `all-${release.id}`;
                    const publishedAt = release.uploadedAtUtc || release.publishedAtUtc || release.createdAtUtc;
                    return (
                      <tr key={release.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-white">
                          {release.version}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                          {release.fileName}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {formatBytes(release.fileSizeBytes)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500" title={release.sha256}>
                          {release.sha256 ? `${release.sha256.slice(0, 12)}…` : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {publishedAt ? formatRelativeTime(publishedAt) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={deployMutation.isPending}
                              onClick={() =>
                                deployMutation.mutate({
                                  releaseId: release.id,
                                  deployAll: true,
                                  targetKey,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100 disabled:opacity-50 dark:border-brand-800 dark:bg-brand-950/50 dark:text-brand-300 dark:hover:bg-brand-900/50"
                            >
                              {deployingTarget === targetKey ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <ArrowUpCircle className="h-3.5 w-3.5" />
                              )}
                              Atualizar Todos
                            </button>
                            <button
                              type="button"
                              disabled={deleteReleaseMutation.isPending}
                              onClick={() => {
                                if (!window.confirm(`Deseja realmente excluir a versão "${release.version}"?`)) {
                                  return;
                                }
                                deleteReleaseMutation.mutate(release.id);
                              }}
                              title="Excluir versão"
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-900/50"
                            >
                              {deletingReleaseId === release.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                              Excluir
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          title="Nenhum agente pareado"
          description="Gere um token temporário em Empresas e execute o instalador MSI corporativo nos endpoints Windows."
          icon={<Radio className="h-6 w-6" />}
          action={
            <button type="button" onClick={() => navigate('/companies')} className="iw-btn-primary">
              Ir para Empresas
            </button>
          }
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Hostname</th>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Versão</th>
                <th className="px-4 py-3">Perfil</th>
                <th className="px-4 py-3">Atualização</th>
                <th className="px-4 py-3">Último Heartbeat</th>
                {canManageOta && <th className="px-4 py-3 text-right">Ações</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((raw) => {
                const a = raw as typeof raw & {
                  id?: string;
                  deviceHostname?: string | null;
                  deviceDisplayName?: string | null;
                  deviceStatus?: typeof raw.status;
                  lastSuccessfulSyncUtc?: string | null;
                  companyId?: string | null;
                };
                const agentKey = a.id || a.deviceId;
                const displayHostname = a.deviceDisplayName || a.deviceHostname || a.hostname || '—';
                const effectiveStatus = a.deviceStatus ?? a.status;
                const lastHeartbeat = a.lastSuccessfulSyncUtc || a.lastHeartbeatUtc;
                const normalizeVer = (v?: string | null) =>
                  (v ?? '').trim().replace(/^v/i, '').split('.').slice(0, 3).join('.');
                const isUpToDate = latestVersion
                  ? normalizeVer(a.agentVersion) === normalizeVer(latestVersion)
                  : true;
                const deviceTargetKey = `device-${a.deviceId}`;
                return (
                  <tr
                    key={a.deviceId}
                    onClick={() => navigate(`/devices/${a.deviceId}`)}
                    className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-2.5 font-mono text-xs font-semibold text-brand-700 dark:text-brand-400">
                      {displayHostname}
                    </td>
                    <td className="px-4 py-2.5 text-xs">{a.companyName || '—'}</td>
                    <td className="px-4 py-2.5"><DeviceStatusBadge status={effectiveStatus} /></td>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{a.agentVersion}</span>
                        {latestVersion && (
                          isUpToDate ? (
                            <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                              Atualizado
                            </span>
                          ) : (
                            <>
                              <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                                Desatualizado
                              </span>
                              {latestRelease && canManageOta && (
                                (() => {
                                  const isUpdating =
                                    deployingTarget === deviceTargetKey ||
                                    updatingDeviceIds.has(a.deviceId) ||
                                    /atualizando|downloading|installing|pending|pendente/i.test(a.updateStatus ?? '');
                                  return (
                                    <button
                                      type="button"
                                      disabled={deployMutation.isPending || isUpdating}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        deployMutation.mutate({
                                          releaseId: latestRelease.id,
                                          deviceId: a.deviceId,
                                          targetKey: deviceTargetKey,
                                        });
                                      }}
                                      className="inline-flex items-center gap-1 rounded bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-700 disabled:cursor-wait disabled:opacity-80"
                                    >
                                      {isUpdating && (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      )}
                                      {isUpdating ? 'Atualizando...' : 'Atualizar'}
                                    </button>
                                  );
                                })()
                              )}
                            </>
                          )
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-xs">{a.monitoringProfile || 'Padrão'}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{a.updateStatus || 'Atualizado'}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{lastHeartbeat ? formatRelativeTime(lastHeartbeat) : 'Nunca'}</td>
                    {canManageOta && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={deleteAgentMutation.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            setAgentToDelete({ id: agentKey, hostname: displayHostname });
                          }}
                          title="Excluir agente"
                          className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-900/50"
                        >
                          {deletingAgentId === agentKey ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                          Excluir
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {agentToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => !deleteAgentMutation.isPending && setAgentToDelete(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-agent-title"
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950/60 dark:text-red-400">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3
                  id="delete-agent-title"
                  className="text-base font-semibold text-slate-900 dark:text-white"
                >
                  Excluir agente ({agentToDelete.hostname})
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  Deseja realmente excluir o agente? Isso excluirá o computador e todas as suas métricas do sistema.
                </p>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  Um comando de desinstalação silenciosa será enviado para remover o agente da máquina.
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleteAgentMutation.isPending}
                onClick={() => setAgentToDelete(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleteAgentMutation.isPending}
                onClick={() => deleteAgentMutation.mutate(agentToDelete.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleteAgentMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Excluir Agente
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
