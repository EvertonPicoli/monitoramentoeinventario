# =============================================================================
# InfraWatch Enterprise — API Dockerfile (Multi-Stage .NET 8)
# =============================================================================
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
ARG API_PROJECT=services/api/InfraWatch.Api/InfraWatch.Api.csproj
WORKDIR /src

# Copia código backend para restore e publish determinísticos
COPY shared/ ./shared/
COPY services/api/ ./services/api/

RUN dotnet restore "${API_PROJECT}" --locked-mode 2>/dev/null || dotnet restore "${API_PROJECT}"
RUN dotnet publish "${API_PROJECT}" \
    -c Release \
    -o /app/publish \
    --no-restore \
    /p:UseAppHost=false

# --- Estágio Runtime ---
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app

# Instala curl apenas para healthcheck HTTP interno e limpa cache APT
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Prepara diretórios graváveis (DataProtection-Keys e App_Data) para o usuário não-root `app`
RUN mkdir -p /home/app/.aspnet/DataProtection-Keys /app/App_Data/agent-updates \
    && chown -R app:app /home/app /app

COPY --from=build --chown=app:app /app/publish ./

USER app

ENV ASPNETCORE_URLS=http://+:8080 \
    ASPNETCORE_ENVIRONMENT=Production \
    DOTNET_EnableDiagnostics=0 \
    DOTNET_CLI_TELEMETRY_OPTOUT=1

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
    CMD curl -fsS http://127.0.0.1:8080/health/ready || exit 1

ENTRYPOINT ["dotnet", "InfraWatch.Api.dll"]
