import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUp,
  Download,
  File,
  Folder,
  FolderPlus,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import type { RemoteCommandItem } from '@/components/DeviceTerminalPanel';

interface FileEntry {
  name: string;
  fullName: string;
  isDirectory: boolean;
  size: number;
  lastWriteTime: string;
}

interface DeviceFileManagerPanelProps {
  deviceId: string;
  deviceName?: string;
}

function escapePsSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

function getParentPath(current: string): string {
  const cleaned = current.replace(/[\\/]+$/, '');
  if (/^[A-Za-z]:$/.test(cleaned)) return `${cleaned}\\`;
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  if (idx <= 2) {
    return `${cleaned.slice(0, 2)}\\`;
  }
  return cleaned.slice(0, idx);
}

async function runPowerShellAndWait(deviceId: string, script: string, maxWaitMs = 25_000): Promise<RemoteCommandItem> {
  const created = await api.post<{ id?: string; commands?: Array<{ id: string }> } | RemoteCommandItem[]>(
    '/api/v1/rmm/commands',
    {
      deviceId,
      commandType: 'ExecutePowerShell',
      payload: script,
      timeoutSeconds: 60,
    }
  );

  let targetId: string | undefined;
  if (Array.isArray(created)) {
    targetId = created[0]?.id;
  } else if (created && typeof created === 'object') {
    targetId = created.id ?? created.commands?.[0]?.id;
  }

  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 1200));
    const list = await api.get<RemoteCommandItem[]>('/api/v1/rmm/commands', {
      deviceId,
      take: 15,
    });
    const match = targetId
      ? list.find((c) => c.id === targetId)
      : list.find((c) => c.payload === script);
    if (match && match.status !== 'Pending' && match.status !== 'Running' && match.status !== 'Dispatched') {
      return match;
    }
  }

  throw new Error('Tempo esgotado aguardando resposta do agente. Verifique se o computador está online.');
}

export function DeviceFileManagerPanel({ deviceId, deviceName }: DeviceFileManagerPanelProps) {
  const [currentPath, setCurrentPath] = useState('C:\\');
  const [pathInput, setPathInput] = useState('C:\\');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const loadDirectory = useCallback(
    async (targetPath: string) => {
      setLoading(true);
      setError(null);
      setStatusMsg(null);
      try {
        const safe = escapePsSingleQuoted(targetPath);
        const script = `Get-ChildItem -LiteralPath '${safe}' -Force -ErrorAction Stop | Select-Object @{N='name';E={$_.Name}}, @{N='fullName';E={$_.FullName}}, @{N='isDirectory';E={[bool]$_.PSIsContainer}}, @{N='size';E={if($_.PSIsContainer){0}else{[int64]$_.Length}}}, @{N='lastWriteTime';E={$_.LastWriteTime.ToString('dd/MM/yyyy HH:mm')}} | ConvertTo-Json -Compress`;
        const result = await runPowerShellAndWait(deviceId, script);
        if (result.stdErr && !result.stdOut) {
          throw new Error(result.stdErr);
        }
        const raw = (result.stdOut ?? '').trim();
        let parsed: FileEntry[] = [];
        if (raw) {
          const obj = JSON.parse(raw);
          parsed = Array.isArray(obj) ? obj : [obj];
        }
        parsed.sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
          return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
        });
        setEntries(parsed);
        setCurrentPath(targetPath);
        setPathInput(targetPath);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao listar diretório.');
      } finally {
        setLoading(false);
      }
    },
    [deviceId]
  );

  useEffect(() => {
    void loadDirectory('C:\\');
  }, [loadDirectory]);

  const handleNavigate = (e: React.FormEvent) => {
    e.preventDefault();
    const target = pathInput.trim();
    if (!target) return;
    void loadDirectory(target);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    const sep = currentPath.endsWith('\\') ? '' : '\\';
    const full = `${currentPath}${sep}${name}`;
    setLoading(true);
    setError(null);
    try {
      await runPowerShellAndWait(
        deviceId,
        `New-Item -ItemType Directory -Path '${escapePsSingleQuoted(full)}' -Force | Out-Null; 'OK'`
      );
      setNewFolderName('');
      setCreatingFolder(false);
      setStatusMsg(`Pasta "${name}" criada com sucesso.`);
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar pasta.');
      setLoading(false);
    }
  };

  const handleDelete = async (entry: FileEntry) => {
    const ok = window.confirm(
      `Tem certeza que deseja excluir ${entry.isDirectory ? 'a pasta' : 'o arquivo'} "${entry.name}"?`
    );
    if (!ok) return;
    setLoading(true);
    setError(null);
    try {
      await runPowerShellAndWait(
        deviceId,
        `Remove-Item -LiteralPath '${escapePsSingleQuoted(entry.fullName)}' -Recurse -Force -ErrorAction Stop; 'OK'`
      );
      setStatusMsg(`"${entry.name}" excluído com sucesso.`);
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir item.');
      setLoading(false);
    }
  };

  const handleDownload = async (entry: FileEntry) => {
    if (entry.size > 4 * 1024 * 1024) {
      setError('Para download direto via RMM o limite é 4 MB. Para arquivos maiores, use o Acesso Remoto.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await runPowerShellAndWait(
        deviceId,
        `[Convert]::ToBase64String([IO.File]::ReadAllBytes('${escapePsSingleQuoted(entry.fullName)}'))`,
        40_000
      );
      const b64 = (result.stdOut ?? '').replace(/\s+/g, '');
      if (!b64) throw new Error(result.stdErr || 'Não foi possível ler o arquivo.');
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(`Download de "${entry.name}" concluído.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao baixar arquivo.');
    } finally {
      setLoading(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError('Para upload direto via RMM o limite é 2 MB.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      const b64 = btoa(binary);
      const sep = currentPath.endsWith('\\') ? '' : '\\';
      const dest = `${currentPath}${sep}${file.name}`;
      await runPowerShellAndWait(
        deviceId,
        `[IO.File]::WriteAllBytes('${escapePsSingleQuoted(dest)}', [Convert]::FromBase64String('${b64}')); 'OK'`,
        40_000
      );
      setStatusMsg(`Arquivo "${file.name}" enviado para ${currentPath}.`);
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar arquivo.');
      setLoading(false);
    }
  };

  return (
    <div className="iw-card overflow-hidden">
      {/* Barra superior */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Gerenciador de Arquivos Remoto — {deviceName || deviceId.slice(0, 8)}
          </h3>
          <p className="text-[11px] text-slate-500">
            Navegue, crie pastas, exclua, baixe (até 4 MB) ou envie arquivos (até 2 MB) sem abrir o acesso remoto.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {['C:\\', 'D:\\', 'E:\\'].map((drive) => (
            <button
              key={drive}
              type="button"
              onClick={() => void loadDirectory(drive)}
              className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {drive}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setCreatingFolder((v) => !v)}
            className="iw-btn-secondary py-1 text-xs"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Nova Pasta
          </button>
          <label className="iw-btn-primary cursor-pointer py-1 text-xs">
            <Upload className="h-3.5 w-3.5" />
            Enviar
            <input type="file" className="hidden" onChange={(e) => void handleUpload(e)} />
          </label>
        </div>
      </div>

      {/* Barra de endereço */}
      <form
        onSubmit={handleNavigate}
        className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800"
      >
        <button
          type="button"
          onClick={() => void loadDirectory(getParentPath(currentPath))}
          disabled={loading}
          className="iw-btn-secondary px-2 py-1.5 text-xs"
          title="Subir um nível"
        >
          <ArrowUp className="h-3.5 w-3.5" />
        </button>
        <input
          type="text"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          className="iw-input py-1.5 font-mono text-xs"
          placeholder="C:\"
        />
        <button type="submit" disabled={loading} className="iw-btn-secondary px-3 py-1.5 text-xs">
          Ir
        </button>
        <button
          type="button"
          onClick={() => void loadDirectory(currentPath)}
          disabled={loading}
          className="iw-btn-secondary px-2.5 py-1.5 text-xs"
          title="Atualizar"
        >
          <RefreshCw className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
        </button>
      </form>

      {creatingFolder && (
        <form
          onSubmit={(e) => void handleCreateFolder(e)}
          className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900/60"
        >
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Nome da nova pasta..."
            className="iw-input max-w-xs py-1 text-xs"
            autoFocus
          />
          <button type="submit" className="iw-btn-primary py-1 text-xs">
            Criar
          </button>
          <button
            type="button"
            onClick={() => setCreatingFolder(false)}
            className="iw-btn-secondary py-1 text-xs"
          >
            Cancelar
          </button>
        </form>
      )}

      {error && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Tabela de arquivos */}
      <div className="max-h-[460px] overflow-auto">
        {loading && entries.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Consultando {currentPath} no agente...
          </div>
        ) : entries.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            Diretório vazio.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase dark:bg-slate-800/80 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2">Nome</th>
                <th className="px-4 py-2">Tamanho</th>
                <th className="px-4 py-2">Modificado</th>
                <th className="px-4 py-2 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {entries.map((entry) => (
                <tr
                  key={entry.fullName}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <td className="px-4 py-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (entry.isDirectory) void loadDirectory(entry.fullName);
                      }}
                      className="flex items-center gap-2 font-medium text-slate-800 hover:text-brand-600 dark:text-slate-200 dark:hover:text-brand-400"
                    >
                      {entry.isDirectory ? (
                        <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                      ) : (
                        <File className="h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <span className="truncate">{entry.name}</span>
                    </button>
                  </td>
                  <td className="px-4 py-2 font-mono text-slate-500 tabular-nums">
                    {entry.isDirectory ? '—' : formatBytes(entry.size)}
                  </td>
                  <td className="px-4 py-2 font-mono text-slate-500">
                    {entry.lastWriteTime}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <div className="inline-flex items-center gap-1">
                      {!entry.isDirectory && (
                        <button
                          type="button"
                          onClick={() => void handleDownload(entry)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
                          title="Baixar arquivo"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(entry)}
                        className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                        title="Excluir"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
