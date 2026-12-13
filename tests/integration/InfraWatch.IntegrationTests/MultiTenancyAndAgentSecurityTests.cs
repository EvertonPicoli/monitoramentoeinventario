using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using InfraWatch.IntegrationTests.TestInfrastructure;
using Xunit;

namespace InfraWatch.IntegrationTests;

public sealed class MultiTenancyAndAgentSecurityTests
{
    [Fact]
    public async Task CrossCompanyIsolation_UserFromCompanyB_CannotSeeOrAccess_DevicesSensorsOrChangesFromCompanyA()
    {
        using var factory = new InfraWatchApiFactory();
        using var adminClient = factory.CreateClient();
        using var anonClient = factory.CreateClient();

        // 1. Bootstrap SuperAdmin
        var admin = await ApiTestHelpers.BootstrapAdminAsync(adminClient);
        adminClient.SetBearerToken(admin.AccessToken);

        // 2. Criar Empresa A e Empresa B
        var companyAId = await ApiTestHelpers.CreateCompanyAsync(adminClient, "Empresa A");
        var companyBId = await ApiTestHelpers.CreateCompanyAsync(adminClient, "Empresa B");

        // 3. Criar usuário da Empresa A e usuário da Empresa B (ambos COMPANY_ADMIN em suas empresas)
        await ApiTestHelpers.CreateUserAsync(
            adminClient, companyAId, "Gestor Empresa A", "user.a@companya.test", "CompanyAPass!2026", RoleCodes.CompanyAdmin);
        await ApiTestHelpers.CreateUserAsync(
            adminClient, companyBId, "Gestor Empresa B", "user.b@companyb.test", "CompanyBPass!2026", RoleCodes.CompanyAdmin);

        // 4. Cadastrar agente na Empresa A
        var tokenA = await ApiTestHelpers.CreateEnrollmentTokenAsync(adminClient, companyAId, maxUses: 1);
        var agentA = await ApiTestHelpers.EnrollAgentAsync(anonClient, tokenA.PlainToken, "WS-EMPRESA-A-01");

        // Enviar telemetria para criar sensor no Device A
        var telReq = ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/telemetry",
            agentA.DeviceId,
            agentA.AgentToken,
            new TelemetryBatchRequest
            {
                DeviceId = agentA.DeviceId,
                BatchId = Guid.NewGuid(),
                Descriptors =
                [
                    new SensorDescriptorDto
                    {
                        SensorKey = "cpu.temp.package",
                        Name = "CPU Package Temp",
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
                        NumericValue = 58.0,
                        AvailabilityState = SensorAvailabilityState.Available,
                        Quality = SensorQuality.Good
                    }
                ]
            });
        var telResp = await anonClient.SendAsync(telReq);
        Assert.Equal(HttpStatusCode.OK, telResp.StatusCode);

        // Enviar inventário inicial -> aprovar -> enviar alteração de hardware para gerar InventoryChange no Device A
        var inv1Req = ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/inventory",
            agentA.DeviceId,
            agentA.AgentToken,
            new InventorySnapshotRequest
            {
                DeviceId = agentA.DeviceId,
                SnapshotId = Guid.NewGuid(),
                Hostname = "WS-EMPRESA-A-01",
                HardwareComponents =
                [
                    new HardwareComponentDto
                    {
                        Category = HardwareComponentCategory.MemoryModule,
                        ComponentKey = "ram-a1",
                        Name = "Kingston 16GB",
                        Manufacturer = "Kingston",
                        Model = "KVR16",
                        SerialNumber = "SER-A-001",
                        SlotOrLocation = "DIMM_A1",
                        CapacityBytes = 16L * 1024 * 1024 * 1024
                    }
                ]
            });
        var inv1Resp = await anonClient.SendAsync(inv1Req);
        Assert.Equal(HttpStatusCode.OK, inv1Resp.StatusCode);

        var approveInitResp = await adminClient.PostAsJsonAsync(
            $"/api/v1/inventory/devices/{agentA.DeviceId}/approve-initial",
            new ApproveInitialInventoryRequest { Notes = "Baseline Empresa A" },
            ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Created, approveInitResp.StatusCode);

        var inv2Req = ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/inventory",
            agentA.DeviceId,
            agentA.AgentToken,
            new InventorySnapshotRequest
            {
                DeviceId = agentA.DeviceId,
                SnapshotId = Guid.NewGuid(),
                Hostname = "WS-EMPRESA-A-01",
                HardwareComponents =
                [
                    new HardwareComponentDto
                    {
                        Category = HardwareComponentCategory.MemoryModule,
                        ComponentKey = "ram-a1",
                        Name = "Kingston 32GB",
                        Manufacturer = "Kingston",
                        Model = "KVR32",
                        SerialNumber = "SER-A-999",
                        SlotOrLocation = "DIMM_A1",
                        CapacityBytes = 32L * 1024 * 1024 * 1024
                    }
                ]
            });
        var inv2Resp = await anonClient.SendAsync(inv2Req);
        Assert.Equal(HttpStatusCode.OK, inv2Resp.StatusCode);

        // 5. Login como Usuário da Empresa A -> deve enxergar dispositivo, sensores e alterações da Empresa A
        using var userAClient = factory.CreateClient();
        var authA = await ApiTestHelpers.LoginAsync(userAClient, "user.a@companya.test", "CompanyAPass!2026");
        userAClient.SetBearerToken(authA.AccessToken);

        var detailA = await userAClient.GetAsync($"/api/v1/devices/{agentA.DeviceId}");
        Assert.Equal(HttpStatusCode.OK, detailA.StatusCode);

        // 6. Login como Usuário da Empresa B -> NÃO deve enxergar nem acessar equipamento, sensores ou alterações da Empresa A
        using var userBClient = factory.CreateClient();
        var authB = await ApiTestHelpers.LoginAsync(userBClient, "user.b@companyb.test", "CompanyBPass!2026");
        userBClient.SetBearerToken(authB.AccessToken);

        // 6a. Listagem de equipamentos não deve conter Device A
        var listDevicesBResp = await userBClient.GetAsync("/api/v1/devices");
        Assert.Equal(HttpStatusCode.OK, listDevicesBResp.StatusCode);
        using (var doc = JsonDocument.Parse(await listDevicesBResp.Content.ReadAsStringAsync()))
        {
            var items = doc.RootElement.GetProperty("items");
            Assert.Equal(0, items.GetArrayLength());
        }

        // 6b. Detalhe direto do Device A deve retornar 404 NotFound ou 403 Forbidden
        var detailBResp = await userBClient.GetAsync($"/api/v1/devices/{agentA.DeviceId}");
        Assert.True(
            detailBResp.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Forbidden,
            $"Esperado 404/403 para acesso cross-company ao dispositivo, obtido {(int)detailBResp.StatusCode}.");

        // 6c. Sensores da Empresa A não devem aparecer para Usuário B
        var sensorsTreeBResp = await userBClient.GetAsync("/api/v1/sensors/tree");
        Assert.Equal(HttpStatusCode.OK, sensorsTreeBResp.StatusCode);
        using (var doc = JsonDocument.Parse(await sensorsTreeBResp.Content.ReadAsStringAsync()))
        {
            Assert.Equal(0, doc.RootElement.GetArrayLength());
        }

        // 6d. Alterações de hardware da Empresa A não devem aparecer para Usuário B
        var changesBResp = await userBClient.GetAsync("/api/v1/changes");
        Assert.Equal(HttpStatusCode.OK, changesBResp.StatusCode);
        using (var doc = JsonDocument.Parse(await changesBResp.Content.ReadAsStringAsync()))
        {
            Assert.Equal(0, doc.RootElement.GetArrayLength());
        }
    }

    [Fact]
    public async Task EnrollmentToken_InvalidOrAlreadyConsumed_IsRejectedWith401()
    {
        using var factory = new InfraWatchApiFactory();
        using var adminClient = factory.CreateClient();
        using var anonClient = factory.CreateClient();

        var admin = await ApiTestHelpers.BootstrapAdminAsync(adminClient);
        adminClient.SetBearerToken(admin.AccessToken);

        var companyId = await ApiTestHelpers.CreateCompanyAsync(adminClient, "Empresa Token");

        // 1. Token inválido -> 401
        var invalidResp = await anonClient.PostAsJsonAsync("/api/v1/agents/enroll", new AgentEnrollRequest
        {
            EnrollmentToken = "iw_enr_invalid_token_000000000000000000",
            Hostname = "HOST-INVALID",
            MachineFingerprint = "fp-invalid-01",
            OperatingSystem = "Windows 11"
        }, ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Unauthorized, invalidResp.StatusCode);

        // 2. Token com MaxUses = 1 -> primeiro uso OK, segundo uso rejeitado com 401
        var singleUseToken = await ApiTestHelpers.CreateEnrollmentTokenAsync(adminClient, companyId, maxUses: 1);
        var firstEnroll = await ApiTestHelpers.EnrollAgentAsync(anonClient, singleUseToken.PlainToken, "HOST-FIRST-01");
        Assert.NotEqual(Guid.Empty, firstEnroll.DeviceId);

        var reuseResp = await anonClient.PostAsJsonAsync("/api/v1/agents/enroll", new AgentEnrollRequest
        {
            EnrollmentToken = singleUseToken.PlainToken,
            Hostname = "HOST-SECOND-02",
            MachineFingerprint = "fp-second-02",
            OperatingSystem = "Windows 11"
        }, ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Unauthorized, reuseResp.StatusCode);
    }

    [Fact]
    public async Task AgentAuth_InvalidOrRevokedCredentialRejected_AndDuplicateBatchIdDeduplicated()
    {
        using var factory = new InfraWatchApiFactory();
        using var adminClient = factory.CreateClient();
        using var anonClient = factory.CreateClient();

        var admin = await ApiTestHelpers.BootstrapAdminAsync(adminClient);
        adminClient.SetBearerToken(admin.AccessToken);

        var companyId = await ApiTestHelpers.CreateCompanyAsync(adminClient, "Empresa Agente Auth");
        var token = await ApiTestHelpers.CreateEnrollmentTokenAsync(adminClient, companyId, maxUses: 2);
        var agent = await ApiTestHelpers.EnrollAgentAsync(anonClient, token.PlainToken, "SRV-AUTH-01");

        // 1. Credencial inválida -> 401
        var badCredReq = ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/heartbeat",
            agent.DeviceId,
            "iw_agt_wrong_credential_12345",
            new AgentHeartbeatRequest { DeviceId = agent.DeviceId, AgentVersion = "1.0.0", UptimeSeconds = 100 });
        var badCredResp = await anonClient.SendAsync(badCredReq);
        Assert.Equal(HttpStatusCode.Unauthorized, badCredResp.StatusCode);

        // 2. Idempotência / proteção contra replay via BatchId duplicado
        var batchId = Guid.NewGuid();
        var batchPayload = new TelemetryBatchRequest
        {
            DeviceId = agent.DeviceId,
            BatchId = batchId,
            Descriptors =
            [
                new SensorDescriptorDto
                {
                    SensorKey = "cpu.load.total",
                    Name = "CPU Total Load",
                    Category = SensorCategory.Cpu,
                    SensorType = SensorType.Load,
                    Unit = "%"
                }
            ],
            Readings =
            [
                new SensorReadingDto
                {
                    SensorKey = "cpu.load.total",
                    NumericValue = 42.0,
                    AvailabilityState = SensorAvailabilityState.Available,
                    Quality = SensorQuality.Good
                }
            ]
        };

        var firstBatchResp = await anonClient.SendAsync(
            ApiTestHelpers.CreateAgentRequest(HttpMethod.Post, "/api/v1/agents/telemetry", agent.DeviceId, agent.AgentToken, batchPayload));
        Assert.Equal(HttpStatusCode.OK, firstBatchResp.StatusCode);
        using (var doc1 = JsonDocument.Parse(await firstBatchResp.Content.ReadAsStringAsync()))
        {
            Assert.True(doc1.RootElement.GetProperty("accepted").GetBoolean());
            Assert.Equal(1, doc1.RootElement.GetProperty("readingsIngested").GetInt32());
        }

        // Reenvio do mesmo BatchId -> deduplicated = true
        var replayBatchResp = await anonClient.SendAsync(
            ApiTestHelpers.CreateAgentRequest(HttpMethod.Post, "/api/v1/agents/telemetry", agent.DeviceId, agent.AgentToken, batchPayload));
        Assert.Equal(HttpStatusCode.OK, replayBatchResp.StatusCode);
        using (var doc2 = JsonDocument.Parse(await replayBatchResp.Content.ReadAsStringAsync()))
        {
            Assert.True(doc2.RootElement.GetProperty("accepted").GetBoolean());
            Assert.True(doc2.RootElement.GetProperty("deduplicated").GetBoolean());
        }

        // Verificar que existe apenas 1 leitura gravada para o sensor
        var sensorsResp = await adminClient.GetAsync($"/api/v1/devices/{agent.DeviceId}/sensors");
        Assert.Equal(HttpStatusCode.OK, sensorsResp.StatusCode);
        Guid sensorId;
        using (var sdoc = JsonDocument.Parse(await sensorsResp.Content.ReadAsStringAsync()))
        {
            sensorId = sdoc.RootElement[0].GetProperty("id").GetGuid();
        }

        var readingsResp = await adminClient.GetAsync($"/api/v1/sensors/{sensorId}/readings?period=24h");
        Assert.Equal(HttpStatusCode.OK, readingsResp.StatusCode);
        using (var rdoc = JsonDocument.Parse(await readingsResp.Content.ReadAsStringAsync()))
        {
            Assert.Equal(1, rdoc.RootElement.GetArrayLength());
        }

        // 3. Revogar credencial do agente -> próximo heartbeat deve retornar 401
        var revokeResp = await adminClient.PostAsJsonAsync(
            $"/api/v1/devices/{agent.DeviceId}/revoke-agent",
            new AlertActionRequest("Teste de revogação QA"),
            ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.OK, revokeResp.StatusCode);

        var afterRevokeReq = ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/heartbeat",
            agent.DeviceId,
            agent.AgentToken,
            new AgentHeartbeatRequest { DeviceId = agent.DeviceId, AgentVersion = "1.0.0", UptimeSeconds = 200 });
        var afterRevokeResp = await anonClient.SendAsync(afterRevokeReq);
        Assert.Equal(HttpStatusCode.Unauthorized, afterRevokeResp.StatusCode);
    }
}
