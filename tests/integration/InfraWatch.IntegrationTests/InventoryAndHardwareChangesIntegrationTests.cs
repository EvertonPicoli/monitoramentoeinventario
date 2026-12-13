using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using InfraWatch.Api.Dtos;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using InfraWatch.IntegrationTests.TestInfrastructure;
using Xunit;

namespace InfraWatch.IntegrationTests;

public sealed class InventoryAndHardwareChangesIntegrationTests
{
    private static HardwareComponentDto CpuComponent() => new()
    {
        Category = HardwareComponentCategory.Cpu,
        ComponentKey = "cpu-0",
        Name = "Intel Core i7-13700",
        Manufacturer = "Intel",
        Model = "Core i7-13700",
        SerialNumber = "CPU-SN-0001",
        SlotOrLocation = "LGA1700"
    };

    private static HardwareComponentDto RamSlotA2(string model, string serial, long capacityGb) => new()
    {
        Category = HardwareComponentCategory.MemoryModule,
        ComponentKey = "ram-slot-a2",
        Name = $"Kingston {capacityGb}GB DDR5",
        Manufacturer = "Kingston",
        Model = model,
        SerialNumber = serial,
        SlotOrLocation = "Slot A2",
        CapacityBytes = capacityGb * 1024L * 1024L * 1024L,
        SpeedMhz = 4800
    };

    private static HardwareComponentDto RamSlotB2() => new()
    {
        Category = HardwareComponentCategory.MemoryModule,
        ComponentKey = "ram-slot-b2",
        Name = "Kingston 16GB DDR5",
        Manufacturer = "Kingston",
        Model = "KVR48U40BS8-16",
        SerialNumber = "B2-FIXED-999",
        SlotOrLocation = "Slot B2",
        CapacityBytes = 16L * 1024 * 1024 * 1024,
        SpeedMhz = 4800
    };

    [Fact]
    public async Task InventoryGovernance_FullLifecycle_PartialSafe_RamReplacement_IdenticalSerialChange_ApprovalConcurrency_AndContestation()
    {
        using var factory = new InfraWatchApiFactory();
        using var adminClient = factory.CreateClient();
        using var anonClient = factory.CreateClient();

        var admin = await ApiTestHelpers.BootstrapAdminAsync(adminClient);
        adminClient.SetBearerToken(admin.AccessToken);

        var companyId = await ApiTestHelpers.CreateCompanyAsync(adminClient, "Empresa Patrimonio");
        var token = await ApiTestHelpers.CreateEnrollmentTokenAsync(adminClient, companyId);
        var agent = await ApiTestHelpers.EnrollAgentAsync(anonClient, token.PlainToken, "WS-PATRIMONIO-01");

        // 1. Envio de inventário inicial
        var initialComponents = new[]
        {
            CpuComponent(),
            RamSlotA2("KVR48U40BS8-16", "ABC123", 16),
            RamSlotB2()
        };

        var snap1Resp = await anonClient.SendAsync(ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/inventory",
            agent.DeviceId,
            agent.AgentToken,
            new InventorySnapshotRequest
            {
                DeviceId = agent.DeviceId,
                SnapshotId = Guid.NewGuid(),
                CollectionReason = "initial",
                Hostname = "WS-PATRIMONIO-01",
                HardwareComponents = initialComponents
            }));
        Assert.Equal(HttpStatusCode.OK, snap1Resp.StatusCode);

        // 2. Aprovação do inventário oficial inicial (versão 1)
        var approveInitResp = await adminClient.PostAsJsonAsync(
            $"/api/v1/inventory/devices/{agent.DeviceId}/approve-initial",
            new ApproveInitialInventoryRequest { Notes = "Inventário inicial conferido fisicamente." },
            ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Created, approveInitResp.StatusCode);

        // 3. Coleta parcial (CollectionReason = "partial" -> IsPartial = true) faltando um módulo de RAM -> NÃO deve gerar remoção falsa!
        var partialResp = await anonClient.SendAsync(ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/inventory",
            agent.DeviceId,
            agent.AgentToken,
            new InventorySnapshotRequest
            {
                DeviceId = agent.DeviceId,
                SnapshotId = Guid.NewGuid(),
                CollectionReason = "partial",
                Hostname = "WS-PATRIMONIO-01",
                HardwareComponents =
                [
                    CpuComponent(),
                    RamSlotA2("KVR48U40BS8-16", "ABC123", 16)
                    // RamSlotB2 omitido intencionalmente na coleta parcial
                ]
            }));
        Assert.Equal(HttpStatusCode.OK, partialResp.StatusCode);
        using (var doc = JsonDocument.Parse(await partialResp.Content.ReadAsStringAsync()))
        {
            Assert.False(doc.RootElement.GetProperty("hardwareChangeDetected").GetBoolean());
        }

        // 4. Substituição de memória: Kingston 16 GB Serial ABC123 Slot A2 -> Kingston 32 GB Serial XYZ456 Slot A2
        var swapRamResp = await anonClient.SendAsync(ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/inventory",
            agent.DeviceId,
            agent.AgentToken,
            new InventorySnapshotRequest
            {
                DeviceId = agent.DeviceId,
                SnapshotId = Guid.NewGuid(),
                CollectionReason = "scheduled",
                Hostname = "WS-PATRIMONIO-01",
                HardwareComponents =
                [
                    CpuComponent(),
                    RamSlotA2("KVR48U40BD8-32", "XYZ456", 32),
                    RamSlotB2()
                ]
            }));
        Assert.Equal(HttpStatusCode.OK, swapRamResp.StatusCode);

        Guid firstChangeId;
        using (var doc = JsonDocument.Parse(await swapRamResp.Content.ReadAsStringAsync()))
        {
            Assert.True(doc.RootElement.GetProperty("hardwareChangeDetected").GetBoolean());
            firstChangeId = doc.RootElement.GetProperty("changeId").GetGuid();
        }

        // 5a. Tentativa de aprovação sem justificativa/responsável válidos -> 400 Bad Request
        var invalidApproveResp = await adminClient.PostAsJsonAsync(
            $"/api/v1/changes/{firstChangeId}/approve",
            new ChangeDecisionRequest
            {
                Reason = HardwareChangeReason.Upgrade,
                Justification = "ok", // menor que MinLength(5)
                ResponsiblePerson = "",
                ExpectedVersion = 1
            },
            ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.BadRequest, invalidApproveResp.StatusCode);

        // 5b. Aprovação válida exigindo motivo/justificativa/responsável -> atualiza OfficialInventory para v2 e preserva v1
        var validApproveResp = await adminClient.PostAsJsonAsync(
            $"/api/v1/changes/{firstChangeId}/approve",
            new ChangeDecisionRequest
            {
                Reason = HardwareChangeReason.Upgrade,
                Justification = "Upgrade autorizado de memória RAM de 16 GB para 32 GB no Slot A2 (chamado #4421).",
                ResponsiblePerson = "Carlos Técnico TI",
                ExpectedVersion = 1
            },
            ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.OK, validApproveResp.StatusCode);

        // Verificar que OfficialInventory foi atualizado para v2 e OfficialInventoryVersion preserva v1 e v2
        var officialResp = await adminClient.GetAsync($"/api/v1/inventory/devices/{agent.DeviceId}/official");
        Assert.Equal(HttpStatusCode.OK, officialResp.StatusCode);
        using (var doc = JsonDocument.Parse(await officialResp.Content.ReadAsStringAsync()))
        {
            Assert.Equal(2, doc.RootElement.GetProperty("official").GetProperty("currentVersion").GetInt32());
        }

        var versionsResp = await adminClient.GetAsync($"/api/v1/inventory/devices/{agent.DeviceId}/versions");
        Assert.Equal(HttpStatusCode.OK, versionsResp.StatusCode);
        using (var doc = JsonDocument.Parse(await versionsResp.Content.ReadAsStringAsync()))
        {
            var versions = doc.RootElement.EnumerateArray().ToList();
            Assert.Equal(2, versions.Count);
            Assert.Contains(versions, v => v.GetProperty("versionNumber").GetInt32() == 1 && v.GetProperty("componentsJson").GetString()!.Contains("ABC123"));
            Assert.Contains(versions, v => v.GetProperty("versionNumber").GetInt32() == 2 && v.GetProperty("componentsJson").GetString()!.Contains("XYZ456"));
        }

        // 6. Concorrência otimista: aprovação duplicada / versão desatualizada -> 409 Conflict
        var staleApproveResp = await adminClient.PostAsJsonAsync(
            $"/api/v1/changes/{firstChangeId}/approve",
            new ChangeDecisionRequest
            {
                Reason = HardwareChangeReason.Upgrade,
                Justification = "Tentativa concorrente com versão desatualizada.",
                ResponsiblePerson = "Outro Analista",
                ExpectedVersion = 1
            },
            ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Conflict, staleApproveResp.StatusCode);

        // 7. Substituição por módulo idêntico (mesmo modelo e capacidade 32 GB) com serial diferente (XYZ456 -> IDENTICAL-999)
        var sameModelDiffSerialResp = await anonClient.SendAsync(ApiTestHelpers.CreateAgentRequest(
            HttpMethod.Post,
            "/api/v1/agents/inventory",
            agent.DeviceId,
            agent.AgentToken,
            new InventorySnapshotRequest
            {
                DeviceId = agent.DeviceId,
                SnapshotId = Guid.NewGuid(),
                CollectionReason = "scheduled",
                Hostname = "WS-PATRIMONIO-01",
                HardwareComponents =
                [
                    CpuComponent(),
                    RamSlotA2("KVR48U40BD8-32", "IDENTICAL-999", 32),
                    RamSlotB2()
                ]
            }));
        Assert.Equal(HttpStatusCode.OK, sameModelDiffSerialResp.StatusCode);

        Guid secondChangeId;
        using (var doc = JsonDocument.Parse(await sameModelDiffSerialResp.Content.ReadAsStringAsync()))
        {
            Assert.True(doc.RootElement.GetProperty("hardwareChangeDetected").GetBoolean());
            secondChangeId = doc.RootElement.GetProperty("changeId").GetGuid();
        }

        // 8. Contestação da alteração -> mantém divergência visível e NÃO altera OfficialInventory (continua v2)
        var contestResp = await adminClient.PostAsJsonAsync(
            $"/api/v1/changes/{secondChangeId}/contest",
            new ChangeDecisionRequest
            {
                Reason = HardwareChangeReason.UnauthorizedChange,
                Justification = "Troca de módulo sem chamado aberto; aguardando auditoria física.",
                ResponsiblePerson = "Auditoria Patrimonial",
                ExpectedVersion = 1
            },
            ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.OK, contestResp.StatusCode);

        var contestedListResp = await adminClient.GetAsync($"/api/v1/changes?deviceId={agent.DeviceId}&status=Contested");
        Assert.Equal(HttpStatusCode.OK, contestedListResp.StatusCode);
        using (var doc = JsonDocument.Parse(await contestedListResp.Content.ReadAsStringAsync()))
        {
            var contested = doc.RootElement.EnumerateArray().ToList();
            Assert.Single(contested);
            Assert.Equal(secondChangeId, contested[0].GetProperty("id").GetGuid());
            Assert.Equal("Contested", contested[0].GetProperty("status").GetString());
        }

        // OfficialInventory deve permanecer na versão 2 com serial XYZ456
        var officialAfterContestResp = await adminClient.GetAsync($"/api/v1/inventory/devices/{agent.DeviceId}/official");
        Assert.Equal(HttpStatusCode.OK, officialAfterContestResp.StatusCode);
        using (var doc = JsonDocument.Parse(await officialAfterContestResp.Content.ReadAsStringAsync()))
        {
            Assert.Equal(2, doc.RootElement.GetProperty("official").GetProperty("currentVersion").GetInt32());
            var rawJson = doc.RootElement.GetProperty("components").GetRawText();
            Assert.Contains("XYZ456", rawJson);
            Assert.DoesNotContain("IDENTICAL-999", rawJson);
        }
    }
}
