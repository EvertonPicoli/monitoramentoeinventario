import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  Clock,
  Headset,
  Loader2,
  MessageSquare,
  Monitor,
  RefreshCw,
  ScreenShare,
  Search,
  Send,
  User,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import {
  cn,
  formatDateTime,
  formatRelativeTime,
  TICKET_STATUS_LABEL,
} from '@/lib/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import { TicketPriorityBadge, TicketStatusBadge } from '@/components/ui/StatusBadge';
import type {
  SupportTicketDetail,
  SupportTicketMessage,
  SupportTicketStatus,
  SupportTicketSummary,
} from '@/types/api';

type TicketFilterTab = 'all' | 'open' | 'in_progress' | 'resolved';

const FILTER_TABS: Array<{ id: TicketFilterTab; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'open', label: 'Abertos' },
  { id: 'in_progress', label: 'Em Atendimento' },
  { id: 'resolved', label: 'Resolvidos' },
];

const ALL_STATUSES: SupportTicketStatus[] = [
  'Open',
  'InProgress',
  'WaitingUser',
  'Resolved',
  'Closed',
];

function extractTicketList(
  res: SupportTicketSummary[] | { items?: SupportTicketSummary[] } | null | undefined
): SupportTicketSummary[] {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  return Array.isArray(res.items) ? res.items : [];
}

function formatMessageTime(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function TicketsPage() {
  const { user, selectedCompanyId, hasPermission } = useAuth();
  const canRemoteConnect = hasPermission('remote.connect');
  const canManageTicketStatus = hasPermission('devices.manage') || hasPermission('alerts.manage');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlTicketId = searchParams.get('ticketId');

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(urlTicketId);
  const [statusTab, setStatusTab] = useState<TicketFilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastMessageCountRef = useRef<number>(0);

  // Sincroniza quando a URL muda (ex.: clique no alerta flutuante ou no banner do Dashboard)
  useEffect(() => {
    if (urlTicketId && urlTicketId !== selectedTicketId) {
      setSelectedTicketId(urlTicketId);
    }
  }, [urlTicketId, selectedTicketId]);

  const ticketsQuery = useQuery({
    queryKey: ['tickets', 'list', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<SupportTicketSummary[] | { items?: SupportTicketSummary[] }>(
        '/api/v1/tickets',
        { companyId: selectedCompanyId || undefined }
      );
      return extractTicketList(res);
    },
    refetchInterval: 10_000,
  });

  const allTickets = useMemo(() => {
    const list = ticketsQuery.data ?? [];
    return [...list].sort((a, b) => {
      const timeA = new Date(a.lastMessageAtUtc || a.openedAtUtc).getTime();
      const timeB = new Date(b.lastMessageAtUtc || b.openedAtUtc).getTime();
      return timeB - timeA;
    });
  }, [ticketsQuery.data]);

  const tabCounts = useMemo(() => {
    const open = allTickets.filter((t) => t.status === 'Open').length;
    const inProgress = allTickets.filter(
      (t) => t.status === 'InProgress' || t.status === 'WaitingUser'
    ).length;
    const resolved = allTickets.filter(
      (t) => t.status === 'Resolved' || t.status === 'Closed'
    ).length;
    const unreadTotal = allTickets.reduce((sum, t) => sum + (t.unreadForTechCount || 0), 0);
    return {
      all: allTickets.length,
      open,
      in_progress: inProgress,
      resolved,
      unreadTotal,
    };
  }, [allTickets]);

  const filteredTickets = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allTickets.filter((ticket) => {
      if (statusTab === 'open' && ticket.status !== 'Open') return false;
      if (
        statusTab === 'in_progress' &&
        ticket.status !== 'InProgress' &&
        ticket.status !== 'WaitingUser'
      ) {
        return false;
      }
      if (
        statusTab === 'resolved' &&
        ticket.status !== 'Resolved' &&
        ticket.status !== 'Closed'
      ) {
        return false;
      }

      if (!q) return true;
      return (
        ticket.ticketNumber.toLowerCase().includes(q) ||
        ticket.requesterName.toLowerCase().includes(q) ||
        ticket.deviceHostname.toLowerCase().includes(q) ||
        ticket.subject.toLowerCase().includes(q) ||
        (ticket.companyName ?? '').toLowerCase().includes(q) ||
        (ticket.lastMessagePreview ?? '').toLowerCase().includes(q)
      );
    });
  }, [allTickets, statusTab, searchTerm]);

  // Seleciona automaticamente o primeiro chamado em desktop se nenhum estiver selecionado
  useEffect(() => {
    if (!selectedTicketId && filteredTickets.length > 0 && window.innerWidth >= 1024) {
      setSelectedTicketId(filteredTickets[0].id);
    }
  }, [selectedTicketId, filteredTickets]);

  const handleSelectTicket = (ticketId: string) => {
    setSelectedTicketId(ticketId);
    setSendError(null);
    lastMessageCountRef.current = 0;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('ticketId', ticketId);
    setSearchParams(nextParams, { replace: true });
  };

  const handleClearSelectionMobile = () => {
    setSelectedTicketId(null);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('ticketId');
    setSearchParams(nextParams, { replace: true });
  };

  const detailQuery = useQuery({
    queryKey: ['ticket-detail', selectedTicketId],
    queryFn: () => api.get<SupportTicketDetail>(`/api/v1/tickets/${selectedTicketId}`),
    enabled: Boolean(selectedTicketId),
    refetchInterval: 3_000,
  });

  const activeTicket =
    detailQuery.data?.ticket ??
    allTickets.find((t) => t.id === selectedTicketId) ??
    null;

  const messages: SupportTicketMessage[] = detailQuery.data?.messages ?? [];

  // Auto-scroll quando chegam novas mensagens ou ao abrir um chamado
  useEffect(() => {
    if (messages.length > 0 && messages.length !== lastMessageCountRef.current) {
      messagesEndRef.current?.scrollIntoView({
        behavior: lastMessageCountRef.current === 0 ? 'auto' : 'smooth',
      });
      lastMessageCountRef.current = messages.length;
    }
  }, [messages.length, selectedTicketId]);

  // Ao abrir um chamado que tinha mensagens não lidas, atualiza a lista e o dashboard
  useEffect(() => {
    if (detailQuery.data && selectedTicketId) {
      const listItem = allTickets.find((t) => t.id === selectedTicketId);
      if (listItem && listItem.unreadForTechCount > 0) {
        void queryClient.invalidateQueries({ queryKey: ['tickets'] });
        void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      }
    }
  }, [detailQuery.data, selectedTicketId, allTickets, queryClient]);

  const sendMessageMutation = useMutation({
    mutationFn: async (body: string) => {
      if (!selectedTicketId) throw new Error('Nenhum chamado selecionado.');
      return api.post<SupportTicketMessage>(`/api/v1/tickets/${selectedTicketId}/messages`, {
        body,
        senderName: user?.fullName || user?.email || 'Equipe de TI',
      });
    },
    onSuccess: () => {
      setReplyText('');
      setSendError(null);
      void queryClient.invalidateQueries({ queryKey: ['ticket-detail', selectedTicketId] });
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setSendError(
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar a mensagem. Tente novamente.'
      );
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: async (status: SupportTicketStatus) => {
      if (!selectedTicketId) throw new Error('Nenhum chamado selecionado.');
      return api.patch<SupportTicketSummary>(`/api/v1/tickets/${selectedTicketId}`, {
        status,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ticket-detail', selectedTicketId] });
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const handleSendMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || sendMessageMutation.isPending || !selectedTicketId) return;
    sendMessageMutation.mutate(trimmed);
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (ticketsQuery.isLoading) {
    return <LoadingState message="Carregando central de chamados..." />;
  }

  if (ticketsQuery.isError) {
    return (
      <ErrorState
        title="Não foi possível carregar os chamados"
        error={ticketsQuery.error}
        onRetry={() => void ticketsQuery.refetch()}
      />
    );
  }

  return (
    <div className="flex h-[calc(100vh-7.5rem)] min-h-[560px] flex-col gap-4">
      {/* Cabeçalho compacto da Central de Chamados */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <Headset className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                Chamados &amp; Atendimento ao Vivo
              </h1>
              {tabCounts.open > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-600" />
                  {tabCounts.open} {tabCounts.open === 1 ? 'aberto' : 'abertos'}
                </span>
              )}
              {tabCounts.unreadTotal > 0 && (
                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300">
                  {tabCounts.unreadTotal}{' '}
                  {tabCounts.unreadTotal === 1 ? 'não lida' : 'não lidas'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Solicitações abertas diretamente pelos usuários nos computadores gerenciados, com chat em tempo real e acesso remoto instantâneo.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void ticketsQuery.refetch();
            if (selectedTicketId) {
              void detailQuery.refetch();
            }
          }}
          className="iw-btn-secondary"
          disabled={ticketsQuery.isFetching}
        >
          <RefreshCw className={cn('h-4 w-4', ticketsQuery.isFetching && 'animate-spin')} />
          Atualizar
        </button>
      </div>

      {/* Split-Pane Help Desk */}
      <div className="iw-card flex min-h-0 flex-1 overflow-hidden">
        {/* Coluna Esquerda: Lista de Chamados */}
        <section
          aria-label="Lista de chamados"
          className={cn(
            'flex w-full shrink-0 flex-col border-r border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/50 lg:w-[370px] xl:w-[400px]',
            selectedTicketId ? 'hidden lg:flex' : 'flex'
          )}
        >
          {/* Busca e Filtros */}
          <div className="space-y-3 border-b border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar por nº, usuário, computador ou assunto..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100 dark:focus:bg-slate-900"
              />
            </div>

            <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
              {FILTER_TABS.map((tab) => {
                const count = tabCounts[tab.id];
                const isActive = statusTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusTab(tab.id)}
                    className={cn(
                      'flex flex-col items-center justify-center rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition',
                      isActive
                        ? 'bg-white text-brand-700 shadow-sm dark:bg-slate-900 dark:text-brand-400'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    )}
                  >
                    <span className="truncate">{tab.label}</span>
                    <span
                      className={cn(
                        'mt-0.5 font-mono text-[10px] tabular-nums',
                        isActive
                          ? 'text-brand-600 dark:text-brand-400'
                          : 'text-slate-400 dark:text-slate-500'
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lista Rolável */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {filteredTickets.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-400 dark:bg-slate-800">
                  <MessageSquare className="h-6 w-6" />
                </div>
                <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
                  Nenhum chamado encontrado
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {searchTerm || statusTab !== 'all'
                    ? 'Ajuste os filtros ou a busca para visualizar outros chamados.'
                    : 'Quando um usuário abrir um chamado pelo atalho na área de trabalho, ele aparecerá aqui instantaneamente.'}
                </p>
              </div>
            ) : (
              filteredTickets.map((ticket) => {
                const isSelected = ticket.id === selectedTicketId;
                const hasUnread = ticket.unreadForTechCount > 0;
                const isUrgent = ticket.priority === 'Urgent' || ticket.priority === 'High';

                return (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => handleSelectTicket(ticket.id)}
                    className={cn(
                      'w-full px-4 py-3.5 text-left transition focus:outline-none',
                      isSelected
                        ? 'border-l-[3px] border-l-brand-600 bg-brand-50/70 dark:bg-brand-950/30'
                        : 'border-l-[3px] border-l-transparent bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/60',
                      hasUnread && !isSelected && 'bg-red-50/30 dark:bg-red-950/15'
                    )}
                  >
                    {/* Linha 1: Número + Status + Não lidos + Horário */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">
                          {ticket.ticketNumber}
                        </span>
                        <TicketStatusBadge
                          status={ticket.status}
                          className="px-2 py-0 text-[10px]"
                        />
                        {isUrgent && (
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase',
                              ticket.priority === 'Urgent'
                                ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                                : 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'
                            )}
                          >
                            {ticket.priority === 'Urgent' ? 'Urgente' : 'Alta'}
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {hasUnread && (
                          <span
                            className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-600 px-1.5 font-mono text-[10px] font-bold text-white shadow-sm"
                            title={`${ticket.unreadForTechCount} mensagem(ns) não lida(s)`}
                          >
                            {ticket.unreadForTechCount}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">
                          {formatRelativeTime(ticket.lastMessageAtUtc || ticket.openedAtUtc)}
                        </span>
                      </div>
                    </div>

                    {/* Linha 2: Assunto */}
                    <p
                      className={cn(
                        'mt-1.5 truncate text-sm text-slate-900 dark:text-slate-100',
                        hasUnread ? 'font-bold' : 'font-semibold'
                      )}
                    >
                      {ticket.subject}
                    </p>

                    {/* Linha 3: Usuário e Computador */}
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 truncate font-medium">
                        <User className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="truncate">{ticket.requesterName}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-brand-700 dark:text-brand-400">
                        <Monitor className="h-3.5 w-3.5 shrink-0" />
                        {ticket.deviceHostname}
                      </span>
                    </div>

                    {/* Linha 4: Preview da última mensagem */}
                    {ticket.lastMessagePreview && (
                      <p className="mt-1.5 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                        {ticket.lastMessagePreview}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Coluna Direita: Bate-Papo ao Vivo */}
        <section
          aria-label="Atendimento e bate-papo do chamado"
          className={cn(
            'flex min-w-0 flex-1 flex-col bg-slate-50/40 dark:bg-slate-950/40',
            !selectedTicketId ? 'hidden lg:flex' : 'flex'
          )}
        >
          {!selectedTicketId || !activeTicket ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <EmptyState
                icon={<Headset className="h-6 w-6" />}
                title="Selecione um chamado para iniciar o atendimento"
                description="Escolha um chamado na lista à esquerda para visualizar o histórico completo, conversar ao vivo com o usuário ou iniciar acesso remoto direto ao equipamento."
              />
            </div>
          ) : (
            <>
              {/* Cabeçalho do Chamado */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex min-w-0 items-start gap-3">
                  <button
                    type="button"
                    onClick={handleClearSelectionMobile}
                    className="mt-0.5 rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
                    aria-label="Voltar para a lista de chamados"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                        {activeTicket.ticketNumber}
                      </span>
                      <h2 className="truncate text-base font-bold text-slate-900 dark:text-white">
                        {activeTicket.subject}
                      </h2>
                      <TicketPriorityBadge
                        priority={activeTicket.priority}
                        className="px-2 py-0 text-[11px]"
                      />
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                        <User className="h-3.5 w-3.5 text-slate-400" />
                        {activeTicket.requesterName}
                      </span>

                      <button
                        type="button"
                        onClick={() => navigate(`/devices/${activeTicket.deviceId}`)}
                        className="inline-flex items-center gap-1.5 font-mono font-semibold text-brand-600 hover:underline dark:text-brand-400"
                        title="Abrir detalhes do equipamento"
                      >
                        <Monitor className="h-3.5 w-3.5" />
                        {activeTicket.deviceHostname}
                      </button>

                      {activeTicket.companyName && (
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="h-3.5 w-3.5 text-slate-400" />
                          {activeTicket.companyName}
                        </span>
                      )}

                      <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                        <Clock className="h-3.5 w-3.5 text-slate-400" />
                        Aberto em {formatDateTime(activeTicket.openedAtUtc)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Ações rápidas: Conectar Remoto + Seletor/Badge de Status */}
                <div className="flex flex-wrap items-center gap-2">
                  {canRemoteConnect && (
                    <button
                      type="button"
                      onClick={() => navigate(`/devices/${activeTicket.deviceId}/remote`)}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                      title={`Iniciar acesso remoto em ${activeTicket.deviceHostname}`}
                    >
                      <ScreenShare className="h-4 w-4" />
                      Conectar Remoto
                    </button>
                  )}

                  {canManageTicketStatus ? (
                    <div className="flex items-center gap-1.5">
                      <label htmlFor="ticket-status-select" className="sr-only">
                        Status do chamado
                      </label>
                      <select
                        id="ticket-status-select"
                        value={activeTicket.status}
                        disabled={updateStatusMutation.isPending}
                        onChange={(e) =>
                          updateStatusMutation.mutate(e.target.value as SupportTicketStatus)
                        }
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        {ALL_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {TICKET_STATUS_LABEL[st]}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <TicketStatusBadge status={activeTicket.status} className="px-2.5 py-1 text-xs" />
                  )}
                </div>
              </div>

              {/* Área de Mensagens ao Vivo */}
              <div className="flex-1 space-y-3 overflow-y-auto px-5 py-5">
                {detailQuery.isLoading ? (
                  <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
                    <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
                    Carregando conversa...
                  </div>
                ) : detailQuery.isError ? (
                  <ErrorState
                    title="Erro ao carregar mensagens"
                    error={detailQuery.error}
                    onRetry={() => void detailQuery.refetch()}
                  />
                ) : messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center">
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      Nenhuma mensagem registrada neste chamado ainda.
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Envie uma mensagem abaixo para iniciar o bate-papo ao vivo com{' '}
                      {activeTicket.requesterName}.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    if (msg.senderType === 'System') {
                      return (
                        <div key={msg.id} className="flex justify-center py-1">
                          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-100/90 px-3.5 py-1 text-[11px] font-medium text-slate-600 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300">
                            <span>{msg.body}</span>
                            <span className="font-mono text-[10px] text-slate-400">
                              {formatMessageTime(msg.sentAtUtc)}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    const isTechnician = msg.senderType === 'Technician';

                    return (
                      <div
                        key={msg.id}
                        className={cn(
                          'flex flex-col',
                          isTechnician ? 'items-end' : 'items-start'
                        )}
                      >
                        <div
                          className={cn(
                            'mb-1 flex items-center gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400',
                            isTechnician && 'flex-row-reverse'
                          )}
                        >
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            {msg.senderName}
                          </span>
                          <span className="font-mono text-[10px]">
                            {formatMessageTime(msg.sentAtUtc)}
                          </span>
                        </div>

                        <div
                          className={cn(
                            'max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow-sm whitespace-pre-wrap break-words sm:max-w-[70%]',
                            isTechnician
                              ? 'rounded-tr-sm bg-brand-600 text-white'
                              : 'rounded-tl-sm border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                          )}
                        >
                          {msg.body}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Barra Inferior de Resposta */}
              <form
                onSubmit={handleSendMessage}
                className="border-t border-slate-200 bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900"
              >
                {sendError && (
                  <p className="mb-2 text-xs font-medium text-red-600 dark:text-red-400">
                    {sendError}
                  </p>
                )}

                {activeTicket.status === 'Closed' && (
                  <p className="mb-2 text-xs text-amber-700 dark:text-amber-400">
                    Este chamado está marcado como <strong>Fechado</strong>.{' '}
                    {canManageTicketStatus
                      ? 'Você pode enviar uma mensagem ou alterar o status no seletor acima para reabri-lo.'
                      : 'Envie uma nova mensagem abaixo caso precise complementar este atendimento.'}
                  </p>
                )}

                <div className="flex items-end gap-2.5">
                  <div className="relative flex-1">
                    <textarea
                      rows={2}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      onKeyDown={handleTextareaKeyDown}
                      placeholder={`Responder para ${activeTicket.requesterName}... (Enter para enviar, Shift+Enter para nova linha)`}
                      disabled={sendMessageMutation.isPending}
                      className="w-full resize-none rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:focus:bg-slate-900"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!replyText.trim() || sendMessageMutation.isPending}
                    className="iw-btn-primary h-[46px] shrink-0 rounded-xl px-5"
                  >
                    {sendMessageMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    <span>Enviar</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
