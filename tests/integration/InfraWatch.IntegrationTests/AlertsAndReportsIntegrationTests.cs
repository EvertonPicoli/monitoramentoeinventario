using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using InfraWatch.Api.Dtos;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using InfraWatch.IntegrationTests.TestInfrastructure;
using Xunit;

namespace InfraWatch.IntegrationTests;

public sealed class AlertsAndReportsIntegrationTests
{
    [Fact]
    public async Task AlertRule_TriggersOnHighTelemetry_CanBeAcknowledged_AndInventoryCsvReportContainsDevice()
    {
        using var factory = new InfraWatchApiFactory();
        using var adminClient = factory.CreateClient();
        using var anonClient = factory.CreateClient();

        var admin = await ApiTestHelpers.BootstrapAdminAsync(adminClient);
        adminClient.SetBearerToken(admin.AccessToken);

        var companyId = await ApiTestHelpers.CreateCompanyAsync(adminClient, "Empresa Alertas");
        var token = await ApiTestHelpers.CreateEnrollmentTokenAsync(adminClient, companyId);
        var agent = await ApiTestHelpers.EnrollAgentAsync(anonClient, token.PlainToken, "SRV-ALERTA-01", isServer: true);

        // 1. Criar regra de alerta (Temperatura CPU >= 80°C -> Critical)
        var createRuleResp = await adminClient.PostAsJsonAsync("/api/v1/alerts/rules", new CreateAlertRuleRequest
        {
            CompanyId = companyId,
            DeviceId = agent.DeviceId,
            Name = "Superaquecimento CPU Crítico",
            Description = "Dispara alerta crítico quando temperatura de CPU atingir 80°C",
            RuleType = "ThresholdUpper",
            SensorCategory = SensorCategory.Cpu,
            SensorType = SensorType.Temperature,
            SensorKeyPattern = "cpu.temp",
            ThresholdValue = 80.0,
            HysteresisValue = 5.0,
            CooldownMinutes = 10,
            Severity = AlertSeverity.Critical
        }, ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Created, createRuleResp.StatusCode);

        // 2. Enviar telemetria acima do limite (92.4°C) para disparar o alerta
        var telResp = await anonClient.SendAsync(ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/telemetry",
            agent.DeviceId,
            agent.AgentToken,
            new TelemetryBatchRequest
            {
                DeviceId = agent.DeviceId,
                BatchId = Guid.NewGuid(),
                Descriptors =
                [
                    new SensorDescriptorDto
                    {
                        SensorKey = "cpu.temp.package",
                        Name = "CPU Package Temperature",
                        Category = SensorCategory.Cpu,
                        SensorType = SensorType.Temperature,
                        Unit = "°C"
                    }
                ],
                Readings =
                [
                    new SensorReadingDto
                    {
                        SensorKey = "cpu.temp.package",
                        NumericValue = 92.4,
                        AvailabilityState = SensorAvailabilityState.Available,
                        Quality = SensorQuality.Good
                    }
                ]
            }));
        Assert.Equal(HttpStatusCode.OK, telResp.StatusCode);

        // 3. Verificar que o alerta foi disparado e está Open
        var alertsResp = await adminClient.GetAsync($"/api/v1/alerts?deviceId={agent.DeviceId}&status=Open");
        Assert.Equal(HttpStatusCode.OK, alertsResp.StatusCode);

        Guid alertId;
        using (var doc = JsonDocument.Parse(await alertsResp.Content.ReadAsStringAsync()))
        {
            var alerts = doc.RootElement.EnumerateArray().ToList();
            var customAlert = Assert.Single(alerts, a =>
                a.GetProperty("title").GetString()!.Contains("Superaquecimento CPU Crítico", StringComparison.Ordinal));
            alertId = customAlert.GetProperty("id").GetGuid();
            Assert.Equal("Critical", customAlert.GetProperty("severity").GetString());
            Assert.Equal("Open", customAlert.GetProperty("status").GetString());
        }

        // 4. Reconhecer o alerta
        var ackResp = await adminClient.PostAsJsonAsync(
            $"/api/v1/alerts/{alertId}/acknowledge",
            new AlertActionRequest("Equipe de NOC ciente, verificando refrigeração."),
            ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.OK, ackResp.StatusCode);

        var ackListResp = await adminClient.GetAsync($"/api/v1/alerts?deviceId={agent.DeviceId}&status=Acknowledged");
        Assert.Equal(HttpStatusCode.OK, ackListResp.StatusCode);
        using (var doc = JsonDocument.Parse(await ackListResp.Content.ReadAsStringAsync()))
        {
            var acked = doc.RootElement.EnumerateArray().ToList();
            Assert.Single(acked);
            Assert.Equal(alertId, acked[0].GetProperty("id").GetGuid());
            Assert.Equal("Acknowledged", acked[0].GetProperty("status").GetString());
        }

        // 5. Geração real de relatório CSV (GET /api/v1/reports/inventory?format=csv)
        var csvResp = await adminClient.GetAsync("/api/v1/reports/inventory?format=csv");
        Assert.Equal(HttpStatusCode.OK, csvResp.StatusCode);
        Assert.StartsWith("text/csv", csvResp.Content.Headers.ContentType?.MediaType, StringComparison.OrdinalIgnoreCase);

        var csvContent = await csvResp.Content.ReadAsStringAsync();
        Assert.Contains("Hostname;Patrimônio;Sistema Operacional", csvContent);
        Assert.Contains("SRV-ALERTA-01", csvContent);
        Assert.Contains("Windows Server 2022", csvContent);
    }
}
