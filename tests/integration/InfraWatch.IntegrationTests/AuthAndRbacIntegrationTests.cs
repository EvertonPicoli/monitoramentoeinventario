using System.Net;
using System.Net.Http.Json;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.IntegrationTests.TestInfrastructure;
using Xunit;

namespace InfraWatch.IntegrationTests;

public sealed class AuthAndRbacIntegrationTests
{
    [Fact]
    public async Task Auth_Lifecycle_Bootstrap_SecondBootstrapRejected_LoginValidAndInvalid_UnauthorizedWithoutToken()
    {
        using var factory = new InfraWatchApiFactory();
        using var client = factory.CreateClient();

        // 1. Sem token em rota protegida -> 401
        var unauthResp = await client.GetAsync("/api/v1/devices");
        Assert.Equal(HttpStatusCode.Unauthorized, unauthResp.StatusCode);

        // 2. GET /api/v1/auth/status antes do bootstrap
        var statusBeforeResp = await client.GetAsync("/api/v1/auth/status");
        Assert.Equal(HttpStatusCode.OK, statusBeforeResp.StatusCode);
        var statusBefore = await statusBeforeResp.Content.ReadFromJsonAsync<AuthStatusResponse>(ApiTestHelpers.JsonOptions);
        Assert.NotNull(statusBefore);
        Assert.False(statusBefore.HasAdminUser);
        Assert.True(statusBefore.MfaSupported);

        // 3. POST /api/v1/auth/bootstrap-admin -> 201 Created com JWT
        var bootstrapResp = await client.PostAsJsonAsync("/api/v1/auth/bootstrap-admin", new BootstrapAdminRequest
        {
            OrganizationName = "InfraWatch QA Org",
            FullName = "Admin Principal",
            Email = "admin@qa.infrawatch.local",
            Password = "SuperStrongPassword!2026"
        }, ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Created, bootstrapResp.StatusCode);

        var bootstrapToken = await bootstrapResp.Content.ReadFromJsonAsync<AuthTokenResponse>(ApiTestHelpers.JsonOptions);
        Assert.NotNull(bootstrapToken);
        Assert.False(string.IsNullOrWhiteSpace(bootstrapToken.AccessToken));
        Assert.NotNull(bootstrapToken.User);
        Assert.True(bootstrapToken.User.IsSuperAdmin);

        // 4. GET /api/v1/auth/status após bootstrap -> HasAdminUser = true
        var statusAfter = await client.GetFromJsonAsync<AuthStatusResponse>("/api/v1/auth/status", ApiTestHelpers.JsonOptions);
        Assert.NotNull(statusAfter);
        Assert.True(statusAfter.HasAdminUser);

        // 5. Segundo bootstrap deve ser rejeitado (409 Conflict)
        var secondBootstrapResp = await client.PostAsJsonAsync("/api/v1/auth/bootstrap-admin", new BootstrapAdminRequest
        {
            OrganizationName = "Outra Org",
            FullName = "Outro Admin",
            Email = "outro@qa.infrawatch.local",
            Password = "AnotherStrongPassword!2026"
        }, ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Conflict, secondBootstrapResp.StatusCode);

        // 6. Login inválido -> 401 Unauthorized
        var invalidLoginResp = await client.PostAsJsonAsync("/api/v1/auth/login", new LoginRequest
        {
            Email = "admin@qa.infrawatch.local",
            Password = "WrongPassword#123"
        }, ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Unauthorized, invalidLoginResp.StatusCode);

        // 7. Login válido -> 200 OK e acesso a /api/v1/auth/me
        var validLoginResp = await client.PostAsJsonAsync("/api/v1/auth/login", new LoginRequest
        {
            Email = "admin@qa.infrawatch.local",
            Password = "SuperStrongPassword!2026"
        }, ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.OK, validLoginResp.StatusCode);
        var loginData = await validLoginResp.Content.ReadFromJsonAsync<AuthTokenResponse>(ApiTestHelpers.JsonOptions);
        Assert.NotNull(loginData);
        Assert.False(string.IsNullOrWhiteSpace(loginData.AccessToken));

        client.SetBearerToken(loginData.AccessToken);
        var meResp = await client.GetAsync("/api/v1/auth/me");
        Assert.Equal(HttpStatusCode.OK, meResp.StatusCode);
        var me = await meResp.Content.ReadFromJsonAsync<UserProfileDto>(ApiTestHelpers.JsonOptions);
        Assert.NotNull(me);
        Assert.Equal("admin@qa.infrawatch.local", me.Email);
    }

    [Fact]
    public async Task Rbac_ViewerUser_CanReadDevices_CannotManageCompanies()
    {
        using var factory = new InfraWatchApiFactory();
        using var adminClient = factory.CreateClient();

        var admin = await ApiTestHelpers.BootstrapAdminAsync(adminClient);
        adminClient.SetBearerToken(admin.AccessToken);

        var companyId = await ApiTestHelpers.CreateCompanyAsync(adminClient, "Empresa RBAC");
        await ApiTestHelpers.CreateUserAsync(
            adminClient,
            companyId,
            "Leitor QA",
            "viewer@qa.infrawatch.local",
            "ViewerStrongPass!2026",
            RoleCodes.Viewer);

        using var viewerClient = factory.CreateClient();
        var viewerAuth = await ApiTestHelpers.LoginAsync(viewerClient, "viewer@qa.infrawatch.local", "ViewerStrongPass!2026");
        viewerClient.SetBearerToken(viewerAuth.AccessToken);

        // Pode ler equipamentos
        var readDevicesResp = await viewerClient.GetAsync("/api/v1/devices");
        Assert.Equal(HttpStatusCode.OK, readDevicesResp.StatusCode);

        // Não pode criar empresa (403 Forbidden)
        var createCompanyResp = await viewerClient.PostAsJsonAsync("/api/v1/companies", new CreateCompanyRequest
        {
            Name = "Empresa Nao Autorizada"
        }, ApiTestHelpers.JsonOptions);
        Assert.Equal(HttpStatusCode.Forbidden, createCompanyResp.StatusCode);
    }
}
