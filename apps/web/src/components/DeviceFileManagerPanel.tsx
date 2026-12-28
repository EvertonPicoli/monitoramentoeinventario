import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUp,
  ClipboardPaste,
  Copy,
  Download,
  File,
  Folder,
  FolderPlus,
  Loader2,
  RefreshCw,
  Scissors,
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
      commandType: 'PowerShell',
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
  const [drives, setDrives] = useState<string[]>(['C:\\']);
  const [clipboard, setClipboard] = useState<{ mode: 'copy' | 'cut'; entry: FileEntry } | null>(null);
  const [transferProgress, setTransferProgress] = useState<{ label: string; percent: number } | null>(null);

  const loadDirectory = useCallback(
    async (targetPath: string) => {
      setLoading(true);
      setError(null);
      setStatusMsg(null);
      try {
        const safe = escapePsSingleQuoted(targetPath);
        const script = `Get-ChildItem -LiteralPath '${safe}' -ErrorAction Stop | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } | Select-Object @{N='name';E={$_.Name}}, @{N='fullName';E={$_.FullName}}, @{N='isDirectory';E={[bool]$_.PSIsContainer}}, @{N='size';E={if($_.PSIsContainer){0}else{[int64]$_.Length}}}, @{N='lastWriteTime';E={$_.LastWriteTime.ToString('dd/MM/yyyy HH:mm')}} | ConvertTo-Json -Compress`;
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
    let cancelled = false;
    void (async () => {
      await loadDirectory('C:\\');
      if (cancelled) return;
      try {
        const res = await runPowerShellAndWait(
          deviceId,
          "Get-PSDrive -PSProvider FileSystem | Where-Object { Test-Path $_.Root } | Select-Object -ExpandProperty Root | ConvertTo-Json -Compress",
          15_000
        );
        if (cancelled) return;
        const raw = (res.stdOut ?? '').trim();
        if (raw) {
          const parsed = JSON.parse(raw);
          const list = (Array.isArray(parsed) ? parsed : [parsed]).filter((d): d is string => typeof d === 'string' && d.length > 0);
          if (list.length > 0) setDrives(list);
        }
      } catch {
        // Mantém fallback ['C:\\'] caso falhe a detecção de unidades
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deviceId, loadDirectory]);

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

  const handlePaste = async () => {
    if (!clipboard) return;
    const { mode, entry } = clipboard;
    const safeSrc = escapePsSingleQuoted(entry.fullName);
    const safeDst = escapePsSingleQuoted(currentPath);
    setLoading(true);
    setError(null);
    try {
      const cmd =
        mode === 'copy'
          ? `Copy-Item -LiteralPath '${safeSrc}' -Destination '${safeDst}' -Recurse -Force -ErrorAction Stop; 'OK'`
          : `Move-Item -LiteralPath '${safeSrc}' -Destination '${safeDst}' -Force -ErrorAction Stop; 'OK'`;
      await runPowerShellAndWait(deviceId, cmd, 60_000);
      setStatusMsg(
        `"${entry.name}" ${mode === 'copy' ? 'copiado' : 'movido'} para ${currentPath}.`
      );
      if (mode === 'cut') setClipboard(null);
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao colar item.');
      setLoading(false);
    }
  };

  const handleDownload = async (entry: FileEntry) => {
    const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
    if (entry.size > MAX_DOWNLOAD_BYTES) {
      setError('O limite para download direto é 100 MB.');
      return;
    }
    const CHUNK_SIZE = 512 * 1024;
    setLoading(true);
    setError(null);
    setTransferProgress({ label: `Baixando ${entry.name}...`, percent: 0 });
    try {
      const safePath = escapePsSingleQuoted(entry.fullName);
      const chunks: Uint8Array[] = [];
      let offset = 0;

      while (offset < entry.size || (entry.size === 0 && offset === 0)) {
        const toRead = Math.min(CHUNK_SIZE, Math.max(0, entry.size - offset));
        const script = toRead === 0
          ? "''"
          : `$fs=[IO.File]::OpenRead('${safePath}'); try { $fs.Seek(${offset},'Begin') | Out-Null; $buf=New-Object byte[] ${toRead}; $n=$fs.Read($buf,0,${toRead}); if($n -gt 0){[Convert]::ToBase64String($buf,0,$n)} } finally { $fs.Dispose() }`;
        const result = await runPowerShellAndWait(deviceId, script, 60_000);
        if (result.stdErr && !result.stdOut && toRead > 0) {
          throw new Error(result.stdErr);
        }
        const b64 = (result.stdOut ?? '').replace(/\s+/g, '');
        if (b64) {
          chunks.push(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
        }
        offset += Math.max(toRead, 1);
        const pct = entry.size > 0 ? Math.min(100, Math.round((offset / entry.size) * 100)) : 100;
        setTransferProgress({ label: `Baixando ${entry.name}...`, percent: pct });
        if (entry.size === 0) break;
      }

      const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
      const merged = new Uint8Array(totalLen);
      let pos = 0;
      for (const c of chunks) {
        merged.set(c, pos);
        pos += c.length;
      }
      const blob = new Blob([merged]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(`Download de "${entry.name}" (${formatBytes(entry.size)}) concluído.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao baixar arquivo.');
    } finally {
      setTransferProgress(null);
      setLoading(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('O limite para envio direto é 250 MB.');
      return;
    }
    const CHUNK_SIZE = 512 * 1024;
    setLoading(true);
    setError(null);
    setTransferProgress({ label: `Enviando ${file.name}...`, percent: 0 });
    try {
      const sep = currentPath.endsWith('\\') ? '' : '\\';
      const dest = `${currentPath}${sep}${file.name}`;
      const safeDest = escapePsSingleQuoted(dest);

      // Cria/limpa arquivo destino
      await runPowerShellAndWait(deviceId, `[IO.File]::WriteAllBytes('${safeDest}', @()); 'OK'`, 30_000);

      let offset = 0;
      while (offset < file.size) {
        const slice = file.slice(offset, offset + CHUNK_SIZE);
        const buf = await slice.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        const b64 = btoa(binary);

        const script = `$b=[Convert]::FromBase64String('${b64}'); $fs=[IO.File]::Open('${safeDest}','Append','Write'); try { $fs.Write($b,0,$b.Length) } finally { $fs.Dispose() }; 'OK'`;
        const res = await runPowerShellAndWait(deviceId, script, 60_000);
        if (res.stdErr && !res.stdOut) {
          throw new Error(res.stdErr);
        }

        offset += bytes.length;
        const pct = Math.min(100, Math.round((offset / file.size) * 100));
        setTransferProgress({ label: `Enviando ${file.name} (${formatBytes(offset)} / ${formatBytes(file.size)})`, percent: pct });
      }

      setStatusMsg(`Arquivo "${file.name}" (${formatBytes(file.size)}) enviado para ${currentPath}.`);
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar arquivo.');
    } finally {
      setTransferProgress(null);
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
            Navegue, crie pastas, exclua, baixe (até 100 MB) ou envie arquivos grandes (até 250 MB) em blocos sem abrir o acesso remoto.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {drives.map((drive) => (
            <button
              key={drive}
              type="button"
              onClick={() => void loadDirectory(drive)}
              className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {drive}
            </button>
          ))}
          {clipboard && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void handlePaste()}
              className="iw-btn-secondary border-brand-400 py-1 text-xs text-brand-700 dark:border-brand-600 dark:text-brand-300"
              title={`${clipboard.mode === 'copy' ? 'Copiar' : 'Mover'} "${clipboard.entry.name}" para ${currentPath}`}
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              Colar ({clipboard.entry.name})
            </button>
          )}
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

      {transferProgress && (
        <div className="border-b border-brand-200 bg-brand-50 px-4 py-2 dark:border-brand-900/50 dark:bg-brand-950/30">
          <div className="mb-1 flex items-center justify-between text-xs font-medium text-brand-700 dark:text-brand-300">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {transferProgress.label}
            </span>
            <span className="font-mono font-bold">{transferProgress.percent}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-brand-100 dark:bg-brand-900/50">
            <div
              className="h-full rounded-full bg-brand-600 transition-all"
              style={{ width: `${transferProgress.percent}%` }}
            />
          </div>
        </div>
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
                      <button
                        type="button"
                        onClick={() => {
                          setClipboard({ mode: 'copy', entry });
                          setStatusMsg(`"${entry.name}" pronto para copiar. Navegue até a pasta destino e clique em Colar.`);
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
                        title="Copiar"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setClipboard({ mode: 'cut', entry });
                          setStatusMsg(`"${entry.name}" pronto para mover. Navegue até a pasta destino e clique em Colar.`);
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-950/40"
                        title="Recortar"
                      >
                        <Scissors className="h-3.5 w-3.5" />
                      </button>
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
