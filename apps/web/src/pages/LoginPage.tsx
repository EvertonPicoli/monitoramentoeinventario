import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, KeyRound, Loader2, ShieldCheck, UserPlus } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type { AuthResponse, AuthStatusResponse } from '@/types/api';

const loginSchema = z.object({
  email: z.string().email('Informe um e-mail válido.'),
  password: z.string().min(6, 'A senha deve ter ao menos 6 caracteres.'),
});

const bootstrapSchema = z
  .object({
    organizationName: z.string().min(2, 'Informe o nome da organização principal.'),
    fullName: z.string().min(3, 'Informe o nome completo.'),
    email: z.string().email('Informe um e-mail válido.'),
    password: z.string().min(10, 'A senha inicial deve ter ao menos 10 caracteres.'),
    confirmPassword: z.string().min(10, 'Confirme a senha (mínimo 10 caracteres).'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'As senhas não coincidem.',
    path: ['confirmPassword'],
  });

type LoginFormValues = z.infer<typeof loginSchema>;
type BootstrapFormValues = z.infer<typeof bootstrapSchema>;

export function LoginPage() {
  const navigate = useNavigate();
  const { loginSuccess } = useAuth();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const authStatusQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: () => api.get<AuthStatusResponse>('/api/v1/auth/status', undefined, { skipAuthRedirect: true }),
    retry: 1,
  });

  const loginForm = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const bootstrapForm = useForm<BootstrapFormValues>({
    resolver: zodResolver(bootstrapSchema),
    defaultValues: { organizationName: '', fullName: '', email: '', password: '', confirmPassword: '' },
  });

  const isBootstrapMode =
    authStatusQuery.data?.hasAdminUser === false || authStatusQuery.data?.hasAdmin === false;

  const onLoginSubmit = async (values: LoginFormValues) => {
    setSubmitError(null);
    try {
      const response = await api.post<AuthResponse>('/api/v1/auth/login', values, {
        skipAuthRedirect: true,
      });
      loginSuccess(response);
      navigate('/', { replace: true });
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : 'Falha ao autenticar. Verifique suas credenciais.'
      );
    }
  };

  const onBootstrapSubmit = async (values: BootstrapFormValues) => {
    setSubmitError(null);
    try {
      const response = await api.post<AuthResponse>(
        '/api/v1/auth/bootstrap-admin',
        {
          organizationName: values.organizationName,
          fullName: values.fullName,
          email: values.email,
          password: values.password,
        },
        { skipAuthRedirect: true }
      );
      loginSuccess(response);
      navigate('/', { replace: true });
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : 'Não foi possível criar o Superadministrador.'
      );
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-slate-100 px-4 py-12 dark:bg-slate-950 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        {/* Brand Header */}
        <div className="mb-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white shadow-md">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            InfraWatch Enterprise
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Plataforma Corporativa de Monitoramento, Telemetria e Inventário de TI
          </p>
        </div>

        <div className="iw-card p-6 sm:p-8">
          {authStatusQuery.isLoading ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Verificando estado de inicialização da plataforma...
              </p>
            </div>
          ) : (
            <>
              <div className="mb-6">
                <div className="flex items-center gap-2">
                  {isBootstrapMode ? (
                    <UserPlus className="h-5 w-5 text-brand-600 dark:text-brand-400" />
                  ) : (
                    <KeyRound className="h-5 w-5 text-brand-600 dark:text-brand-400" />
                  )}
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    {isBootstrapMode ? 'Configuração Inicial — Superadministrador' : 'Acesso Corporativo'}
                  </h2>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {isBootstrapMode
                    ? 'Nenhum administrador cadastrado. Crie a conta inicial de Superadministrador para iniciar a operação.'
                    : 'Autentique-se com suas credenciais corporativas para acessar o painel.'}
                </p>
              </div>

              {authStatusQuery.isError && (
                <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Não foi possível consultar o status da API (/api/v1/auth/status). Verifique se o backend está em execução.
                  </span>
                </div>
              )}

              {submitError && (
                <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              {isBootstrapMode ? (
                <form onSubmit={bootstrapForm.handleSubmit(onBootstrapSubmit)} className="space-y-4">
                  <div>
                    <label htmlFor="fullName" className="iw-label">
                      Nome completo
                    </label>
                    <input
                      id="fullName"
                      type="text"
                      className="iw-input"
                      placeholder="Ex.: Ana Paula Ferreira"
                      {...bootstrapForm.register('fullName')}
                    />
                    {bootstrapForm.formState.errors.fullName && (
                      <p className="mt-1 text-xs text-red-600">{bootstrapForm.formState.errors.fullName.message}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="organizationName" className="iw-label">
                      Nome da organização / empresa principal
                    </label>
                    <input
                      id="organizationName"
                      type="text"
                      className="iw-input"
                      placeholder="Ex.: Matriz Tecnologia Ltda"
                      {...bootstrapForm.register('organizationName')}
                    />
                    {bootstrapForm.formState.errors.organizationName && (
                      <p className="mt-1 text-xs text-red-600">
                        {bootstrapForm.formState.errors.organizationName.message}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="bootstrap-email" className="iw-label">
                      E-mail corporativo
                    </label>
                    <input
                      id="bootstrap-email"
                      type="email"
                      autoComplete="email"
                      className="iw-input"
                      placeholder="admin@empresa.com.br"
                      {...bootstrapForm.register('email')}
                    />
                    {bootstrapForm.formState.errors.email && (
                      <p className="mt-1 text-xs text-red-600">{bootstrapForm.formState.errors.email.message}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="bootstrap-password" className="iw-label">
                      Senha forte
                    </label>
                    <input
                      id="bootstrap-password"
                      type="password"
                      autoComplete="new-password"
                      className="iw-input"
                      placeholder="Mínimo 10 caracteres"
                      {...bootstrapForm.register('password')}
                    />
                    {bootstrapForm.formState.errors.password && (
                      <p className="mt-1 text-xs text-red-600">{bootstrapForm.formState.errors.password.message}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="confirmPassword" className="iw-label">
                      Confirmar senha
                    </label>
                    <input
                      id="confirmPassword"
                      type="password"
                      autoComplete="new-password"
                      className="iw-input"
                      placeholder="Repita a senha"
                      {...bootstrapForm.register('confirmPassword')}
                    />
                    {bootstrapForm.formState.errors.confirmPassword && (
                      <p className="mt-1 text-xs text-red-600">
                        {bootstrapForm.formState.errors.confirmPassword.message}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={bootstrapForm.formState.isSubmitting}
                    className="iw-btn-primary w-full py-2.5"
                  >
                    {bootstrapForm.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    Criar Superadministrador e Entrar
                  </button>
                </form>
              ) : (
                <form onSubmit={loginForm.handleSubmit(onLoginSubmit)} className="space-y-4">
                  <div>
                    <label htmlFor="email" className="iw-label">
                      E-mail
                    </label>
                    <input
                      id="email"
                      type="email"
                      autoComplete="email"
                      className="iw-input"
                      placeholder="usuario@empresa.com.br"
                      {...loginForm.register('email')}
                    />
                    {loginForm.formState.errors.email && (
                      <p className="mt-1 text-xs text-red-600">{loginForm.formState.errors.email.message}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="password" className="iw-label">
                      Senha
                    </label>
                    <input
                      id="password"
                      type="password"
                      autoComplete="current-password"
                      className="iw-input"
                      placeholder="••••••••"
                      {...loginForm.register('password')}
                    />
                    {loginForm.formState.errors.password && (
                      <p className="mt-1 text-xs text-red-600">{loginForm.formState.errors.password.message}</p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={loginForm.formState.isSubmitting}
                    className="iw-btn-primary w-full py-2.5"
                  >
                    {loginForm.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    Entrar na Plataforma
                  </button>
                </form>
              )}
            </>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-500">
          Sessão protegida via JWT e controle de acesso baseado em papéis (RBAC).
        </p>
      </div>
    </div>
  );
}
