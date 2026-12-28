# Guia Oficial de Build e Versionamento — `InfraWatchAgent.msi`

Este documento registra o procedimento **obrigatório** para atualizar a versão e gerar corretamente o instalador Windows `InfraWatchAgent.msi` sem deixar DLLs ou configurações antigas para trás.

---

## 1. Arquivos que DEVEM ter a versão atualizada (todos os 6)

Substitua `X.Y.Z` pela nova versão (ex.: `1.0.49`):

1. `agent/InfraWatch.Agent.Installer/Package.wxs` → `Version="X.Y.Z.0"`
2. `agent/InfraWatch.Agent/InfraWatch.Agent.csproj` → `<Version>X.Y.Z</Version>`
3. `agent/InfraWatch.Agent.Core/InfraWatch.Agent.Core.csproj` → `<Version>X.Y.Z</Version>`
   - **CRÍTICO:** sem `<Version>` no `Core.csproj`, o `InfraWatch.Agent.Core.dll` fica com `FileVersion=1.0.0.0` e o Windows Installer (MSI `MajorUpgrade`) **ignora a sobrescrita** dele no disco.
4. `agent/InfraWatch.Agent.Tray/InfraWatch.Agent.Tray.csproj` → `<Version>X.Y.Z</Version>`
5. `agent/InfraWatch.Agent.Core/Configuration/AgentOptions.cs` → `public string AgentVersion { get; set; } = "X.Y.Z";`
6. `agent/InfraWatch.Agent/appsettings.json` → `"AgentVersion": "X.Y.Z"`
   - **CRÍTICO:** se ficar com a versão antiga, o serviço envia a versão errada no heartbeat para a plataforma.

---

## 2. Publicar AMBOS os projetos na pasta `publish/win-x64`

O `.wixproj` empacota tudo que está em `agent/InfraWatch.Agent/bin/publish/win-x64`.  
**É obrigatório publicar o `Agent` E o `Tray`!**

```powershell
# 1. Publicar o serviço Windows (Agent + Core + Remote + Collectors)
dotnet publish agent/InfraWatch.Agent/InfraWatch.Agent.csproj -c Release -r win-x64 --self-contained true -o agent/InfraWatch.Agent/bin/publish/win-x64

# 2. Publicar o ícone da bandeja (Tray)
dotnet publish agent/InfraWatch.Agent.Tray/InfraWatch.Agent.Tray.csproj -c Release -r win-x64 --self-contained true -o agent/InfraWatch.Agent/bin/publish/win-x64
```

---

## 3. Gerar o MSI do zero (`--no-incremental`)

```powershell
dotnet build agent/InfraWatch.Agent.Installer/InfraWatch.Agent.Installer.wixproj -c Release --no-incremental
```

- Saída: `agent/InfraWatch.Agent.Installer/bin/Release/InfraWatchAgent.msi`

---

## 4. Checklist de verificação antes de entregar/publicar

```powershell
Get-Item `
  "agent/InfraWatch.Agent/bin/publish/win-x64/InfraWatch.Agent.dll", `
  "agent/InfraWatch.Agent/bin/publish/win-x64/InfraWatch.Agent.Core.dll", `
  "agent/InfraWatch.Agent/bin/publish/win-x64/InfraWatch.Agent.Tray.dll", `
  "agent/InfraWatch.Agent.Installer/bin/Release/InfraWatchAgent.msi" |
  ForEach-Object { "$($_.Name) | FileVersion=$($_.VersionInfo.FileVersion) | Size=$($_.Length) | Modified=$($_.LastWriteTime)" }
```

Confirme que:
- `InfraWatch.Agent.dll`, `InfraWatch.Agent.Core.dll` e `InfraWatch.Agent.Tray.dll` estão **todos** com `FileVersion=X.Y.Z.0`.
- `InfraWatchAgent.msi` tem data/hora **posterior** ao `publish` das DLLs.
- Build concluiu com **0 avisos e 0 erros**.
