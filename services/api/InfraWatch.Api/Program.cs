using System.Text;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using InfraWatch.Api;
using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Hubs;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddInfraWatchCore(builder.Configuration, builder.Environment);
builder.Services.AddRequestDecompression();

builder.Services.AddControllers()
    .AddJsonOptions(opts =>
    {
        opts.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
        opts.JsonSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles;
    });

builder.Services.AddSignalR(opt =>
    {
        opt.MaximumReceiveMessageSize = 10 * 1024 * 1024;
    })
    .AddJsonProtocol(opts =>
    {
        opts.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter());
    });

// JWT Authentication
var jwtOpts = builder.Configuration.GetSection(JwtOptions.SectionName).Get<JwtOptions>() ?? new JwtOptions();
byte[] signingKeyBytes;
if (!string.IsNullOrWhiteSpace(jwtOpts.Secret) && jwtOpts.Secret.Length >= 32)
{
    signingKeyBytes = Encoding.UTF8.GetBytes(jwtOpts.Secret);
}
else if (builder.Environment.IsDevelopment())
{
    signingKeyBytes = AuthService.GetDevEphemeralKeyBytes();
}
else
{
    throw new InvalidOperationException("Jwt:Secret deve estar configurado com no mínimo 32 caracteres em produção.");
}

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = jwtOpts.Issuer,
            ValidAudience = jwtOpts.Audience,
            IssuerSigningKey = new SymmetricSecurityKey(signingKeyBytes),
            ClockSkew = TimeSpan.FromSeconds(30)
        };

        // Permite passagem do JWT via query string para conexões WebSocket do SignalR
        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = ctx =>
            {
                var accessToken = ctx.Request.Query["access_token"];
                var path = ctx.HttpContext.Request.Path;
                if (!string.IsNullOrEmpty(accessToken) && path.StartsWithSegments("/hubs"))
                {
                    ctx.Token = accessToken;
                }
                return Task.CompletedTask;
            }
        };
    });

builder.Services.AddAuthorization();

// CORS configurável
var allowedOriginsRaw = builder.Configuration["Cors:AllowedOrigins"] ?? "http://localhost:5173,http://localhost:8080";
var allowedOrigins = allowedOriginsRaw
    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

builder.Services.AddCors(options =>
{
    options.AddPolicy("InfraWatchCors", policy =>
    {
        policy.WithOrigins(allowedOrigins)
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials();
    });
});

// Rate Limiting nativo do ASP.NET Core 8
var rateOpts = builder.Configuration.GetSection(RateLimitingOptions.SectionName).Get<RateLimitingOptions>() ?? new RateLimitingOptions();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = Math.Max(600, rateOpts.PermitLimitPerMinute),
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 50
            }));

    options.AddFixedWindowLimiter("AuthPolicy", opt =>
    {
        opt.PermitLimit = Math.Max(5, rateOpts.AuthPermitLimitPerMinute);
        opt.Window = TimeSpan.FromMinutes(1);
        opt.QueueLimit = 2;
    });

    options.AddFixedWindowLimiter("AgentPolicy", opt =>
    {
        opt.PermitLimit = Math.Max(1200, rateOpts.AgentPermitLimitPerMinute);
        opt.Window = TimeSpan.FromMinutes(1);
        opt.QueueLimit = 100;
    });
});

// Swagger / OpenAPI
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "InfraWatch Enterprise API",
        Version = "v1",
        Description = "API REST & SignalR para Monitoramento, Inventário de Hardware/Software e Governança Patrimonial."
    });

    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Informe o token JWT no formato: Bearer {seu_token}"
    });

    c.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme
            {
                Reference = new OpenApiReference { Type = ReferenceType.SecurityScheme, Id = "Bearer" }
            },
            Array.Empty<string>()
        }
    });
});

builder.Services.AddHealthChecks();

var app = builder.Build();

// Inicialização do banco de dados e seed de Roles/Permissions
if (builder.Configuration.GetValue("Database:AutoInitialize", true))
{
    await DbInitializer.InitializeAsync(app.Services);
}

app.UseForwardedHeaders(new Microsoft.AspNetCore.Builder.ForwardedHeadersOptions
{
    ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor
        | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto
});
app.UseMiddleware<CorrelationIdMiddleware>();
app.UseMiddleware<GlobalExceptionMiddleware>();
app.UseMiddleware<SecurityHeadersMiddleware>();

if (builder.Configuration.GetValue("Swagger:Enabled", app.Environment.IsDevelopment()))
{
    app.UseSwagger();
    app.UseSwaggerUI(c =>
    {
        c.SwaggerEndpoint("/swagger/v1/swagger.json", "InfraWatch Enterprise API v1");
        c.RoutePrefix = "swagger";
    });
}

app.UseCors("InfraWatchCors");
app.UseRequestDecompression();
app.UseRateLimiter();
app.UseAuthentication();
app.UseMiddleware<TenantContextMiddleware>();
app.UseAuthorization();

app.MapControllers();
app.MapHub<TelemetryHub>("/hubs/telemetry");
app.MapHub<RemoteAccessHub>("/hubs/remote");

// Health checks obrigatórios
app.MapGet("/health/live", () => Results.Ok(new { status = "Live", timestampUtc = DateTimeOffset.UtcNow }))
    .AllowAnonymous();

app.MapGet("/health/ready", async (InfraWatchDbContext db, ITenantContext tenantContext, CancellationToken ct) =>
{
    using (tenantContext.BeginBypassScope())
    {
        var canConnect = await db.Database.CanConnectAsync(ct);
        return canConnect
            ? Results.Ok(new { status = "Ready", database = db.Database.ProviderName, timestampUtc = DateTimeOffset.UtcNow })
            : Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
    }
}).AllowAnonymous();

app.Run();
