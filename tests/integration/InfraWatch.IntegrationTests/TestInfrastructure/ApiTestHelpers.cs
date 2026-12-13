using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using InfraWatch.Api.Dtos;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.IntegrationTests.TestInfrastructure;

public static class ApiTestHelpers
{
    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter() }
    };

    public static void SetBearerToken(this HttpClient client, string token)
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
    }

    public static void ClearAuth(this HttpClient client)
    {
        client.DefaultRequestHeaders.Authorization = null;
        client.DefaultRequestHeaders.Remove("X-Agent-Id");
        client.DefaultRequestHeaders.Remove("X-Agent-Credential");
    }

    public static HttpRequestMessage CreateAgentRequest(HttpMethod method, string url, Guid deviceId, string agentToken, object? body = null)
    {
        var req = new HttpRequestMessage(method, url);
        req.Headers.Add("X-Agent-Id", deviceId.ToString());
        req.Headers.Add("X-Agent-Credential", agentToken);
        if (body is not null)
        {
            req.Content = JsonContent.Create(body, options: JsonOptions);
        }
        return req;
    }

    public static async Task<AuthTokenResponse> BootstrapAdminAsync(
        HttpClient client,
        string orgName = "Innova Enterprise",
        string fullName = "Administrador Geral",
        string email = "admin@infrawatch.test",
        string password = "AdminStrongPassword#2026")
    {
        var resp = await client.PostAsJsonAsync("/api/v1/auth/bootstrap-admin", new BootstrapAdminRequest
        {
            OrganizationName = orgName,
            FullName = fullName,
            Email = email,
            Password = password
        }, JsonOptions);

        resp.EnsureSuccessStatusCode();
        var result = await resp.Content.ReadFromJsonAsync<AuthTokenResponse>(JsonOptions);
        return result ?? throw new InvalidOperationException("Bootstrap retornou corpo nulo.");
    }

    public static async Task<AuthTokenResponse> LoginAsync(HttpClient client, string email, string password)
    {
        var resp = await client.PostAsJsonAsync("/api/v1/auth/login", new LoginRequest
        {
            Email = email,
            Password = password
        }, JsonOptions);

        resp.EnsureSuccessStatusCode();
        var result = await resp.Content.ReadFromJsonAsync<AuthTokenResponse>(JsonOptions);
        return result ?? throw new InvalidOperationException("Login retornou corpo nulo.");
    }

    public static async Task<Guid> CreateCompanyAsync(HttpClient adminClient, string name)
    {
        var resp = await adminClient.PostAsJsonAsync("/api/v1/companies", new CreateCompanyRequest
        {
            Name = name,
            LegalName = $"{name} Ltda",
            ContactEmail = $"contato@{name.ToLowerInvariant().Replace(" ", "")}.test"
        }, JsonOptions);

        resp.EnsureSuccessStatusCode();
        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("id").GetGuid();
    }

    public static async Task<Guid> CreateUserAsync(
        HttpClient adminClient,
        Guid? companyId,
        string fullName,
        string email,
        string password,
        string roleCode)
    {
        var resp = await adminClient.PostAsJsonAsync("/api/v1/users", new CreateUserRequest
        {
            CompanyId = companyId,
            FullName = fullName,
            Email = email,
            Password = password,
            RoleCode = roleCode
        }, JsonOptions);

        resp.EnsureSuccessStatusCode();
        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("id").GetGuid();
    }

    public static async Task<EnrollmentTokenCreatedResponse> CreateEnrollmentTokenAsync(
        HttpClient adminClient,
        Guid companyId,
        int maxUses = 5,
        string? description = null)
    {
        var resp = await adminClient.PostAsJsonAsync($"/api/v1/companies/{companyId}/enrollment-tokens",
            new CreateEnrollmentTokenRequest
            {
                Description = description ?? "Token de teste de integração",
                DefaultProfile = MonitoringProfile.Standard,
                MaxUses = maxUses,
                ExpiresInMinutes = 120
            }, JsonOptions);

        resp.EnsureSuccessStatusCode();
        var result = await resp.Content.ReadFromJsonAsync<EnrollmentTokenCreatedResponse>(JsonOptions);
        return result ?? throw new InvalidOperationException("Enrollment token retornou nulo.");
    }

    public static async Task<AgentEnrollResponse> EnrollAgentAsync(
        HttpClient anonymousClient,
        string enrollmentToken,
        string hostname,
        string? machineFingerprint = null,
        bool isServer = false)
    {
        var resp = await anonymousClient.PostAsJsonAsync("/api/v1/agents/enroll", new AgentEnrollRequest
        {
            EnrollmentToken = enrollmentToken,
            Hostname = hostname,
            Fqdn = $"{hostname.ToLowerInvariant()}.corp.local",
            DomainOrWorkgroup = "CORP",
            MachineFingerprint = machineFingerprint ?? $"fp-{Guid.NewGuid():N}",
            BiosUuid = Guid.NewGuid().ToString(),
            SerialNumber = $"SN-{Guid.NewGuid():N}"[..14],
            OperatingSystem = isServer ? "Windows Server 2022" : "Windows 11 Pro",
            OsVersion = "10.0.22631",
            OsBuild = "22631",
            Architecture = "x64",
            IsServer = isServer,
            AgentVersion = "1.0.0",
            PrimaryIpAddress = "10.10.0.50",
            PrimaryMacAddress = "AA:BB:CC:DD:EE:01"
        }, JsonOptions);

        if (resp.StatusCode != HttpStatusCode.OK)
        {
            var err = await resp.Content.ReadAsStringAsync();
            throw new InvalidOperationException($"Falha no enrollment ({(int)resp.StatusCode}): {err}");
        }

        var result = await resp.Content.ReadFromJsonAsync<AgentEnrollResponse>(JsonOptions);
        return result ?? throw new InvalidOperationException("Enroll retornou nulo.");
    }
}
