using InfraWatch.Api.Controllers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;

namespace InfraWatch.IntegrationTests.TestInfrastructure;

public sealed class InfraWatchApiFactory : WebApplicationFactory<AuthController>
{
    private readonly string _dbPath;

    public InfraWatchApiFactory()
    {
        _dbPath = Path.Combine(Path.GetTempPath(), $"infrawatch-it-{Guid.NewGuid():N}.db");
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");

        builder.UseSetting("Database:Provider", "Sqlite");
        builder.UseSetting("Database:AutoInitialize", "true");
        builder.UseSetting("ConnectionStrings:DefaultConnection", $"Data Source={_dbPath};Pooling=false");
        builder.UseSetting("Jwt:Secret", "InfraWatchIntegrationTestsSuperSecretKey_2026_Min32Chars!");
        builder.UseSetting("Jwt:Issuer", "InfraWatch.Enterprise");
        builder.UseSetting("Jwt:Audience", "InfraWatch.Clients");
        builder.UseSetting("RateLimiting:PermitLimitPerMinute", "10000");
        builder.UseSetting("RateLimiting:AuthPermitLimitPerMinute", "1000");
        builder.UseSetting("RateLimiting:AgentPermitLimitPerMinute", "10000");
        builder.UseSetting("ChangeDetection:RequiredConfirmations", "1");
        builder.UseSetting("ChangeDetection:IgnoreRemovableUsb", "true");
        builder.UseSetting("ChangeDetection:IgnoreVirtualAdapters", "true");
        builder.UseSetting("Swagger:Enabled", "false");
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);

        if (disposing)
        {
            TryDeleteFile(_dbPath);
            TryDeleteFile(_dbPath + "-wal");
            TryDeleteFile(_dbPath + "-shm");
        }
    }

    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path))
                File.Delete(path);
        }
        catch
        {
            // Ignora erro de limpeza de arquivo temporário ao encerrar o host de teste
        }
    }
}
