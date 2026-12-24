import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Clock,
  Columns2,
  GripVertical,
  Headset,
  History,
  Kanban,
  List,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  RefreshCw,
  ScreenShare,
  Search,
  Send,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import {
  cn,
  formatDateTime,
  formatRelativeTime,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUS_LABEL,
} from '@/lib/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import { TicketPriorityBadge, TicketStatusBadge } from '@/components/ui/StatusBadge';
import type {
  SupportTicketDetail,
  SupportTicketMessage,
  SupportTicketPriority,
  SupportTicketStatus,
  SupportTicketSummary,
} from '@/types/api';

type ViewMode = 'kanban' | 'list' | 'history';
type DockMode = 'single' | 'split' | 'minimized';
type TicketFilterTab = 'all' | 'open' | 'in_progress' | 'resolved';
type PriorityFilter = 'all' | SupportTicketPriority;

const MAX_OPEN_CHATS = 4;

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

const PRIORITY_OPTIONS: Array<{ value: PriorityFilter; label: string }> = [
  { value: 'all', label: 'Todas as prioridades' },
  { value: 'Urgent', label: TICKET_PRIORITY_LABEL.Urgent },
  { value: 'High', label: TICKET_PRIORITY_LABEL.High },
  { value: 'Normal', label: TICKET_PRIORITY_LABEL.Normal },
  { value: 'Low', label: TICKET_PRIORITY_LABEL.Low },
];

interface KanbanColumnDef {
  id: 'Open' | 'InProgress' | 'WaitingUser' | 'Resolved';
  title: string;
  subtitle: string;
  statuses: SupportTicketStatus[];
  dropStatus: SupportTicketStatus;
  dotClass: string;
  headerAccentClass: string;
  countBadgeClass: string;
}

const KANBAN_COLUMNS: KanbanColumnDef[] = [
  {
    id: 'Open',
    title: 'Abertos',
    subtitle: 'Aguardando início do atendimento',
    statuses: ['Open'],
    dropStatus: 'Open',
    dotClass: 'bg-red-500',
    headerAccentClass: 'border-t-red-500',
    countBadgeClass:
      'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300',
  },
  {
    id: 'InProgress',
    title: 'Em Atendimento',
    subtitle: 'Em análise ou atuação técnica',
    statuses: ['InProgress'],
    dropStatus: 'InProgress',
    dotClass: 'bg-blue-500',
    headerAccentClass: 'border-t-blue-500',
    countBadgeClass:
      'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300',
  },
  {
    id: 'WaitingUser',
    title: 'Aguardando Usuário',
    subtitle: 'Pendente de retorno do solicitante',
    statuses: ['WaitingUser'],
    dropStatus: 'WaitingUser',
    dotClass: 'bg-amber-500',
    headerAccentClass: 'border-t-amber-500',
    countBadgeClass:
      'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
  {
    id: 'Resolved',
    title: 'Resolvidos / Fechados',
    subtitle: 'Concluídos hoje · arquivados às 00h',
    statuses: ['Resolved', 'Closed'],
    dropStatus: 'Resolved',
    dotClass: 'bg-emerald-500',
    headerAccentClass: 'border-t-emerald-500',
    countBadgeClass:
      'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
];

function getNextQuickStatus(status: SupportTicketStatus): SupportTicketStatus | null {
  switch (status) {
    case 'Open':
      return 'InProgress';
    case 'InProgress':
      return 'WaitingUser';
    case 'WaitingUser':
      return 'Resolved';
    default:
      return null;
  }
}

function extractTicketList(
  res: SupportTicketSummary[] | { items?: SupportTicketSummary[] } | null | undefined
): SupportTicketSummary[] {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  return Array.isArray(res.items) ? res.items : [];
}

function getStartOfTodayMs(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function isArchivedTicket(t: SupportTicketSummary, startOfTodayMs: number): boolean {
  if (t.status !== 'Resolved' && t.status !== 'Closed') return false;
  const referenceDate = t.closedAtUtc ?? t.lastMessageAtUtc ?? t.openedAtUtc;
  const timestamp = Date.parse(referenceDate);
  if (Number.isNaN(timestamp)) return false;
  return timestamp < startOfTodayMs;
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

// ============================================================================
// Painel Individual de Chat ao Vivo (reutilizado no Multi-Chat Dock e na Lista)
// ============================================================================

interface TicketChatPaneProps {
  ticketId: string;
  fallbackTicket?: SupportTicketSummary;
  canRemoteConnect: boolean;
  canManageTicketStatus: boolean;
  compact?: boolean;
  onBackMobile?: () => void;
  onClosePane?: () => void;
}

function TicketChatPane({
  ticketId,
  fallbackTicket,
  canRemoteConnect,
  canManageTicketStatus,
  compact = false,
  onBackMobile,
  onClosePane,
}: TicketChatPaneProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [replyText, setReplyText] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastMessageCountRef = useRef<number>(0);

  // Reseta contador de scroll ao trocar o chamado exibido neste painel
  useEffect(() => {
    lastMessageCountRef.current = 0;
    setSendError(null);
  }, [ticketId]);

  const detailQuery = useQuery({
    queryKey: ['ticket-detail', ticketId],
    queryFn: () => api.get<SupportTicketDetail>(`/api/v1/tickets/${ticketId}`),
    enabled: Boolean(ticketId),
    refetchInterval: 3_000,
  });

  const activeTicket = detailQuery.data?.ticket ?? fallbackTicket ?? null;
  const messages: SupportTicketMessage[] = detailQuery.data?.messages ?? [];

  // Auto-scroll quando chegam novas mensagens ou ao abrir o chamado
  useEffect(() => {
    if (messages.length > 0 && messages.length !== lastMessageCountRef.current) {
      messagesEndRef.current?.scrollIntoView({
        behavior: lastMessageCountRef.current === 0 ? 'auto' : 'smooth',
      });
      lastMessageCountRef.current = messages.length;
    }
  }, [messages.length, ticketId]);

  // Ao abrir um chamado com mensagens não lidas, invalida listas e dashboard
  useEffect(() => {
    if (detailQuery.data && fallbackTicket && fallbackTicket.unreadForTechCount > 0) {
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    }
  }, [detailQuery.data, fallbackTicket, queryClient]);

  const sendMessageMutation = useMutation({
    mutationFn: async (body: string) => {
      return api.post<SupportTicketMessage>(`/api/v1/tickets/${ticketId}/messages`, {
        body,
        senderName: user?.fullName || user?.email || 'Equipe de TI',
      });
    },
    onSuccess: () => {
      setReplyText('');
      setSendError(null);
      void queryClient.invalidateQueries({ queryKey: ['ticket-detail', ticketId] });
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
      return api.patch<SupportTicketSummary>(`/api/v1/tickets/${ticketId}`, {
        status,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ticket-detail', ticketId] });
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const handleSendMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || sendMessageMutation.isPending) return;
    sendMessageMutation.mutate(trimmed);
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (!activeTicket && detailQuery.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 p-6 text-sm text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
        Carregando chamado...
      </div>
    );
  }

  if (!activeTicket && detailQuery.isError) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <ErrorState
          title="Não foi possível carregar o chamado"
          error={detailQuery.error}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  if (!activeTicket) {
    return null;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50/40 dark:bg-slate-950/40">
      {/* Cabeçalho do Chamado */}
      <div
        className={cn(
          'flex flex-wrap items-start justify-between gap-2.5 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900',
          compact ? 'px-3.5 py-2.5' : 'px-4 py-3.5'
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          {onBackMobile && (
            <button
              type="button"
              onClick={onBackMobile}
              className="mt-0.5 rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
              aria-label="Voltar para a lista de chamados"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                {activeTicket.ticketNumber}
              </span>
              <h2
                className={cn(
                  'truncate font-bold text-slate-900 dark:text-white',
                  compact ? 'text-sm' : 'text-base'
                )}
                title={activeTicket.subject}
              >
                {activeTicket.subject}
              </h2>
              <TicketPriorityBadge
                priority={activeTicket.priority}
                className="px-2 py-0 text-[10px]"
              />
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-200">
                <User className="h-3.5 w-3.5 text-slate-400" />
                {activeTicket.requesterName}
              </span>

              <button
                type="button"
                onClick={() => navigate(`/devices/${activeTicket.deviceId}`)}
                className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-400"
                title="Abrir detalhes do equipamento"
              >
                <Monitor className="h-3.5 w-3.5" />
                {activeTicket.deviceHostname}
              </button>

              {activeTicket.companyName && (
                <span className="inline-flex items-center gap-1 truncate">
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="truncate">{activeTicket.companyName}</span>
                </span>
              )}

              {!compact && (
                <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <Clock className="h-3.5 w-3.5 text-slate-400" />
                  Aberto em {formatDateTime(activeTicket.openedAtUtc)}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Ações rápidas: Conectar Remoto + Seletor de Status + Fechar (se split) */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {canRemoteConnect && (
            <button
              type="button"
              onClick={() => window.open(`/devices/${activeTicket.deviceId}/remote`, '_blank', 'noopener,noreferrer')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30',
                compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-1.5 text-xs'
              )}
              title={`Iniciar acesso remoto em ${activeTicket.deviceHostname}`}
            >
              <ScreenShare className="h-3.5 w-3.5" />
              <span>{compact ? 'Remoto' : 'Conectar Remoto'}</span>
            </button>
          )}

          {canManageTicketStatus ? (
            <div>
              <label htmlFor={`ticket-status-select-${ticketId}`} className="sr-only">
                Status do chamado
              </label>
              <select
                id={`ticket-status-select-${ticketId}`}
                value={activeTicket.status}
                disabled={updateStatusMutation.isPending}
                onChange={(e) =>
                  updateStatusMutation.mutate(e.target.value as SupportTicketStatus)
                }
                className={cn(
                  'rounded-lg border border-slate-300 bg-white font-semibold text-slate-800 shadow-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100',
                  compact ? 'px-2 py-1.5 text-[11px]' : 'px-2.5 py-1.5 text-xs'
                )}
              >
                {ALL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {TICKET_STATUS_LABEL[st]}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <TicketStatusBadge status={activeTicket.status} className="px-2 py-1 text-[11px]" />
          )}

          {onClosePane && (
            <button
              type="button"
              onClick={onClosePane}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              title="Fechar este atendimento"
              aria-label={`Fechar chamado ${activeTicket.ticketNumber}`}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Área de Mensagens ao Vivo */}
      <div
        className={cn(
          'flex-1 space-y-3 overflow-y-auto',
          compact ? 'px-3.5 py-3.5' : 'px-4 py-4'
        )}
      >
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
                  <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-100/90 px-3 py-1 text-[11px] font-medium text-slate-600 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300">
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
                className={cn('flex flex-col', isTechnician ? 'items-end' : 'items-start')}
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
                    'max-w-[86%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed shadow-sm whitespace-pre-wrap break-words',
                    !compact && 'sm:max-w-[76%]',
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
        className={cn(
          'border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900',
          compact ? 'px-3 py-2.5' : 'px-4 py-3'
        )}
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
              ? 'Envie uma mensagem ou altere o status acima para reabri-lo.'
              : 'Envie uma nova mensagem abaixo caso precise complementar este atendimento.'}
          </p>
        )}

        <div className="flex items-end gap-2">
          <div className="relative flex-1">
            <textarea
              rows={compact ? 2 : 2}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={handleTextareaKeyDown}
              placeholder={`Responder para ${activeTicket.requesterName}... (Enter envia)`}
              disabled={sendMessageMutation.isPending}
              className="w-full resize-none rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:focus:bg-slate-900"
            />
          </div>

          <button
            type="submit"
            disabled={!replyText.trim() || sendMessageMutation.isPending}
            className={cn(
              'iw-btn-primary h-[42px] shrink-0 rounded-xl',
              compact ? 'px-3.5' : 'px-4'
            )}
          >
            {sendMessageMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span className={cn(compact && 'hidden sm:inline')}>Enviar</span>
          </button>
        </div>
      </form>
    </div>
  );
}

// ============================================================================
// Card Kanban de Chamado
// ============================================================================

interface KanbanTicketCardProps {
  ticket: SupportTicketSummary;
  isOpenInDock: boolean;
  isActiveChat: boolean;
  isDragging: boolean;
  isUpdatingStatus: boolean;
  canRemoteConnect: boolean;
  canManageTicketStatus: boolean;
  onOpenChat: (ticketId: string) => void;
  onRemoteConnect: (deviceId: string) => void;
  onQuickAdvance: (ticketId: string, nextStatus: SupportTicketStatus) => void;
  onDragStart: (e: React.DragEvent<HTMLDivElement>, ticket: SupportTicketSummary) => void;
  onDragEnd: () => void;
}

function KanbanTicketCard({
  ticket,
  isOpenInDock,
  isActiveChat,
  isDragging,
  isUpdatingStatus,
  canRemoteConnect,
  canManageTicketStatus,
  onOpenChat,
  onRemoteConnect,
  onQuickAdvance,
  onDragStart,
  onDragEnd,
}: KanbanTicketCardProps) {
  const hasUnread = ticket.unreadForTechCount > 0;
  const nextStatus = canManageTicketStatus ? getNextQuickStatus(ticket.status) : null;

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={canManageTicketStatus}
      onDragStart={(e) => {
        if (!canManageTicketStatus) return;
        onDragStart(e, ticket);
      }}
      onDragEnd={onDragEnd}
      onClick={() => onOpenChat(ticket.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenChat(ticket.id);
        }
      }}
      className={cn(
        'group relative flex flex-col rounded-xl border bg-white p-3.5 text-left shadow-sm transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-brand-500/40 dark:bg-slate-900',
        canManageTicketStatus && 'cursor-grab active:cursor-grabbing',
        !canManageTicketStatus && 'cursor-pointer',
        isDragging && 'scale-[0.98] opacity-45 ring-2 ring-brand-500/50',
        isActiveChat
          ? 'border-brand-500 ring-2 ring-brand-500/20 dark:border-brand-400'
          : isOpenInDock
            ? 'border-brand-300 bg-brand-50/20 dark:border-brand-800 dark:bg-brand-950/20'
            : hasUnread
              ? 'border-red-300/90 bg-red-50/25 hover:border-red-400 dark:border-red-900/70 dark:bg-red-950/15'
              : 'border-slate-200/90 hover:border-slate-300 hover:shadow-md dark:border-slate-800 dark:hover:border-slate-700'
      )}
    >
      {/* Linha Superior: Número + Prioridade + Não lidas + Drag handle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {canManageTicketStatus && (
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-300 transition group-hover:text-slate-500 dark:text-slate-600 dark:group-hover:text-slate-400" />
          )}
          <span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-100">
            {ticket.ticketNumber}
          </span>
          <TicketPriorityBadge
            priority={ticket.priority}
            className="px-1.5 py-0 text-[10px]"
          />
          {ticket.status === 'Closed' && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
              Fechado
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {hasUnread && (
            <span
              className="inline-flex h-5 min-w-[20px] items-center justify-center gap-1 rounded-full bg-red-600 px-1.5 font-mono text-[10px] font-bold text-white shadow-sm"
              title={`${ticket.unreadForTechCount} mensagem(ns) não lida(s)`}
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
              {ticket.unreadForTechCount}
            </span>
          )}
          {isOpenInDock && (
            <span
              className="rounded-full bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-300"
              title="Aberto no painel de atendimento"
            >
              Em chat
            </span>
          )}
        </div>
      </div>

      {/* Assunto */}
      <h3
        className={cn(
          'mt-2 line-clamp-2 text-sm leading-snug text-slate-900 dark:text-white',
          hasUnread ? 'font-bold' : 'font-semibold'
        )}
      >
        {ticket.subject}
      </h3>

      {/* Equipamento, Empresa e Solicitante */}
      <div className="mt-2.5 space-y-1 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-brand-700 dark:text-brand-400">
            <Monitor className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{ticket.deviceHostname}</span>
          </span>

          {ticket.companyName && (
            <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <Building2 className="h-3 w-3 shrink-0 text-slate-400" />
              <span className="truncate">{ticket.companyName}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
          <User className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span className="truncate font-medium">{ticket.requesterName}</span>
        </div>
      </div>

      {/* Preview da última mensagem (2 linhas) */}
      {ticket.lastMessagePreview && (
        <p className="mt-2.5 line-clamp-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs leading-relaxed text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
          {ticket.lastMessagePreview}
        </p>
      )}

      {/* Meta: Tempo relativo + Técnico responsável */}
      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3 w-3 text-slate-400" />
          {formatRelativeTime(ticket.lastMessageAtUtc || ticket.openedAtUtc)}
        </span>

        {ticket.assignedToUserName ? (
          <span
            className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-slate-600 dark:text-slate-300"
            title={`Responsável: ${ticket.assignedToUserName}`}
          >
            <UserCheck className="h-3 w-3 shrink-0 text-brand-500" />
            <span className="truncate">{ticket.assignedToUserName}</span>
          </span>
        ) : (
          <span className="text-[10px] italic text-slate-400 dark:text-slate-500">
            Sem responsável
          </span>
        )}
      </div>

      {/* Rodapé de Ações Rápidas */}
      <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenChat(ticket.id);
            }}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
              isOpenInDock
                ? 'bg-brand-600 text-white hover:bg-brand-700'
                : 'bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-900/60'
            )}
          >
            <MessageSquare className="h-3 w-3" />
            <span>{isOpenInDock ? 'Focar Chat' : 'Abrir Chat'}</span>
          </button>

          {canRemoteConnect && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemoteConnect(ticket.deviceId);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
              title={`Acesso remoto em ${ticket.deviceHostname}`}
            >
              <ScreenShare className="h-3 w-3" />
              <span>Conectar</span>
            </button>
          )}
        </div>

        {nextStatus && (
          <button
            type="button"
            disabled={isUpdatingStatus}
            onClick={(e) => {
              e.stopPropagation();
              onQuickAdvance(ticket.id, nextStatus);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-brand-700 dark:hover:text-brand-300"
            title={`Avançar para ${TICKET_STATUS_LABEL[nextStatus]}`}
            aria-label={`Avançar ${ticket.ticketNumber} para ${TICKET_STATUS_LABEL[nextStatus]}`}
          >
            {isUpdatingStatus ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <ArrowRight className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Página Principal: Central de Chamados (Kanban + Lista + Multi-Chat Dock)
// ============================================================================

export function TicketsPage() {
  const { selectedCompanyId, hasPermission } = useAuth();
  const canRemoteConnect = hasPermission('remote.connect');
  const canManageTicketStatus =
    hasPermission('devices.manage') || hasPermission('alerts.manage');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlTicketId = searchParams.get('ticketId');

  // Modo de visualização: Kanban (padrão), Lista (split-pane) ou Histórico de Chamados
  const [viewMode, setViewMode] = useState<ViewMode>('kanban');
  const [statusTab, setStatusTab] = useState<TicketFilterTab>('all');
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Controle automático da virada do dia (00:00 local) para arquivamento sem F5
  const [dayKey, setDayKey] = useState<number>(() => getStartOfTodayMs());

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      const currentStartOfToday = getStartOfTodayMs();
      setDayKey((prev) => (prev === currentStartOfToday ? prev : currentStartOfToday));
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  // Gerenciamento simultâneo de até 4 chamados abertos
  const [openChatIds, setOpenChatIds] = useState<string[]>(() =>
    urlTicketId ? [urlTicketId] : []
  );
  const [activeChatId, setActiveChatId] = useState<string | null>(urlTicketId);
  const [dockMode, setDockMode] = useState<DockMode>('single');

  // Drag & Drop no Kanban
  const [draggingTicketId, setDraggingTicketId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<KanbanColumnDef['id'] | null>(null);
  const [statusMoveError, setStatusMoveError] = useState<string | null>(null);
  const [updatingTicketId, setUpdatingTicketId] = useState<string | null>(null);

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

  const ticketsById = useMemo(() => {
    const map = new Map<string, SupportTicketSummary>();
    for (const t of allTickets) {
      map.set(t.id, t);
    }
    return map;
  }, [allTickets]);

  const syncUrlTicketId = useCallback(
    (ticketId: string | null) => {
      const current = searchParams.get('ticketId');
      if (current === ticketId) return;
      const nextParams = new URLSearchParams(searchParams);
      if (ticketId) {
        nextParams.set('ticketId', ticketId);
      } else {
        nextParams.delete('ticketId');
      }
      setSearchParams(nextParams, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  // Abre ou foca um chamado no Multi-Chat Dock (mantendo até 4 abas simultâneas)
  const openOrFocusChat = useCallback(
    (ticketId: string) => {
      setOpenChatIds((prev) => {
        if (prev.includes(ticketId)) return prev;
        if (prev.length < MAX_OPEN_CHATS) return [...prev, ticketId];
        // Substitui a aba mais antiga que não seja a atualmente ativa
        const indexToReplace = prev.findIndex((id) => id !== activeChatId);
        const next = [...prev];
        if (indexToReplace >= 0) {
          next.splice(indexToReplace, 1);
        } else {
          next.shift();
        }
        return [...next, ticketId];
      });
      setActiveChatId(ticketId);
      setDockMode((prev) => (prev === 'minimized' ? 'single' : prev));
      syncUrlTicketId(ticketId);
    },
    [activeChatId, syncUrlTicketId]
  );

  // Fecha uma aba específica do Multi-Chat Dock
  const closeChatTab = useCallback(
    (ticketId: string) => {
      setOpenChatIds((prev) => {
        const next = prev.filter((id) => id !== ticketId);
        if (activeChatId === ticketId) {
          const fallbackNext = next[next.length - 1] ?? null;
          setActiveChatId(fallbackNext);
          syncUrlTicketId(fallbackNext);
        }
        if (next.length < 2) {
          setDockMode((mode) => (mode === 'split' ? 'single' : mode));
        }
        return next;
      });
    },
    [activeChatId, syncUrlTicketId]
  );

  // Fecha todo o painel de chat voltando ao Kanban em tela cheia
  const closeAllChats = useCallback(() => {
    setOpenChatIds([]);
    setActiveChatId(null);
    setDockMode('single');
    syncUrlTicketId(null);
  }, [syncUrlTicketId]);

  // Sincroniza quando a URL muda (ex.: clique no alerta flutuante ou no banner do Dashboard)
  useEffect(() => {
    if (!urlTicketId) return;
    setOpenChatIds((prev) => {
      if (prev.includes(urlTicketId)) return prev;
      if (prev.length < MAX_OPEN_CHATS) return [...prev, urlTicketId];
      return [...prev.slice(1), urlTicketId];
    });
    setActiveChatId(urlTicketId);
    setDockMode((prev) => (prev === 'minimized' ? 'single' : prev));
  }, [urlTicketId]);

  // Separação automática: chamados do quadro de hoje vs. arquivados após 00:00
  const activeBoardTickets = useMemo(
    () => allTickets.filter((t) => !isArchivedTicket(t, dayKey)),
    [allTickets, dayKey]
  );

  const archivedTickets = useMemo(
    () => allTickets.filter((t) => isArchivedTicket(t, dayKey)),
    [allTickets, dayKey]
  );

  // Contadores resumidos para o cabeçalho e abas do modo Lista (apenas chamados não arquivados)
  const summaryCounts = useMemo(() => {
    const open = activeBoardTickets.filter((t) => t.status === 'Open').length;
    const inProgress = activeBoardTickets.filter((t) => t.status === 'InProgress').length;
    const waitingUser = activeBoardTickets.filter((t) => t.status === 'WaitingUser').length;
    const resolved = activeBoardTickets.filter(
      (t) => t.status === 'Resolved' || t.status === 'Closed'
    ).length;
    const unreadTotal = activeBoardTickets.reduce(
      (sum, t) => sum + (t.unreadForTechCount || 0),
      0
    );
    return {
      all: activeBoardTickets.length,
      open,
      inProgressOnly: inProgress,
      in_progress: inProgress + waitingUser,
      waitingUser,
      resolved,
      unreadTotal,
      archived: archivedTickets.length,
    };
  }, [activeBoardTickets, archivedTickets.length]);

  const matchesSearchAndPriority = useCallback(
    (ticket: SupportTicketSummary) => {
      if (priorityFilter !== 'all' && ticket.priority !== priorityFilter) {
        return false;
      }
      const q = searchTerm.trim().toLowerCase();
      if (!q) return true;
      return (
        ticket.ticketNumber.toLowerCase().includes(q) ||
        ticket.requesterName.toLowerCase().includes(q) ||
        ticket.deviceHostname.toLowerCase().includes(q) ||
        ticket.subject.toLowerCase().includes(q) ||
        (ticket.companyName ?? '').toLowerCase().includes(q) ||
        (ticket.assignedToUserName ?? '').toLowerCase().includes(q) ||
        (ticket.lastMessagePreview ?? '').toLowerCase().includes(q)
      );
    },
    [priorityFilter, searchTerm]
  );

  // Filtro base (busca + prioridade) usado tanto no Kanban quanto na Lista do Dia
  const baseFilteredTickets = useMemo(
    () => activeBoardTickets.filter(matchesSearchAndPriority),
    [activeBoardTickets, matchesSearchAndPriority]
  );

  // Filtro aplicado ao Histórico de Chamados arquivados
  const filteredArchivedTickets = useMemo(
    () => archivedTickets.filter(matchesSearchAndPriority),
    [archivedTickets, matchesSearchAndPriority]
  );

  // Lista filtrada por sub-aba de status (para o modo Lista clássico)
  const listFilteredTickets = useMemo(() => {
    return baseFilteredTickets.filter((ticket) => {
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
      return true;
    });
  }, [baseFilteredTickets, statusTab]);

  // No modo Lista em desktop, garante que algum chamado fique selecionado se existir
  useEffect(() => {
    if (
      viewMode === 'list' &&
      !activeChatId &&
      listFilteredTickets.length > 0 &&
      window.innerWidth >= 1024
    ) {
      openOrFocusChat(listFilteredTickets[0].id);
    }
  }, [viewMode, activeChatId, listFilteredTickets, openOrFocusChat]);

  // Mutation de mudança de status (usada por Drag & Drop e seta rápida nos cards Kanban)
  const moveStatusMutation = useMutation({
    mutationFn: async ({
      ticketId,
      status,
    }: {
      ticketId: string;
      status: SupportTicketStatus;
    }) => {
      setUpdatingTicketId(ticketId);
      setStatusMoveError(null);
      return api.patch<SupportTicketSummary>(`/api/v1/tickets/${ticketId}`, { status });
    },
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      void queryClient.invalidateQueries({
        queryKey: ['ticket-detail', variables.ticketId],
      });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setStatusMoveError(
        err instanceof Error
          ? err.message
          : 'Não foi possível atualizar o status do chamado.'
      );
    },
    onSettled: () => {
      setUpdatingTicketId(null);
    },
  });

  // Handlers de Drag & Drop HTML5
  const handleDragStart = (
    e: React.DragEvent<HTMLDivElement>,
    ticket: SupportTicketSummary
  ) => {
    if (!canManageTicketStatus) return;
    setDraggingTicketId(ticket.id);
    e.dataTransfer.setData('text/plain', ticket.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragEnd = () => {
    setDraggingTicketId(null);
    setDragOverColumn(null);
  };

  const handleColumnDragOver = (
    e: React.DragEvent<HTMLElement>,
    columnId: KanbanColumnDef['id']
  ) => {
    if (!canManageTicketStatus) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverColumn !== columnId) {
      setDragOverColumn(columnId);
    }
  };

  const handleColumnDrop = (
    e: React.DragEvent<HTMLElement>,
    column: KanbanColumnDef
  ) => {
    e.preventDefault();
    setDragOverColumn(null);
    if (!canManageTicketStatus) return;

    const ticketId = e.dataTransfer.getData('text/plain') || draggingTicketId;
    setDraggingTicketId(null);
    if (!ticketId) return;

    const ticket = ticketsById.get(ticketId);
    if (!ticket) return;

    // Se o chamado já pertence a esta coluna, não faz PATCH desnecessário
    if (column.statuses.includes(ticket.status)) return;

    moveStatusMutation.mutate({ ticketId, status: column.dropStatus });
  };

  // Determina qual segundo chamado exibir no modo Lado a Lado (split)
  const secondarySplitChatId = useMemo(() => {
    if (dockMode !== 'split' || openChatIds.length < 2) return null;
    const other = openChatIds.find((id) => id !== activeChatId);
    return other ?? null;
  }, [dockMode, openChatIds, activeChatId]);

  const handleRefreshAll = () => {
    void ticketsQuery.refetch();
    for (const id of openChatIds) {
      void queryClient.invalidateQueries({ queryKey: ['ticket-detail', id] });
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

  const hasOpenDock =
    (viewMode === 'kanban' || viewMode === 'history') && openChatIds.length > 0;
  const isDockExpanded = hasOpenDock && dockMode !== 'minimized';

  return (
    <div className="relative flex h-[calc(100vh-7.5rem)] min-h-[580px] flex-col gap-3.5">
      {/* Cabeçalho e Barra de Controles */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
              <Headset className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Central de Chamados
                </h1>

                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                    summaryCounts.open > 0
                      ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      summaryCounts.open > 0 ? 'animate-pulse bg-red-600' : 'bg-slate-400'
                    )}
                  />
                  {summaryCounts.open}{' '}
                  {summaryCounts.open === 1 ? 'Aberto' : 'Abertos'}
                </span>

                <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                  {summaryCounts.inProgressOnly} Em Atendimento
                </span>

                {summaryCounts.unreadTotal > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300">
                    {summaryCounts.unreadTotal}{' '}
                    {summaryCounts.unreadTotal === 1 ? 'Não lida' : 'Não lidas'}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Gerencie chamados em fluxo Kanban, arraste entre colunas e atenda múltiplos usuários simultaneamente em tempo real.
              </p>
            </div>
          </div>

          {/* Alternador Kanban | Lista | Histórico + Atualizar */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Modo de visualização"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
            >
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition',
                  viewMode === 'kanban'
                    ? 'bg-white text-brand-700 shadow-sm dark:bg-slate-900 dark:text-brand-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                )}
              >
                <Kanban className="h-3.5 w-3.5" />
                Quadro Kanban
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition',
                  viewMode === 'list'
                    ? 'bg-white text-brand-700 shadow-sm dark:bg-slate-900 dark:text-brand-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                )}
              >
                <List className="h-3.5 w-3.5" />
                Lista
              </button>
              <button
                type="button"
                onClick={() => setViewMode('history')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition',
                  viewMode === 'history'
                    ? 'bg-white text-brand-700 shadow-sm dark:bg-slate-900 dark:text-brand-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                )}
              >
                <History className="h-3.5 w-3.5" />
                <span>Histórico de Chamados ({summaryCounts.archived})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleRefreshAll}
              className="iw-btn-secondary"
              disabled={ticketsQuery.isFetching}
            >
              <RefreshCw
                className={cn('h-4 w-4', ticketsQuery.isFetching && 'animate-spin')}
              />
              Atualizar
            </button>
          </div>
        </div>

        {/* Barra de Filtros: Busca + Prioridade + Indicador de chats abertos */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[240px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nº, usuário, computador, empresa ou assunto..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 shadow-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="ticket-priority-filter" className="sr-only">
              Filtrar por prioridade
            </label>
            <select
              id="ticket-priority-filter"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as PriorityFilter)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {(searchTerm || priorityFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setPriorityFilter('all');
              }}
              className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
            >
              Limpar filtros (
              {viewMode === 'history'
                ? `${filteredArchivedTickets.length} de ${archivedTickets.length}`
                : `${baseFilteredTickets.length} de ${activeBoardTickets.length}`}
              )
            </button>
          )}

          {canManageTicketStatus && viewMode === 'kanban' && (
            <span className="ml-auto hidden text-[11px] text-slate-400 dark:text-slate-500 xl:inline">
              Dica: arraste os cards entre colunas para alterar o status ou clique para abrir o chat simultâneo.
            </span>
          )}
        </div>

        {statusMoveError && (
          <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300">
            <span>{statusMoveError}</span>
            <button
              type="button"
              onClick={() => setStatusMoveError(null)}
              className="ml-3 rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/50"
              aria-label="Fechar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* ====================================================================
          MODO 1: QUADRO KANBAN (PADRÃO)
         ==================================================================== */}
      {viewMode === 'kanban' ? (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto pb-2 md:grid-cols-2 xl:grid-cols-4 xl:overflow-hidden">
            {KANBAN_COLUMNS.map((column) => {
              const columnTickets = baseFilteredTickets.filter((t) =>
                column.statuses.includes(t.status)
              );
              const isDropTarget = dragOverColumn === column.id;
              const unreadInCol = columnTickets.reduce(
                (sum, t) => sum + (t.unreadForTechCount || 0),
                0
              );

              return (
                <section
                  key={column.id}
                  aria-label={`Coluna ${column.title}`}
                  onDragOver={(e) => handleColumnDragOver(e, column.id)}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDragOverColumn((prev) => (prev === column.id ? null : prev));
                    }
                  }}
                  onDrop={(e) => handleColumnDrop(e, column)}
                  className={cn(
                    'flex min-h-[340px] flex-col rounded-xl border border-t-[3px] bg-slate-100/75 transition-all dark:bg-slate-900/55 xl:min-h-0',
                    column.headerAccentClass,
                    isDropTarget
                      ? 'border-dashed border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/25 dark:border-brand-400 dark:bg-brand-950/30'
                      : 'border-slate-200/90 dark:border-slate-800'
                  )}
                >
                  {/* Topo da Coluna */}
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/90">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', column.dotClass)} />
                        <h2 className="truncate text-sm font-bold text-slate-800 dark:text-slate-100">
                          {column.title}
                        </h2>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {column.subtitle}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {unreadInCol > 0 && (
                        <span
                          className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-600 px-1.5 font-mono text-[10px] font-bold text-white"
                          title={`${unreadInCol} mensagem(ns) não lida(s) nesta coluna`}
                        >
                          {unreadInCol}
                        </span>
                      )}
                      <span
                        className={cn(
                          'inline-flex h-6 min-w-[24px] items-center justify-center rounded-full px-2 font-mono text-xs font-bold tabular-nums',
                          column.countBadgeClass
                        )}
                      >
                        {columnTickets.length}
                      </span>
                    </div>
                  </div>

                  {/* Indicador de soltar card durante o Drag */}
                  {isDropTarget && (
                    <div className="mx-3 mt-2.5 rounded-lg border border-dashed border-brand-400 bg-brand-100/70 px-3 py-1.5 text-center text-xs font-semibold text-brand-700 dark:border-brand-600 dark:bg-brand-950/60 dark:text-brand-300">
                      Soltar aqui para mover para {column.title}
                    </div>
                  )}

                  {/* Lista de Cards da Coluna */}
                  <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
                    {columnTickets.length === 0 ? (
                      <div className="flex h-32 flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-white/50 px-4 text-center dark:border-slate-800 dark:bg-slate-900/40">
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Nenhum chamado nesta etapa
                        </p>
                      </div>
                    ) : (
                      columnTickets.map((ticket) => (
                        <KanbanTicketCard
                          key={ticket.id}
                          ticket={ticket}
                          isOpenInDock={openChatIds.includes(ticket.id)}
                          isActiveChat={
                            activeChatId === ticket.id && isDockExpanded
                          }
                          isDragging={draggingTicketId === ticket.id}
                          isUpdatingStatus={updatingTicketId === ticket.id}
                          canRemoteConnect={canRemoteConnect}
                          canManageTicketStatus={canManageTicketStatus}
                          onOpenChat={openOrFocusChat}
                          onRemoteConnect={(deviceId) =>
                            window.open(`/devices/${deviceId}/remote`, '_blank', 'noopener,noreferrer')
                          }
                          onQuickAdvance={(ticketId, nextStatus) =>
                            moveStatusMutation.mutate({ ticketId, status: nextStatus })
                          }
                          onDragStart={handleDragStart}
                          onDragEnd={handleDragEnd}
                        />
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      ) : viewMode === 'history' ? (
        /* ====================================================================
           MODO 3: HISTÓRICO DE CHAMADOS (ARQUIVADOS APÓS 00:00)
           ==================================================================== */
        <div className="iw-card flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-brand-700 dark:hover:text-brand-300"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Voltar ao Quadro de Hoje
              </button>

              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-slate-400" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Histórico de Chamados
                </h2>
                <span className="rounded-full bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {filteredArchivedTickets.length}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Chamados resolvidos ou fechados em dias anteriores são arquivados automaticamente às 00:00.
            </p>
          </div>

          {archivedTickets.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <EmptyState
                icon={<History className="h-6 w-6" />}
                title="Nenhum chamado arquivado ainda"
                description="Chamados resolvidos ou fechados em dias anteriores aparecerão automaticamente aqui após a virada do dia (00:00)."
                action={
                  <button
                    type="button"
                    onClick={() => setViewMode('kanban')}
                    className="iw-btn-secondary"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Voltar ao Quadro de Hoje
                  </button>
                }
              />
            </div>
          ) : filteredArchivedTickets.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <EmptyState
                icon={<Search className="h-6 w-6" />}
                title="Nenhum chamado encontrado no histórico"
                description="Ajuste os filtros de busca ou prioridade para localizar outros chamados arquivados."
                action={
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setPriorityFilter('all');
                    }}
                    className="iw-btn-secondary"
                  >
                    Limpar filtros
                  </button>
                }
              />
            </div>
          ) : (
            <div className="flex-1 overflow-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm dark:divide-slate-800">
                <thead className="sticky top-0 z-10 bg-slate-50/95 text-[11px] font-semibold uppercase tracking-wider text-slate-500 backdrop-blur dark:bg-slate-900/95 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="whitespace-nowrap px-4 py-3">
                      Protocolo
                    </th>
                    <th scope="col" className="whitespace-nowrap px-4 py-3">
                      Empresa
                    </th>
                    <th scope="col" className="whitespace-nowrap px-4 py-3">
                      Equipamento
                    </th>
                    <th scope="col" className="whitespace-nowrap px-4 py-3">
                      Solicitante
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Assunto
                    </th>
                    <th scope="col" className="whitespace-nowrap px-4 py-3">
                      Status
                    </th>
                    <th scope="col" className="whitespace-nowrap px-4 py-3">
                      Abertura
                    </th>
                    <th scope="col" className="whitespace-nowrap px-4 py-3">
                      Encerramento
                    </th>
                    <th scope="col" className="whitespace-nowrap px-4 py-3 text-right">
                      Ações
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 bg-white dark:divide-slate-800/80 dark:bg-slate-900">
                  {filteredArchivedTickets.map((ticket) => {
                    const isOpenInDock = openChatIds.includes(ticket.id);
                    const closedAt =
                      ticket.closedAtUtc ?? ticket.lastMessageAtUtc ?? ticket.openedAtUtc;

                    return (
                      <tr
                        key={ticket.id}
                        className={cn(
                          'transition hover:bg-slate-50/90 dark:hover:bg-slate-800/50',
                          isOpenInDock && 'bg-brand-50/40 dark:bg-brand-950/20'
                        )}
                      >
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-bold text-slate-800 dark:text-slate-100">
                          {ticket.ticketNumber}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                          {ticket.companyName ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <span className="max-w-[160px] truncate">
                                {ticket.companyName}
                              </span>
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <button
                            type="button"
                            onClick={() => navigate(`/devices/${ticket.deviceId}`)}
                            className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-brand-400"
                            title="Abrir detalhes do equipamento"
                          >
                            <Monitor className="h-3.5 w-3.5 shrink-0" />
                            <span>{ticket.deviceHostname}</span>
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs font-medium text-slate-700 dark:text-slate-200">
                          <span className="inline-flex items-center gap-1.5">
                            <User className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="max-w-[150px] truncate">
                              {ticket.requesterName}
                            </span>
                          </span>
                        </td>
                        <td className="max-w-[280px] px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span
                              className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100"
                              title={ticket.subject}
                            >
                              {ticket.subject}
                            </span>
                            <TicketPriorityBadge
                              priority={ticket.priority}
                              className="shrink-0 px-1.5 py-0 text-[10px]"
                            />
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <TicketStatusBadge
                            status={ticket.status}
                            className="px-2 py-0.5 text-[11px]"
                          />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {formatDateTime(ticket.openedAtUtc)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {formatDateTime(closedAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openOrFocusChat(ticket.id)}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition',
                              isOpenInDock
                                ? 'bg-brand-600 text-white hover:bg-brand-700'
                                : 'bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-900/60'
                            )}
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            <span>Ver Conversa</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* ====================================================================
           MODO 2: LISTA CLÁSSICA (SPLIT-PANE HELP DESK)
           ==================================================================== */
        <div className="iw-card flex min-h-0 flex-1 overflow-hidden">
          {/* Coluna Esquerda: Lista de Chamados */}
          <section
            aria-label="Lista de chamados"
            className={cn(
              'flex w-full shrink-0 flex-col border-r border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/50 lg:w-[370px] xl:w-[400px]',
              activeChatId ? 'hidden lg:flex' : 'flex'
            )}
          >
            {/* Sub-abas de Status */}
            <div className="border-b border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
                {FILTER_TABS.map((tab) => {
                  const count = summaryCounts[tab.id];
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
            <div className="flex-1 divide-y divide-slate-200/80 overflow-y-auto dark:divide-slate-800/80">
              {listFilteredTickets.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-400 dark:bg-slate-800">
                    <MessageSquare className="h-6 w-6" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
                    Nenhum chamado encontrado
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {searchTerm || statusTab !== 'all' || priorityFilter !== 'all'
                      ? 'Ajuste os filtros ou a busca para visualizar outros chamados.'
                      : 'Quando um usuário abrir um chamado pelo atalho na área de trabalho, ele aparecerá aqui instantaneamente.'}
                  </p>
                </div>
              ) : (
                listFilteredTickets.map((ticket) => {
                  const isSelected = ticket.id === activeChatId;
                  const hasUnread = ticket.unreadForTechCount > 0;
                  const isUrgent =
                    ticket.priority === 'Urgent' || ticket.priority === 'High';

                  return (
                    <button
                      key={ticket.id}
                      type="button"
                      onClick={() => openOrFocusChat(ticket.id)}
                      className={cn(
                        'w-full px-4 py-3.5 text-left transition focus:outline-none',
                        isSelected
                          ? 'border-l-[3px] border-l-brand-600 bg-brand-50/70 dark:bg-brand-950/30'
                          : 'border-l-[3px] border-l-transparent bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/60',
                        hasUnread && !isSelected && 'bg-red-50/30 dark:bg-red-950/15'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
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
                            {formatRelativeTime(
                              ticket.lastMessageAtUtc || ticket.openedAtUtc
                            )}
                          </span>
                        </div>
                      </div>

                      <p
                        className={cn(
                          'mt-1.5 truncate text-sm text-slate-900 dark:text-slate-100',
                          hasUnread ? 'font-bold' : 'font-semibold'
                        )}
                      >
                        {ticket.subject}
                      </p>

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

          {/* Coluna Direita: Chat ao Vivo */}
          <section
            aria-label="Atendimento e bate-papo do chamado"
            className={cn(
              'flex min-w-0 flex-1 flex-col',
              !activeChatId ? 'hidden lg:flex' : 'flex'
            )}
          >
            {!activeChatId ? (
              <div className="flex flex-1 items-center justify-center p-8">
                <EmptyState
                  icon={<Headset className="h-6 w-6" />}
                  title="Selecione um chamado para iniciar o atendimento"
                  description="Escolha um chamado na lista à esquerda para visualizar o histórico completo, conversar ao vivo com o usuário ou iniciar acesso remoto direto ao equipamento."
                />
              </div>
            ) : (
              <TicketChatPane
                key={activeChatId}
                ticketId={activeChatId}
                fallbackTicket={ticketsById.get(activeChatId)}
                canRemoteConnect={canRemoteConnect}
                canManageTicketStatus={canManageTicketStatus}
                onBackMobile={() => {
                  setActiveChatId(null);
                  syncUrlTicketId(null);
                }}
              />
            )}
          </section>
        </div>
      )}

      {/* ====================================================================
          MULTI-CHAT DOCK EXPANDIDO (Drawer Fixo à Direita: Kanban e Histórico)
         ==================================================================== */}
      {isDockExpanded && (
        <aside
          aria-label="Painel de atendimento simultâneo"
          className={cn(
            'fixed inset-y-0 right-0 z-40 flex flex-col border-l border-slate-200 bg-white shadow-2xl transition-all duration-200 dark:border-slate-800 dark:bg-slate-900',
            dockMode === 'split' && secondarySplitChatId
              ? 'w-full xl:max-w-5xl'
              : 'w-full max-w-xl'
          )}
        >
          {/* Barra Superior de Abas dos Chamados Abertos Simultaneamente */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-100/90 px-2.5 pt-2 dark:border-slate-800 dark:bg-slate-950/80">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0">
              {openChatIds.map((id) => {
                const tabTicket = ticketsById.get(id);
                const isActive = id === activeChatId;
                const isVisibleInSplit =
                  dockMode === 'split' && id === secondarySplitChatId;
                const unread = tabTicket?.unreadForTechCount ?? 0;

                return (
                  <div
                    key={id}
                    className={cn(
                      'group flex max-w-[210px] shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 py-2 text-xs transition',
                      isActive
                        ? 'border-slate-200 bg-white font-bold text-slate-900 shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:text-white'
                        : isVisibleInSplit
                          ? 'border-brand-200 bg-brand-50/70 font-semibold text-brand-800 dark:border-brand-900 dark:bg-brand-950/50 dark:text-brand-300'
                          : 'border-transparent bg-transparent font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800/70'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveChatId(id);
                        syncUrlTicketId(id);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      title={
                        tabTicket
                          ? `${tabTicket.ticketNumber} · ${tabTicket.deviceHostname} — ${tabTicket.subject}`
                          : id
                      }
                    >
                      {unread > 0 && (
                        <span
                          className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-600"
                          title={`${unread} não lida(s)`}
                        />
                      )}
                      <span className="truncate font-mono text-[11px]">
                        {tabTicket
                          ? `${tabTicket.ticketNumber} · ${tabTicket.deviceHostname}`
                          : 'Carregando...'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => closeChatTab(id)}
                      className="rounded p-0.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                      aria-label={`Fechar aba ${tabTicket?.ticketNumber ?? id}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Controles do Dock: Lado a Lado (2 chats), Minimizar, Fechar Tudo */}
            <div className="mb-1.5 flex shrink-0 items-center gap-1">
              {openChatIds.length >= 2 && (
                <button
                  type="button"
                  onClick={() =>
                    setDockMode((m) => (m === 'split' ? 'single' : 'split'))
                  }
                  className={cn(
                    'hidden items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition xl:inline-flex',
                    dockMode === 'split'
                      ? 'bg-brand-600 text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  )}
                  title={
                    dockMode === 'split'
                      ? 'Voltar para 1 chat por vez'
                      : 'Visualizar 2 chats lado a lado simultaneamente'
                  }
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  <span>{dockMode === 'split' ? '1 Chat' : 'Lado a Lado'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setDockMode('minimized')}
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-200 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Minimizar painel de chat"
                aria-label="Minimizar painel de chat"
              >
                <Minimize2 className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={closeAllChats}
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-red-100 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/60 dark:hover:text-red-300"
                title="Fechar todos os chats abertos"
                aria-label="Fechar painel de chat"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Conteúdo do Dock: 1 chat ativo ou 2 chats lado a lado */}
          {dockMode === 'split' && activeChatId && secondarySplitChatId ? (
            <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-200 dark:divide-slate-800 xl:grid-cols-2 xl:divide-x xl:divide-y-0">
              <TicketChatPane
                key={activeChatId}
                ticketId={activeChatId}
                fallbackTicket={ticketsById.get(activeChatId)}
                canRemoteConnect={canRemoteConnect}
                canManageTicketStatus={canManageTicketStatus}
                compact
                onClosePane={() => closeChatTab(activeChatId)}
              />
              <TicketChatPane
                key={secondarySplitChatId}
                ticketId={secondarySplitChatId}
                fallbackTicket={ticketsById.get(secondarySplitChatId)}
                canRemoteConnect={canRemoteConnect}
                canManageTicketStatus={canManageTicketStatus}
                compact
                onClosePane={() => closeChatTab(secondarySplitChatId)}
              />
            </div>
          ) : activeChatId ? (
            <TicketChatPane
              key={activeChatId}
              ticketId={activeChatId}
              fallbackTicket={ticketsById.get(activeChatId)}
              canRemoteConnect={canRemoteConnect}
              canManageTicketStatus={canManageTicketStatus}
            />
          ) : null}
        </aside>
      )}

      {/* ====================================================================
          MULTI-CHAT DOCK MINIMIZADO (Barra Inferior Flutuante)
         ==================================================================== */}
      {hasOpenDock && dockMode === 'minimized' && (
        <div className="fixed bottom-4 right-5 z-40 flex max-w-[calc(100vw-2.5rem)] items-center gap-1.5 rounded-2xl border border-slate-200 bg-white/95 p-1.5 shadow-xl backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
          <div className="flex items-center gap-1.5 pl-2 pr-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <Headset className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <span className="hidden sm:inline">Atendimentos ({openChatIds.length})</span>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {openChatIds.map((id) => {
              const tabTicket = ticketsById.get(id);
              const unread = tabTicket?.unreadForTechCount ?? 0;

              return (
                <div
                  key={id}
                  className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 pl-2.5 pr-1 py-1 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveChatId(id);
                      setDockMode('single');
                      syncUrlTicketId(id);
                    }}
                    className="flex items-center gap-1.5"
                  >
                    {unread > 0 && (
                      <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />
                    )}
                    <span className="font-mono text-[11px] font-semibold">
                      {tabTicket?.ticketNumber ?? 'Chamado'}
                    </span>
                    {tabTicket && (
                      <span className="hidden max-w-[110px] truncate text-[11px] text-slate-500 dark:text-slate-400 md:inline">
                        · {tabTicket.deviceHostname}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => closeChatTab(id)}
                    className="rounded-md p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700"
                    aria-label={`Fechar ${tabTicket?.ticketNumber ?? id}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setDockMode('single')}
            className="rounded-xl bg-brand-600 p-1.5 text-white transition hover:bg-brand-700"
            title="Expandir painel de chat"
            aria-label="Expandir painel de chat"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
