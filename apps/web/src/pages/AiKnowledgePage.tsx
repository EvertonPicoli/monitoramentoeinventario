import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Ban,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  Cpu,
  Download,
  Gauge,
  Info,
  KeyRound,
  Lightbulb,
  Monitor,
  Plus,
  RefreshCw,
  Save,
  Search,
  Server,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { cn, formatDateTime, formatRelativeTime } from '@/lib/format';
import { KpiCard } from '@/components/ui/KpiCard';
import { Modal } from '@/components/ui/Modal';
import { SemanticBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  AiAnalyzeResponse,
  AiKnowledgeSourceType,
  AiOverview,
  AiProviderConfigRequest,
  AiProviderType,
  BaselineAnomalyItem,
  DeviceSummary,
  KnowledgeCaseItem,
  RecordAiFeedbackRequest,
} from '@/types/api';

const SOURCE_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Todos' },
  { value: 'Event', label: 'Eventos (Event)' },
  { value: 'Diagnostic', label: 'Diagnósticos (Diagnostic)' },
  { value: 'Ticket', label: 'Chamados (Ticket)' },
  { value: 'DiskHealth', label: 'Saúde de Disco (DiskHealth)' },
  { value: 'Manual', label: 'Manual' },
];

const SOURCE_BADGE_LABELS: Record<string, string> = {
  Event: 'Evento',
  Diagnostic: 'Diagnóstico',
  Ticket: 'Chamado',
  DiskHealth: 'Saúde de Disco',
  Manual: 'Manual',
};

const QUICK_QUESTIONS = [
  'Por que este computador teve falhas recentes?',
  'Há anomalias de linha de base em CPU, RAM ou disco?',
  'Existe solução já aprendida pela equipe para os eventos desta máquina?',
];

const PROVIDER_OPTIONS: Array<{
  value: AiProviderType;
  label: string;
  description: string;
  defaultEndpoint: string;
  defaultModel: string;
  requiresKey: boolean;
}> = [
  {
    value: 'None',
    label: 'Motor Interno Offline (RAG + Baseline)',
    description: '100% gratuito, executa localmente no servidor InfraWatch sem enviar dados para fora.',
    defaultEndpoint: '',
    defaultModel: '',
    requiresKey: false,
  },
  {
    value: 'Ollama',
    label: 'Ollama Local (RTX / Servidor Próprio)',
    description: 'Combina o RAG e Baseline do InfraWatch com um modelo LLM rodando localmente via Ollama.',
    defaultEndpoint: 'http://127.0.0.1:11434',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false,
  },
  {
    value: 'Gemini',
    label: 'Google Gemini (Opcional)',
    description: 'Enriquece a síntese de diagnóstico usando a API do Google Gemini.',
    defaultEndpoint: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-2.0-flash',
    requiresKey: true,
  },
  {
    value: 'OpenAI',
    label: 'OpenAI (Opcional)',
    description: 'Enriquece a síntese de diagnóstico usando modelos GPT via API OpenAI.',
    defaultEndpoint: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
  },
  {
    value: 'Grok',
    label: 'xAI Grok (Opcional)',
    description: 'Enriquece a síntese de diagnóstico usando modelos Grok via API xAI.',
    defaultEndpoint: 'https://api.x.ai/v1',
    defaultModel: 'grok-2-latest',
    requiresKey: true,
  },
];

const OLLAMA_MODEL_SUGGESTIONS = ['qwen2.5:7b', 'llama3.1:8b', 'mistral:7b', 'gemma2:9b'];

function normalizeConfidencePercent(value?: number | null): number {
  if (value === undefined || value === null || Number.isNaN(value)) return 0;
  const pct = value > 0 && value <= 1 ? value * 100 : value;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

function isCaseFalsePositive(item: KnowledgeCaseItem): boolean {
  return Boolean(item.isFalsePositive);
}

function formatEngineDisplay(overview?: AiOverview): { label: string; subtitle: string; isLocalLlm: boolean } {
  const provider = (overview?.provider || 'None').trim();
  const model = overview?.model;
  if (provider.toLowerCase() === 'ollama') {
    return {
      label: model ? `Ollama Local (${model})` : 'Ollama Local',
      subtitle: overview?.endpoint || 'http://127.0.0.1:11434',
      isLocalLlm: true,
    };
  }
  if (provider && provider.toLowerCase() !== 'none') {
    return {
      label: model ? `${provider} (${model})` : provider,
      subtitle: 'Provedor externo + RAG interno',
      isLocalLlm: false,
    };
  }

  return {
    label: 'Motor Interno + RAG',
    subtitle: '100% offline e gratuito',
    isLocalLlm: false,
  };
}

function AnomalySeverityBadge({ severity }: { severity?: string | null }) {
  const norm = (severity || '').trim().toLowerCase();
  if (norm === 'critical') {
    return <SemanticBadge tone="critical" label="Crítico" icon={<ShieldAlert className="h-3.5 w-3.5" />} />;
  }
  if (norm === 'warning' || norm === 'high') {
    return <SemanticBadge tone="warning" label="Alerta" icon={<AlertTriangle className="h-3.5 w-3.5" />} />;
  }
  if (norm === 'attention' || norm === 'medium') {
    return <SemanticBadge tone="attention" label="Atenção" icon={<AlertCircle className="h-3.5 w-3.5" />} />;
  }
  return <SemanticBadge tone="info" label="Desvio" icon={<Info className="h-3.5 w-3.5" />} />;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function AiKnowledgePage() {
  const queryClient = useQueryClient();
  const { selectedCompanyId } = useAuth();

  // Estado — Assistente de Análise Inteligente
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [question, setQuestion] = useState('');
  const [analysisResult, setAnalysisResult] = useState<AiAnalyzeResponse | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  // Estado — Base de Conhecimento
  const [caseSearch, setCaseSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [teachModalOpen, setTeachModalOpen] = useState(false);
  const [exportingJsonl, setExportingJsonl] = useState(false);
  const [caseFeedbackBanner, setCaseFeedbackBanner] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Estado — Formulário "+ Ensinar Nova Solução"
  const [newSourceType, setNewSourceType] = useState<AiKnowledgeSourceType>('Manual');
  const [newPatternKey, setNewPatternKey] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newSymptoms, setNewSymptoms] = useState('');
  const [newRootCause, setNewRootCause] = useState('');
  const [newResolution, setNewResolution] = useState('');
  const [newFeedbackType, setNewFeedbackType] = useState<'ConfirmedSolution' | 'FalsePositive'>('ConfirmedSolution');
  const [teachFormError, setTeachFormError] = useState<string | null>(null);

  // Estado — Configuração do Motor LLM
  const [provider, setProvider] = useState<AiProviderType>('None');
  const [endpoint, setEndpoint] = useState('http://127.0.0.1:11434');
  const [model, setModel] = useState('qwen2.5:7b');
  const [apiKey, setApiKey] = useState('');
  const [providerInitialized, setProviderInitialized] = useState(false);
  const [providerBanner, setProviderBanner] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  // Queries
  const overviewQuery = useQuery({
    queryKey: ['ai-overview'],
    queryFn: () => api.get<AiOverview>('/api/v1/ai/overview'),
    staleTime: 30_000,
    retry: 1,
  });

  const devicesQuery = useQuery({
    queryKey: ['ai-devices-selector', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<DeviceSummary[] | { items: DeviceSummary[] }>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 200,
      });
      const list = Array.isArray(res) ? res : res?.items ?? [];
      return [...list].sort((a, b) => (a.hostname || '').localeCompare(b.hostname || ''));
    },
    staleTime: 60_000,
  });

  const casesQuery = useQuery({
    queryKey: ['ai-cases', sourceFilter, caseSearch.trim()],
    queryFn: async () => {
      const res = await api.get<KnowledgeCaseItem[] | { items: KnowledgeCaseItem[] }>(
        '/api/v1/ai/cases',
        {
          sourceType: sourceFilter || undefined,
          search: caseSearch.trim() || undefined,
        }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 20_000,
  });

  // Inicializa formulário de provedor com os dados atuais do servidor
  useEffect(() => {
    if (!overviewQuery.data || providerInitialized) return;
    const rawProvider = (overviewQuery.data.provider || 'None') as AiProviderType;
    const validProviders: AiProviderType[] = ['None', 'Ollama', 'Gemini', 'OpenAI', 'Grok'];
    const normalizedProvider: AiProviderType = validProviders.includes(rawProvider)
      ? rawProvider
      : 'None';
    const meta = PROVIDER_OPTIONS.find((p) => p.value === normalizedProvider);

    setProvider(normalizedProvider);
    setEndpoint(
      overviewQuery.data.endpoint ||
        meta?.defaultEndpoint ||
        'http://127.0.0.1:11434'
    );
    setModel(
      overviewQuery.data.model ||
        meta?.defaultModel ||
        'qwen2.5:7b'
    );
    setProviderInitialized(true);
  }, [overviewQuery.data, providerInitialized]);

  // Mutations
  const analyzeMutation = useMutation({
    mutationFn: (payload: { deviceId: string; question?: string }) =>
      api.post<AiAnalyzeResponse>('/api/v1/ai/analyze', payload),
    onSuccess: (data) => {
      setAnalysisError(null);
      setAnalysisResult(data);
    },
    onError: (err) => {
      setAnalysisError(getErrorMessage(err, 'Não foi possível concluir a análise inteligente.'));
    },
  });

  const feedbackMutation = useMutation({
    mutationFn: (payload: RecordAiFeedbackRequest) =>
      api.post<KnowledgeCaseItem | { message?: string }>('/api/v1/ai/feedback', payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ai-cases'] });
      void queryClient.invalidateQueries({ queryKey: ['ai-overview'] });
    },
  });

  const deleteCaseMutation = useMutation({
    mutationFn: (caseId: string) => api.delete<void>(`/api/v1/ai/cases/${caseId}`),
    onSuccess: () => {
      setConfirmDeleteId(null);
      setCaseFeedbackBanner({
        tone: 'success',
        message: 'Caso removido da base de conhecimento.',
      });
      void queryClient.invalidateQueries({ queryKey: ['ai-cases'] });
      void queryClient.invalidateQueries({ queryKey: ['ai-overview'] });
    },
    onError: (err) => {
      setCaseFeedbackBanner({
        tone: 'error',
        message: getErrorMessage(err, 'Falha ao excluir o caso da base de conhecimento.'),
      });
    },
  });

  const saveProviderMutation = useMutation({
    mutationFn: (payload: AiProviderConfigRequest) =>
      api.put<AiOverview | { message?: string }>('/api/v1/ai/provider', payload),
    onSuccess: () => {
      setApiKey('');
      setProviderBanner({
        tone: 'success',
        message: 'Configuração do motor de IA salva e aplicada com sucesso.',
      });
      void queryClient.invalidateQueries({ queryKey: ['ai-overview'] });
    },
    onError: (err) => {
      setProviderBanner({
        tone: 'error',
        message: getErrorMessage(err, 'Não foi possível salvar a configuração do provedor de IA.'),
      });
    },
  });

  const overview = overviewQuery.data;
  const devices = devicesQuery.data ?? [];
  const cases = casesQuery.data ?? [];

  // Filtragem local complementar caso a API retorne lista completa
  const filteredCases = useMemo(() => {
    const term = caseSearch.trim().toLowerCase();
    return cases.filter((item) => {
      if (sourceFilter && (item.sourceType || '').toLowerCase() !== sourceFilter.toLowerCase()) {
        return false;
      }
      if (!term) return true;
      return (
        (item.title || '').toLowerCase().includes(term) ||
        (item.patternKey || '').toLowerCase().includes(term) ||
        (item.rootCause || '').toLowerCase().includes(term) ||
        (item.resolutionSteps || '').toLowerCase().includes(term) ||
        (item.symptomsSummary || '').toLowerCase().includes(term)
      );
    });
  }, [cases, sourceFilter, caseSearch]);

  const engineInfo = useMemo(() => formatEngineDisplay(overview), [overview]);

  const isRefreshing = overviewQuery.isFetching || casesQuery.isFetching;

  const handleRefreshAll = () => {
    void Promise.all([overviewQuery.refetch(), casesQuery.refetch()]);
  };

  const handleRunAnalysis = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDeviceId) {
      setAnalysisError('Selecione um equipamento para executar a análise inteligente.');
      return;
    }
    setAnalysisError(null);
    analyzeMutation.mutate({
      deviceId: selectedDeviceId,
      question: question.trim() || undefined,
    });
  };

  const handleConfirmHelpful = async (item: KnowledgeCaseItem) => {
    setCaseFeedbackBanner(null);
    try {
      await feedbackMutation.mutateAsync({
        knowledgeCaseId: item.id,
        sourceType: item.sourceType || 'Manual',
        patternKey: item.patternKey,
        title: item.title,
        feedbackType: 'Helpful',
      });
      setCaseFeedbackBanner({
        tone: 'success',
        message: `Confirmação registrada para "${item.title}". A confiança deste caso foi elevada.`,
      });
    } catch (err) {
      setCaseFeedbackBanner({
        tone: 'error',
        message: getErrorMessage(err, 'Não foi possível registrar a confirmação.'),
      });
    }
  };

  const handleExportJsonl = async () => {
    setExportingJsonl(true);
    setCaseFeedbackBanner(null);
    try {
      const dateSuffix = new Date().toISOString().slice(0, 10);
      await api.downloadFile('/api/v1/ai/export-jsonl', `infrawatch-ai-knowledge-${dateSuffix}.jsonl`);
      setCaseFeedbackBanner({
        tone: 'success',
        message: 'Dataset JSONL exportado com sucesso (pronto para backup ou fine-tuning local).',
      });
    } catch (err) {
      setCaseFeedbackBanner({
        tone: 'error',
        message: getErrorMessage(err, 'Não foi possível exportar o dataset JSONL.'),
      });
    } finally {
      setExportingJsonl(false);
    }
  };

  const resetTeachForm = () => {
    setNewSourceType('Manual');
    setNewPatternKey('');
    setNewTitle('');
    setNewSymptoms('');
    setNewRootCause('');
    setNewResolution('');
    setNewFeedbackType('ConfirmedSolution');
    setTeachFormError(null);
  };

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeachFormError(null);

    const trimmedTitle = newTitle.trim();
    const trimmedPattern =
      newPatternKey.trim() ||
      `MANUAL:${trimmedTitle
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 48)}`;

    if (!trimmedTitle) {
      setTeachFormError('Informe um título ou descrição resumida do padrão.');
      return;
    }

    if (newFeedbackType === 'ConfirmedSolution' && !newRootCause.trim() && !newResolution.trim()) {
      setTeachFormError('Informe ao menos a Causa Raiz ou a Solução Confirmada.');
      return;
    }

    try {
      await feedbackMutation.mutateAsync({
        sourceType: newSourceType,
        patternKey: trimmedPattern,
        title: trimmedTitle,
        symptomsSummary: newSymptoms.trim() || undefined,
        rootCause: newRootCause.trim() || undefined,
        resolutionSteps: newResolution.trim() || undefined,
        feedbackType: newFeedbackType,
      });
      setTeachModalOpen(false);
      resetTeachForm();
      setCaseFeedbackBanner({
        tone: 'success',
        message: 'Novo conhecimento salvo na base da IA própria do InfraWatch.',
      });
    } catch (err) {
      setTeachFormError(getErrorMessage(err, 'Falha ao salvar o caso na base de conhecimento.'));
    }
  };

  const handleProviderChange = (nextProvider: AiProviderType) => {
    setProvider(nextProvider);
    setProviderBanner(null);
    const meta = PROVIDER_OPTIONS.find((p) => p.value === nextProvider);
    if (meta) {
      setEndpoint(meta.defaultEndpoint);
      setModel(meta.defaultModel);
    }
    setApiKey('');
  };

  const handleSaveProvider = (e: React.FormEvent) => {
    e.preventDefault();
    setProviderBanner(null);
    saveProviderMutation.mutate({
      provider,
      endpoint: provider === 'None' ? null : endpoint.trim() || null,
      model: provider === 'None' ? null : model.trim() || null,
      apiKey: provider === 'None' || provider === 'Ollama' ? null : apiKey.trim() || null,
    });
  };

  const selectedProviderMeta = PROVIDER_OPTIONS.find((p) => p.value === provider) ?? PROVIDER_OPTIONS[0];

  const anomaliesList: BaselineAnomalyItem[] = analysisResult?.anomalies ?? [];
  const similarCasesList: KnowledgeCaseItem[] = analysisResult?.similarCases ?? [];

  const recommendationsList: string[] = useMemo(() => {
    if (!analysisResult) return [];
    if (analysisResult.recommendations && analysisResult.recommendations.length > 0) {
      return analysisResult.recommendations;
    }
    const derived: string[] = [];
    for (const sim of similarCasesList) {
      if (!sim.isFalsePositive && sim.resolutionSteps) {
        derived.push(`[${sim.title}] ${sim.resolutionSteps}`);
      }
    }
    for (const anomaly of anomaliesList.slice(0, 3)) {
      if (anomaly.summary) {
        derived.push(`Investigar anomalia em ${anomaly.sensorName}: ${anomaly.summary}`);
      }
    }
    if (analysisResult.context?.pendingReboot) {
      derived.push('Agendar reinicialização controlada — há reinício pendente no sistema operacional.');
    }
    if ((analysisResult.context?.openAlertsCount ?? 0) > 0) {
      derived.push(
        `Revisar os ${analysisResult.context?.openAlertsCount} alerta(s) aberto(s) vinculados a este equipamento.`
      );
    }
    return derived.slice(0, 6);
  }, [analysisResult, similarCasesList, anomaliesList]);

  const analysisEngineLabel = useMemo(() => {
    if (!analysisResult) return 'Motor Interno + RAG';
    if (analysisResult.usedLlm && analysisResult.provider.toLowerCase() === 'ollama') {
      return analysisResult.model
        ? `Ollama Local (${analysisResult.model})`
        : 'Ollama Local';
    }
    if (analysisResult.usedLlm && analysisResult.provider.toLowerCase() !== 'none') {
      return analysisResult.model
        ? `${analysisResult.provider} (${analysisResult.model})`
        : analysisResult.provider;
    }
    return 'Motor Interno + RAG';
  }, [analysisResult]);

  const analysisUsedOllama = Boolean(
    analysisResult?.usedLlm && analysisResult.provider.toLowerCase() === 'ollama'
  );

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            IA &amp; Aprendizado Próprio
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Assistente corporativo com RAG interno, detecção de anomalias por linha de base (Baseline) e evolução contínua com decisões da sua equipe.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefreshAll}
          disabled={isRefreshing}
          className="iw-btn-secondary"
        >
          <RefreshCw className={cn('h-4 w-4', isRefreshing && 'animate-spin')} />
          <span>Atualizar</span>
        </button>
      </div>

      {/* 5 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <KpiCard
          title="Casos Aprendidos"
          value={(overview?.totalCases ?? cases.length).toLocaleString('pt-BR')}
          subtitle={
            overview?.totalFeedbacks !== undefined
              ? `${overview.totalFeedbacks.toLocaleString('pt-BR')} feedbacks · ${overview.baselinesTracked.toLocaleString('pt-BR')} baselines`
              : 'Base de conhecimento ativa'
          }
          icon={<BookOpen className="h-5 w-5" />}
          tone="info"
        />
        <KpiCard
          title="Soluções Confirmadas"
          value={(overview?.confirmedSolutions ?? 0).toLocaleString('pt-BR')}
          subtitle="Resoluções validadas pela equipe"
          icon={<CheckCircle2 className="h-5 w-5" />}
          tone="normal"
        />
        <KpiCard
          title="Falsos Positivos Suprimidos"
          value={(overview?.falsePositivesLearned ?? 0).toLocaleString('pt-BR')}
          subtitle="Ruído aprendido e filtrado"
          icon={<Ban className="h-5 w-5" />}
          tone="default"
        />
        <KpiCard
          title="Confiança Média"
          value={`${normalizeConfidencePercent(overview?.averageConfidence)}%`}
          subtitle="Precisão média da base"
          icon={<Gauge className="h-5 w-5" />}
          tone="attention"
        />
        <KpiCard
          title="Motor Ativo"
          value={engineInfo.label}
          subtitle={engineInfo.subtitle}
          icon={<BrainCircuit className="h-5 w-5" />}
          tone={engineInfo.isLocalLlm ? 'normal' : 'info'}
        />
      </div>

      {/* ================================================================== */}
      {/* SEÇÃO 1 — Assistente de Análise Inteligente                        */}
      {/* ================================================================== */}
      <section className="iw-card p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Assistente de Análise Inteligente
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Correlaciona telemetria recente, anomalias de linha de base (Baseline), eventos críticos e soluções já aprendidas pela sua equipe.
              </p>
            </div>
          </div>

          <SemanticBadge
            tone={engineInfo.isLocalLlm ? 'normal' : 'info'}
            label={engineInfo.label}
            icon={<BrainCircuit className="h-3.5 w-3.5" />}
          />
        </div>

        <form onSubmit={handleRunAnalysis} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Seletor de Equipamento */}
            <div className="lg:col-span-4">
              <label htmlFor="ai-device-select" className="iw-label">
                Equipamento
              </label>
              <select
                id="ai-device-select"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="iw-input"
                disabled={devicesQuery.isLoading || analyzeMutation.isPending}
              >
                <option value="">
                  {devicesQuery.isLoading
                    ? 'Carregando equipamentos...'
                    : 'Selecione um equipamento para analisar'}
                </option>
                {devices.map((dev) => (
                  <option key={dev.id} value={dev.id}>
                    {dev.hostname || dev.displayName || dev.id}
                    {dev.companyName ? ` · ${dev.companyName}` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Pergunta opcional */}
            <div className="lg:col-span-5">
              <label htmlFor="ai-question-input" className="iw-label">
                Pergunta ou foco da investigação (opcional)
              </label>
              <input
                id="ai-question-input"
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ex.: Por que este computador teve falhas recentes?"
                className="iw-input"
                disabled={analyzeMutation.isPending}
              />
            </div>

            {/* Botão Analisar */}
            <div className="flex items-end lg:col-span-3">
              <button
                type="submit"
                disabled={analyzeMutation.isPending || !selectedDeviceId}
                className="iw-btn-primary w-full"
              >
                {analyzeMutation.isPending ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    <span>Analisando...</span>
                  </>
                ) : (
                  <>
                    <BrainCircuit className="h-4 w-4" />
                    <span>Analisar com IA Própria</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Sugestões rápidas de pergunta */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Perguntas rápidas:
            </span>
            {QUICK_QUESTIONS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setQuestion(preset)}
                className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-brand-400 hover:bg-brand-50/50 hover:text-brand-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:border-brand-500 dark:hover:text-brand-300"
              >
                {preset}
              </button>
            ))}
          </div>
        </form>

        {/* Erro na análise */}
        {analysisError && (
          <div className="mt-4 flex items-center gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{analysisError}</span>
          </div>
        )}

        {/* Loading da análise */}
        {analyzeMutation.isPending && (
          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-6 dark:border-slate-800 dark:bg-slate-800/30">
            <div className="flex items-center gap-3">
              <RefreshCw className="h-5 w-5 animate-spin text-brand-600 dark:text-brand-400" />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Correlacionando telemetria, baseline e base de conhecimento...
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verificando anomalias estatísticas, eventos críticos recentes e decisões confirmadas pela equipe.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Resultado estruturado da análise */}
        {analysisResult && !analyzeMutation.isPending && (
          <div className="mt-5 space-y-5 border-t border-slate-200 pt-5 dark:border-slate-800">
            {/* Síntese / Diagnóstico */}
            <div className="rounded-xl border border-brand-200/80 bg-brand-50/40 p-4 dark:border-brand-900/60 dark:bg-brand-950/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Monitor className="h-4 w-4 text-brand-700 dark:text-brand-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Síntese &amp; Diagnóstico —{' '}
                    <span className="font-mono">
                      {analysisResult.hostname ||
                        devices.find((d) => d.id === analysisResult.deviceId)?.hostname ||
                        analysisResult.deviceId}
                    </span>
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <SemanticBadge
                    tone={analysisUsedOllama ? 'normal' : 'info'}
                    label={analysisEngineLabel}
                    icon={
                      analysisUsedOllama ? (
                        <Cpu className="h-3.5 w-3.5" />
                      ) : (
                        <BrainCircuit className="h-3.5 w-3.5" />
                      )
                    }
                  />
                  {analysisResult.generatedAtUtc && (
                    <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      {formatDateTime(analysisResult.generatedAtUtc)}
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                {analysisResult.summary || 'Diagnóstico gerado sem resumo textual.'}
              </div>

              {analysisResult.llmNote && (
                <p className="mt-2.5 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-1.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                  {analysisResult.llmNote}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Anomalias de Linha de Base (Baseline) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-800/25">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-orange-600 dark:text-orange-400" />
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
                      Anomalias de Linha de Base (Baseline)
                    </h3>
                  </div>
                  <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                    {anomaliesList.length}
                  </span>
                </div>

                {anomaliesList.length === 0 ? (
                  <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200/80 bg-emerald-50/60 px-3.5 py-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      Nenhuma anomalia estatística de linha de base detectada nesta máquina no momento.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {anomaliesList.map((anomaly, idx) => {
                      const expected = anomaly.meanValue;
                      const sigma = anomaly.deviationUnits;
                      const unit = anomaly.unit ? ` ${anomaly.unit}` : '';
                      return (
                        <div
                          key={`${anomaly.metricKey}-${idx}`}
                          className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700/80 dark:bg-slate-900/80"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white">
                              {anomaly.sensorName || anomaly.metricKey}
                            </span>
                            <AnomalySeverityBadge severity={anomaly.severity} />
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums dark:text-slate-300">
                            <span>
                              Atual:{' '}
                              <strong className="text-slate-900 dark:text-white">
                                {Number(anomaly.currentValue).toLocaleString('pt-BR', {
                                  maximumFractionDigits: 1,
                                })}
                                {unit}
                              </strong>
                            </span>
                            {expected !== undefined && expected !== null && (
                              <span>
                                Linha de base:{' '}
                                <strong>
                                  {Number(expected).toLocaleString('pt-BR', {
                                    maximumFractionDigits: 1,
                                  })}
                                  {unit}
                                </strong>
                              </span>
                            )}
                            {sigma !== undefined && sigma !== null && (
                              <span className="font-mono text-[11px] font-semibold text-orange-700 dark:text-orange-400">
                                {sigma > 0 ? '+' : ''}
                                {Number(sigma).toFixed(1)}σ
                              </span>
                            )}
                          </div>

                          {anomaly.summary && (
                            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                              {anomaly.summary}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Casos Semelhantes Aprendidos pela Sua Equipe */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-800/25">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
                      Casos Semelhantes Aprendidos pela Sua Equipe
                    </h3>
                  </div>
                  <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                    {similarCasesList.length}
                  </span>
                </div>

                {similarCasesList.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-400">
                    Ainda não há casos semelhantes confirmados pela equipe para os padrões encontrados nesta máquina.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {similarCasesList.map((sim) => {
                      const confPct = normalizeConfidencePercent(sim.confidenceScore);
                      const isFp = isCaseFalsePositive(sim);
                      return (
                        <div
                          key={sim.id || sim.patternKey}
                          className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700/80 dark:bg-slate-900/80"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                                {sim.title}
                              </p>
                              <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {sim.patternKey}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 tabular-nums dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                                {confPct}% confiança
                              </span>
                              {sim.confirmedCount > 0 && (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                                  {sim.confirmedCount}x
                                </span>
                              )}
                            </div>
                          </div>

                          {isFp ? (
                            <p className="mt-2 text-xs italic text-slate-500 dark:text-slate-400">
                              Marcado pela equipe como falso positivo recorrente.
                            </p>
                          ) : (
                            <div className="mt-2 space-y-1 text-xs">
                              {sim.rootCause && (
                                <p className="text-slate-700 dark:text-slate-300">
                                  <strong className="font-semibold text-slate-900 dark:text-white">
                                    Causa raiz:
                                  </strong>{' '}
                                  {sim.rootCause}
                                </p>
                              )}
                              {sim.resolutionSteps && (
                                <p className="text-emerald-800 dark:text-emerald-300">
                                  <strong className="font-semibold">Solução confirmada:</strong>{' '}
                                  {sim.resolutionSteps}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Recomendações Práticas */}
            {recommendationsList.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="mb-2.5 flex items-center gap-2">
                  <Lightbulb className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-200">
                    Recomendações Práticas
                  </h3>
                </div>
                <ul className="space-y-2">
                  {recommendationsList.map((rec, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200"
                    >
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 font-mono text-[11px] font-bold text-brand-700 dark:bg-brand-950/60 dark:text-brand-400">
                        {idx + 1}
                      </span>
                      <span>{rec}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ================================================================== */}
      {/* SEÇÃO 2 — Base de Conhecimento Aprendida                           */}
      {/* ================================================================== */}
      <section className="iw-card p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Base de Conhecimento Aprendida
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Padrões de falhas, soluções validadas e falsos positivos ensinados pela equipe técnica. Quanto mais confirmações, maior a prioridade no RAG.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportJsonl()}
              disabled={exportingJsonl}
              className="iw-btn-secondary"
            >
              <Download className={cn('h-4 w-4', exportingJsonl && 'animate-bounce')} />
              <span>{exportingJsonl ? 'Exportando...' : 'Exportar Dataset JSONL'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                resetTeachForm();
                setTeachModalOpen(true);
              }}
              className="iw-btn-primary"
            >
              <Plus className="h-4 w-4" />
              <span>Ensinar Nova Solução</span>
            </button>
          </div>
        </div>

        {/* Banner de feedback da tabela */}
        {caseFeedbackBanner && (
          <div
            className={cn(
              'mb-4 flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs',
              caseFeedbackBanner.tone === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300'
            )}
          >
            <div className="flex items-center gap-2">
              {caseFeedbackBanner.tone === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>{caseFeedbackBanner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setCaseFeedbackBanner(null)}
              className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="Fechar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Busca + Filtro por origem */}
        <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-8">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={caseSearch}
              onChange={(e) => setCaseSearch(e.target.value)}
              placeholder="Buscar por padrão, título, sintomas, causa raiz ou solução..."
              aria-label="Buscar casos aprendidos"
              className="iw-input pl-9"
            />
          </div>

          <div className="md:col-span-4">
            <select
              aria-label="Filtrar por origem"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="iw-input"
            >
              {SOURCE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Origem: {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Tabela de Casos */}
        {casesQuery.isLoading ? (
          <LoadingState message="Carregando base de conhecimento aprendida..." />
        ) : casesQuery.isError ? (
          <ErrorState error={casesQuery.error} onRetry={() => void casesQuery.refetch()} />
        ) : filteredCases.length === 0 ? (
          <EmptyState
            title="Nenhum caso encontrado na base de conhecimento"
            description={
              caseSearch.trim() || sourceFilter
                ? 'Nenhum registro corresponde aos filtros aplicados. Tente limpar a busca ou mudar a origem.'
                : 'Comece ensinando soluções diretamente na tela de Eventos ou clicando em "+ Ensinar Nova Solução".'
            }
            icon={<BookOpen className="h-6 w-6" />}
            action={
              caseSearch.trim() || sourceFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    setCaseSearch('');
                    setSourceFilter('');
                  }}
                  className="iw-btn-secondary"
                >
                  Limpar filtros
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    resetTeachForm();
                    setTeachModalOpen(true);
                  }}
                  className="iw-btn-primary"
                >
                  <Plus className="h-4 w-4" />
                  <span>Ensinar Nova Solução</span>
                </button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Padrão / Título</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3">Causa Raiz &amp; Solução</th>
                  <th className="px-4 py-3">Confiança</th>
                  <th className="px-4 py-3 text-center">Confirmações</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredCases.map((item) => {
                  const isFp = isCaseFalsePositive(item);
                  const confPct = normalizeConfidencePercent(item.confidenceScore);
                  const sourceLabel = SOURCE_BADGE_LABELS[item.sourceType] ?? item.sourceType ?? 'Manual';

                  return (
                    <tr
                      key={item.id}
                      className="transition hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="max-w-xs px-4 py-3 align-top">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          {item.title}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {item.patternKey}
                          </span>
                          <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                            {sourceLabel}
                          </span>
                        </div>
                        {item.updatedAtUtc && (
                          <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                            Atualizado {formatRelativeTime(item.updatedAtUtc)}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        {isFp ? (
                          <SemanticBadge
                            tone="unavailable"
                            label="Falso Positivo"
                            icon={<Ban className="h-3.5 w-3.5" />}
                          />
                        ) : (
                          <SemanticBadge
                            tone="normal"
                            label="Solução Confirmada"
                            icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                          />
                        )}
                      </td>

                      <td className="max-w-md px-4 py-3 align-top text-xs">
                        {isFp ? (
                          <p className="italic text-slate-500 dark:text-slate-400">
                            {item.resolutionSteps ||
                              item.rootCause ||
                              'Evento/alerta classificado como ruído operacional pela equipe.'}
                          </p>
                        ) : (
                          <div className="space-y-1">
                            {item.rootCause && (
                              <p className="text-slate-700 dark:text-slate-300">
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  Causa:
                                </span>{' '}
                                {item.rootCause}
                              </p>
                            )}
                            {item.resolutionSteps && (
                              <p className="text-slate-600 dark:text-slate-300">
                                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  Solução:
                                </span>{' '}
                                {item.resolutionSteps}
                              </p>
                            )}
                            {!item.rootCause && !item.resolutionSteps && (
                              <span className="text-slate-400">—</span>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                            <div
                              className={cn(
                                'h-full rounded-full',
                                confPct >= 80
                                  ? 'bg-emerald-500'
                                  : confPct >= 50
                                    ? 'bg-amber-500'
                                    : 'bg-slate-400'
                              )}
                              style={{ width: `${confPct}%` }}
                            />
                          </div>
                          <span className="text-xs font-semibold text-slate-800 tabular-nums dark:text-slate-200">
                            {confPct}%
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top text-center whitespace-nowrap">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-bold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-200">
                          {item.confirmedCount ?? 1}x
                        </span>
                      </td>

                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleConfirmHelpful(item)}
                            disabled={feedbackMutation.isPending}
                            title="Confirmar que esta solução/decisão foi útil"
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                          >
                            <ThumbsUp className="h-3.5 w-3.5" />
                            <span>Confirmar</span>
                          </button>

                          {confirmDeleteId === item.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => deleteCaseMutation.mutate(item.id)}
                                disabled={deleteCaseMutation.isPending}
                                className="rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                              >
                                Sim
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              title="Excluir caso da base"
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 transition hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-red-800 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Excluir</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ================================================================== */}
      {/* SEÇÃO 3 — Configuração do Motor LLM Local (Ollama) ou Opcional     */}
      {/* ================================================================== */}
      <section className="iw-card p-5">
        <div className="mb-4 flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <Server className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Configuração do Motor LLM Local (Ollama) ou Provedor Opcional
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Por padrão, o InfraWatch usa o Motor Interno Offline (RAG + Baseline), 100% gratuito e privado. Opcionalmente, conecte um servidor Ollama local (GPU/RTX) ou um provedor de nuvem.
            </p>
          </div>
        </div>

        {providerBanner && (
          <div
            className={cn(
              'mb-4 flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs',
              providerBanner.tone === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300'
            )}
          >
            <div className="flex items-center gap-2">
              {providerBanner.tone === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>{providerBanner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setProviderBanner(null)}
              className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="Fechar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <form onSubmit={handleSaveProvider} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Provedor */}
            <div className="lg:col-span-4">
              <label htmlFor="ai-provider-select" className="iw-label">
                Motor / Provedor de IA
              </label>
              <select
                id="ai-provider-select"
                value={provider}
                onChange={(e) => handleProviderChange(e.target.value as AiProviderType)}
                className="iw-input"
              >
                {PROVIDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                {selectedProviderMeta.description}
              </p>
            </div>

            {/* Endpoint e Modelo quando provider !== None */}
            {provider !== 'None' ? (
              <>
                <div className="lg:col-span-4">
                  <label htmlFor="ai-endpoint-input" className="iw-label">
                    Endpoint da API
                  </label>
                  <input
                    id="ai-endpoint-input"
                    type="url"
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                    placeholder={selectedProviderMeta.defaultEndpoint || 'http://127.0.0.1:11434'}
                    className="iw-input font-mono text-xs"
                  />
                  {provider === 'Ollama' && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Padrão local: <span className="font-mono">http://127.0.0.1:11434</span>
                    </p>
                  )}
                </div>

                <div className="lg:col-span-4">
                  <label htmlFor="ai-model-input" className="iw-label">
                    Modelo
                  </label>
                  <input
                    id="ai-model-input"
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={selectedProviderMeta.defaultModel || 'qwen2.5:7b'}
                    className="iw-input font-mono text-xs"
                  />
                  {provider === 'Ollama' && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {OLLAMA_MODEL_SUGGESTIONS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setModel(m)}
                          className={cn(
                            'rounded border px-1.5 py-0.5 font-mono text-[10px] transition',
                            model === m
                              ? 'border-brand-500 bg-brand-50 text-brand-700 dark:border-brand-400 dark:bg-brand-950/60 dark:text-brand-300'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          )}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex items-center lg:col-span-8">
                <div className="flex w-full items-start gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-4 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <p className="font-semibold">Modo 100% Offline &amp; Privado Ativado</p>
                    <p className="mt-0.5 text-emerald-800/90 dark:text-emerald-300/90">
                      Todas as análises de linha de base (Baseline), correlações de falhas e consultas RAG à base de conhecimento rodam localmente sem custos de API ou envio de dados externos.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Chave de API para provedores externos */}
          {selectedProviderMeta.requiresKey && (
            <div className="max-w-lg">
              <label htmlFor="ai-apikey-input" className="iw-label">
                Chave de API ({provider})
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="ai-apikey-input"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    overview?.hasApiKey
                      ? 'Chave já configurada — deixe em branco para manter'
                      : 'Cole a chave de API do provedor'
                  }
                  className="iw-input pl-9"
                  autoComplete="new-password"
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end border-t border-slate-100 pt-4 dark:border-slate-800">
            <button
              type="submit"
              disabled={saveProviderMutation.isPending}
              className="iw-btn-primary"
            >
              {saveProviderMutation.isPending ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>Salvando...</span>
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  <span>Salvar Configuração da IA</span>
                </>
              )}
            </button>
          </div>
        </form>
      </section>

      {/* ================================================================== */}
      {/* MODAL — + Ensinar Nova Solução                                     */}
      {/* ================================================================== */}
      <Modal
        open={teachModalOpen}
        onClose={() => setTeachModalOpen(false)}
        size="lg"
        title="Ensinar Nova Solução à IA Própria"
        subtitle="Cadastre um padrão recorrente e a solução confirmada pela equipe para futuras análises automáticas."
      >
        <form onSubmit={handleCreateCase} className="space-y-4">
          {teachFormError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{teachFormError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="teach-source" className="iw-label">
                Origem
              </label>
              <select
                id="teach-source"
                value={newSourceType}
                onChange={(e) => setNewSourceType(e.target.value as AiKnowledgeSourceType)}
                className="iw-input"
              >
                <option value="Manual">Manual</option>
                <option value="Event">Evento (Event)</option>
                <option value="Diagnostic">Diagnóstico (Diagnostic)</option>
                <option value="Ticket">Chamado (Ticket)</option>
                <option value="DiskHealth">Saúde de Disco (DiskHealth)</option>
              </select>
            </div>

            <div>
              <label htmlFor="teach-type" className="iw-label">
                Classificação
              </label>
              <select
                id="teach-type"
                value={newFeedbackType}
                onChange={(e) =>
                  setNewFeedbackType(e.target.value as 'ConfirmedSolution' | 'FalsePositive')
                }
                className="iw-input"
              >
                <option value="ConfirmedSolution">Solução Confirmada</option>
                <option value="FalsePositive">Falso Positivo (Suprimir)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="teach-title" className="iw-label">
                Título / Descrição do Padrão *
              </label>
              <input
                id="teach-title"
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Ex.: Reinício inesperado Kernel-Power #41"
                className="iw-input"
              />
            </div>

            <div>
              <label htmlFor="teach-pattern" className="iw-label">
                Chave do Padrão (opcional)
              </label>
              <input
                id="teach-pattern"
                type="text"
                value={newPatternKey}
                onChange={(e) => setNewPatternKey(e.target.value)}
                placeholder="Ex.: EVENT:Kernel-Power:41"
                className="iw-input font-mono text-xs"
              />
            </div>
          </div>

          <div>
            <label htmlFor="teach-symptoms" className="iw-label">
              Sintomas / Contexto Observado
            </label>
            <textarea
              id="teach-symptoms"
              rows={2}
              value={newSymptoms}
              onChange={(e) => setNewSymptoms(e.target.value)}
              placeholder="Descreva os sintomas, mensagens de erro ou comportamento observado na máquina..."
              className="iw-input"
            />
          </div>

          {newFeedbackType === 'ConfirmedSolution' ? (
            <>
              <div>
                <label htmlFor="teach-rootcause" className="iw-label">
                  Causa Raiz Identificada
                </label>
                <input
                  id="teach-rootcause"
                  type="text"
                  value={newRootCause}
                  onChange={(e) => setNewRootCause(e.target.value)}
                  placeholder="Ex.: Fonte de alimentação instável ou driver de vídeo desatualizado"
                  className="iw-input"
                />
              </div>

              <div>
                <label htmlFor="teach-resolution" className="iw-label">
                  Solução Aplicada e Confirmada
                </label>
                <textarea
                  id="teach-resolution"
                  rows={3}
                  value={newResolution}
                  onChange={(e) => setNewResolution(e.target.value)}
                  placeholder="Descreva passo a passo o que resolveu o problema na prática..."
                  className="iw-input"
                />
              </div>
            </>
          ) : (
            <div>
              <label htmlFor="teach-fp-reason" className="iw-label">
                Justificativa do Falso Positivo (opcional)
              </label>
              <textarea
                id="teach-fp-reason"
                rows={2}
                value={newResolution}
                onChange={(e) => setNewResolution(e.target.value)}
                placeholder="Ex.: Evento esperado durante janela de backup noturno do servidor"
                className="iw-input"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setTeachModalOpen(false)}
              className="iw-btn-secondary"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={feedbackMutation.isPending}
              className="iw-btn-primary"
            >
              {feedbackMutation.isPending ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>Salvando...</span>
                </>
              ) : (
                <>
                  <Wrench className="h-4 w-4" />
                  <span>Salvar na Base da IA</span>
                </>
              )}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
