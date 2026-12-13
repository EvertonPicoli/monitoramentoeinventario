using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using InfraWatch.IntegrationTests.TestInfrastructure;
using Xunit;

namespace InfraWatch.IntegrationTests;

public sealed class TelemetryAndSensorsIntegrationTests
{
    [Fact]
    public async Task HeartbeatAndTelemetry_PreservesUnavailableNullValue_AndPopulatesSensorsTreeAndDashboardSummary()
    {
        using var factory = new InfraWatchApiFactory();
        using var adminClient = factory.CreateClient();
        using var anonClient = factory.CreateClient();

        var admin = await ApiTestHelpers.BootstrapAdminAsync(adminClient);
        adminClient.SetBearerToken(admin.AccessToken);

        var companyId = await ApiTestHelpers.CreateCompanyAsync(adminClient, "Empresa Telemetria");
        var token = await ApiTestHelpers.CreateEnrollmentTokenAsync(adminClient, companyId);
        var agent = await ApiTestHelpers.EnrollAgentAsync(anonClient, token.PlainToken, "SRV-TEL-01", isServer: true);

        // 1. Heartbeat real
        var hbReq = ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/heartbeat",
            agent.DeviceId,
            agent.AgentToken,
            new AgentHeartbeatRequest
            {
                DeviceId = agent.DeviceId,
                AgentVersion = "1.0.0",
                ConfigVersion = "1",
                UptimeSeconds = 7200,
                PrimaryIpAddress = "10.20.0.10",
                LoggedInUser = "CORP\\operador",
                PendingReboot = true,
                OfflineQueueDepth = 0,
                CpuUsagePercent = 34.5,
                MemoryUsagePercent = 62.1,
                HighestDiskUsagePercent = 71.0
            });
        var hbResp = await anonClient.SendAsync(hbReq);
        Assert.Equal(HttpStatusCode.OK, hbResp.StatusCode);
        var hbData = await hbResp.Content.ReadFromJsonAsync<AgentHeartbeatResponse>(ApiTestHelpers.JsonOptions);
        Assert.NotNull(hbData);
        Assert.Equal("1", hbData.LatestConfigVersion);

        // 2. Telemetria real com sensor Available e sensor Unavailable (NumericValue = null -> NÃO pode virar 0!)
        var telReq = ApiTestHelpers.CreateAgentRequest(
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
                        Name = "Temperatura CPU Package",
                        HardwarePath = "/cpu/0/temp/package",
                        Category = SensorCategory.Cpu,
                        SensorType = SensorType.Temperature,
                        Unit = "°C",
                        SourceProvider = "LibreHardwareMonitor"
                    },
                    new SensorDescriptorDto
                    {
                        SensorKey = "fan.chassis.1",
                        Name = "Ventoinha Chassis 1",
                        HardwarePath = "/lpc/nct6798d/fan/1",
                        Category = SensorCategory.Cooling,
                        SensorType = SensorType.FanSpeed,
                        Unit = "RPM",
                        SourceProvider = "LibreHardwareMonitor"
                    }
                ],
                Readings =
                [
                    new SensorReadingDto
                    {
                        SensorKey = "cpu.temp.package",
                        NumericValue = 67.5,
                        AvailabilityState = SensorAvailabilityState.Available,
                        Quality = SensorQuality.Good
                    },
                    new SensorReadingDto
                    {
                        SensorKey = "fan.chassis.1",
                        NumericValue = null,
                        AvailabilityState = SensorAvailabilityState.Unavailable,
                        Quality = SensorQuality.Unknown,
                        StatusMessage = "Sensor de ventoinha indisponível neste hardware"
                    }
                ]
            });
        var telResp = await anonClient.SendAsync(telReq);
        Assert.Equal(HttpStatusCode.OK, telResp.StatusCode);

        // 3. Consultar GET /api/v1/sensors/tree
        var treeResp = await adminClient.GetAsync($"/api/v1/sensors/tree?deviceId={agent.DeviceId}");
        Assert.Equal(HttpStatusCode.OK, treeResp.StatusCode);

        using (var doc = JsonDocument.Parse(await treeResp.Content.ReadAsStringAsync()))
        {
            var categories = doc.RootElement.EnumerateArray().ToList();
            Assert.Equal(2, categories.Count);

            var allSensors = categories
                .SelectMany(c => c.GetProperty("sensors").EnumerateArray())
                .ToList();
            Assert.Equal(2, allSensors.Count);

            var cpuSensor = allSensors.Single(s => s.GetProperty("sensorKey").GetString() == "cpu.temp.package");
            Assert.Equal(67.5, cpuSensor.GetProperty("lastNumericValue").GetDouble(), 2);
            Assert.Equal("Available", cpuSensor.GetProperty("lastAvailabilityState").GetString());

            var fanSensor = allSensors.Single(s => s.GetProperty("sensorKey").GetString() == "fan.chassis.1");
            Assert.Equal(JsonValueKind.Null, fanSensor.GetProperty("lastNumericValue").ValueKind);
            Assert.Equal("Unavailable", fanSensor.GetProperty("lastAvailabilityState").GetString());
        }

        // 4. Consultar GET /api/v1/dashboard/summary
        var summaryResp = await adminClient.GetAsync("/api/v1/dashboard/summary");
        Assert.Equal(HttpStatusCode.OK, summaryResp.StatusCode);
        using (var doc = JsonDocument.Parse(await summaryResp.Content.ReadAsStringAsync()))
        {
            var fleet = doc.RootElement.GetProperty("fleet");
            Assert.Equal(1, fleet.GetProperty("totalDevices").GetInt32());
            Assert.Equal(1, fleet.GetProperty("online").GetInt32());
            Assert.Equal(1, fleet.GetProperty("servers").GetInt32());
            Assert.Equal(1, fleet.GetProperty("pendingReboot").GetInt32());
        }
    }
}
