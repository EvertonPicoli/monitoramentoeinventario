# Licenças e Dependências — InfraWatch Enterprise

Este documento registra as dependências de terceiros verificadas nos arquivos `.csproj`, `.wixproj`, `package.json` e `docker-compose.yml` do **InfraWatch Enterprise**, com atenção especial às obrigações de licenciamento para distribuição comercial.

---

## 1. Alerta Importante para Distribuição Comercial — `LibreHardwareMonitorLib` (MPL-2.0)

O projeto `agent/InfraWatch.Agent.Collectors` utiliza o pacote NuGet **`LibreHardwareMonitorLib` (`0.9.3`)**, licenciado sob a **Mozilla Public License 2.0 (MPL-2.0)**.

### O que a MPL-2.0 exige em distribuição comercial:
1. **Permite uso comercial e proprietário:** você pode distribuir o InfraWatch Enterprise (incluindo o agente Windows compilado em MSI) como software proprietário/comercial, pois a MPL-2.0 é uma licença *copyleft fraco por arquivo* (file-level copyleft).
2. **Aviso de licença e código-fonte da biblioteca:** ao distribuir executáveis/MSI que incluem `LibreHardwareMonitorLib.dll`, você deve:
   - Incluir o texto da licença MPL-2.0 e os avisos de copyright do projeto `LibreHardwareMonitor` na documentação/instalador do produto;
   - Informar claramente aos usuários onde obter o código-fonte do `LibreHardwareMonitorLib` (repositório oficial ou pacote fonte correspondente à versão `0.9.3`);
   - Caso o código-fonte do próprio `LibreHardwareMonitorLib` seja modificado diretamente no futuro, apenas os arquivos modificados do `LibreHardwareMonitorLib` precisam ser disponibilizados sob MPL-2.0 (o código proprietário do InfraWatch permanece fechado).
3. **Observação técnica sobre driver de kernel (WinRing0):** o `LibreHardwareMonitorLib` utiliza acesso de baixo nível para leitura de temperaturas/tensões de CPU e placa-mãe sob privilégios elevados (`LocalSystem`). Em ambientes corporativos com HVCI/Core Isolation ou políticas estritas de EDR/AV, valide a política de drivers permitidos antes do rollout em massa.

---

## 2. Dependências .NET (Backend, Worker, Agente e Testes)

| Pacote NuGet | Versão Verificada | Projeto(s) | Licença |
|---|---|---|---|
| `Microsoft.AspNetCore.Authentication.JwtBearer` | `8.0.11` | `InfraWatch.Api` | MIT |
| `Microsoft.EntityFrameworkCore` | `8.0.11` | `InfraWatch.Api` | MIT |
| `Microsoft.EntityFrameworkCore.Design` | `8.0.11` | `InfraWatch.Api` | MIT |
| `Microsoft.EntityFrameworkCore.Sqlite` | `8.0.11` | `InfraWatch.Api` | MIT |
| `Npgsql.EntityFrameworkCore.PostgreSQL` | `8.0.11` | `InfraWatch.Api` | PostgreSQL License |
| `Swashbuckle.AspNetCore` | `6.9.0` | `InfraWatch.Api` | MIT |
| `Microsoft.Extensions.Hosting` | `8.0.1` | `InfraWatch.Worker`, `InfraWatch.Agent` | MIT |
| `Microsoft.Extensions.Hosting.WindowsServices` | `8.0.1` | `InfraWatch.Agent` | MIT |
| `Microsoft.Extensions.Http` | `8.0.1` | `InfraWatch.Agent`, `InfraWatch.Agent.Transport` | MIT |
| `Microsoft.Extensions.Logging.Abstractions` | `8.0.2` | `Collectors`, `Diagnostics`, `Storage`, `Transport` | MIT |
| `Microsoft.Extensions.Options` | `8.0.2` | `Diagnostics`, `Storage`, `Transport` | MIT |
| **`LibreHardwareMonitorLib`** | **`0.9.3`** | **`InfraWatch.Agent.Collectors`** | **MPL-2.0 (atenção comercial)** |
| `System.Diagnostics.EventLog` | `8.0.0` | `InfraWatch.Agent.Collectors` | MIT |
| `System.Diagnostics.PerformanceCounter` | `8.0.0` | `InfraWatch.Agent.Collectors` | MIT |
| `System.Management` | `8.0.0` | `InfraWatch.Agent.Collectors` | MIT |
| `System.ServiceProcess.ServiceController` | `8.0.0` | `InfraWatch.Agent.Collectors` | MIT |
| `Microsoft.Data.Sqlite` | `8.0.11` | `InfraWatch.Agent.Storage` | MIT |
| `System.Security.Cryptography.ProtectedData` | `8.0.0` | `InfraWatch.Agent.Storage` | MIT |
| `WixToolset.Sdk` / `WixToolset.Util.wixext` | `5.0.2` | `InfraWatch.Agent.Installer` | MS-RL / Open Source (WiX v5 — verificar termos comerciais do WiX v5/FireGiant para organizações conforme elegibilidade) |
| `Microsoft.AspNetCore.Mvc.Testing` | `8.0.11` | `InfraWatch.IntegrationTests` | MIT |
| `Microsoft.NET.Test.Sdk` | `17.11.1` | Projetos de teste | MIT |
| `xunit` / `xunit.runner.visualstudio` | `2.9.2` / `2.8.2` | Projetos de teste | Apache-2.0 |

---

## 3. Dependências Frontend (`apps/web/package.json`)

| Pacote npm | Versão (`package.json`) | Licença |
|---|---|---|
| `react` / `react-dom` | `^18.3.1` | MIT |
| `react-router-dom` | `^6.28.1` | MIT |
| `@tanstack/react-query` | `^5.62.7` | MIT |
| `@tanstack/react-table` | `^8.20.6` | MIT |
| `echarts` | `^5.6.0` | Apache-2.0 |
| `@microsoft/signalr` | `^8.0.7` | MIT |
| `lucide-react` | `^0.468.0` | ISC |
| `react-hook-form` / `@hookform/resolvers` | `^7.54.2` / `^3.9.1` | MIT |
| `zod` | `^3.24.1` | MIT |
| `clsx` / `tailwind-merge` | `^2.1.1` / `^2.6.0` | MIT |
| `tailwindcss` / `postcss` / `autoprefixer` | `^3.4.17` / `^8.4.49` / `^10.4.20` | MIT |
| `typescript` / `vite` / `@vitejs/plugin-react` | `^5.7.2` / `^6.0.6` (CLI `6.4.6`) / `^4.3.4` | Apache-2.0 / MIT |

---

## 4. Imagens de Infraestrutura (`docker-compose.yml`)

| Serviço | Imagem | Observação de Licença |
|---|---|---|
| `db` | `timescale/timescaledb:latest-pg16` | PostgreSQL License + Timescale License (TSL) — verificar restrições da TSL caso o produto seja oferecido como DBaaS/SaaS gerenciado de TimescaleDB; uso interno/plataforma embarcada corporativa é permitido conforme termos TSL, ou substituir por build Apache-2.0 (`timescaledb:latest-pg16-oss`) se preferir 100% Apache-2.0. |
| `proxy` | `nginx:1.27-alpine` | BSD 2-Clause |
| `api` / `worker` | `mcr.microsoft.com/dotnet/aspnet:8.0` | MIT / Termos Microsoft .NET |
