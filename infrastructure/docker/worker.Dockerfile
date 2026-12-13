# =============================================================================
# InfraWatch Enterprise — Background Worker Dockerfile (Multi-Stage .NET 8)
# =============================================================================
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
ARG WORKER_PROJECT=services/worker/InfraWatch.Worker/InfraWatch.Worker.csproj
WORKDIR /src

COPY shared/ ./shared/
COPY services/api/ ./services/api/
COPY services/worker/ ./services/worker/

RUN dotnet restore "${WORKER_PROJECT}" --locked-mode 2>/dev/null || dotnet restore "${WORKER_PROJECT}"
RUN dotnet publish "${WORKER_PROJECT}" \
    -c Release \
    -o /app/publish \
    --no-restore \
    /p:UseAppHost=false

# --- Estágio Runtime ---
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app

RUN chown -R app:app /app

COPY --from=build --chown=app:app /app/publish ./

USER app

ENV DOTNET_ENVIRONMENT=Production \
    DOTNET_EnableDiagnostics=0 \
    DOTNET_CLI_TELEMETRY_OPTOUT=1

ENTRYPOINT ["dotnet", "InfraWatch.Worker.dll"]
