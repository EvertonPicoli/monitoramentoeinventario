using System.Net;
using System.Net.Mail;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InfraWatch.Api.Services;

public sealed class NotificationService(
    InfraWatchDbContext db,
    IOptions<SmtpOptions> smtpOptions,
    IOptions<WebhookOptions> webhookOptions,
    IHttpClientFactory httpClientFactory,
    ILogger<NotificationService> logger)
{
    private readonly SmtpOptions _smtp = smtpOptions.Value;
    private readonly WebhookOptions _webhook = webhookOptions.Value;

    public async Task EnqueueAlertNotificationsAsync(AlertInstance alert, CancellationToken ct = default)
    {
        var channels = await db.NotificationChannels
            .Where(c => c.TenantId == alert.TenantId && c.IsEnabled && alert.Severity >= c.MinimumSeverity)
            .ToListAsync(ct);

        var payload = JsonSerializer.Serialize(new
        {
            alert.Id,
            alert.DeviceId,
            alert.Title,
            alert.Message,
            Severity = alert.Severity.ToString(),
            alert.Category,
            alert.OpenedAtUtc
        });

        // Sempre registra notificação interna caso não haja canal configurado
        if (channels.Count == 0)
        {
            db.NotificationDeliveries.Add(new NotificationDelivery
            {
                TenantId = alert.TenantId,
                AlertInstanceId = alert.Id,
                ChannelType = "Internal",
                Target = "in-app",
                Subject = alert.Title,
                Payload = payload,
                Status = "Sent",
                Attempts = 1,
                SentAtUtc = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync(ct);
            return;
        }

        foreach (var ch in channels)
        {
            db.NotificationDeliveries.Add(new NotificationDelivery
            {
                TenantId = alert.TenantId,
                NotificationChannelId = ch.Id,
                AlertInstanceId = alert.Id,
                ChannelType = ch.ChannelType,
                Target = ch.Target ?? "in-app",
                Subject = alert.Title,
                Payload = payload,
                Status = string.Equals(ch.ChannelType, "Internal", StringComparison.OrdinalIgnoreCase) ? "Sent" : "Pending",
                Attempts = string.Equals(ch.ChannelType, "Internal", StringComparison.OrdinalIgnoreCase) ? 1 : 0,
                SentAtUtc = string.Equals(ch.ChannelType, "Internal", StringComparison.OrdinalIgnoreCase) ? DateTimeOffset.UtcNow : null
            });
        }

        await db.SaveChangesAsync(ct);
    }

    public async Task<int> ProcessPendingDeliveriesAsync(CancellationToken ct = default)
    {
        var pending = await db.NotificationDeliveries
            .Where(d => d.Status == "Pending" && d.Attempts < 3)
            .OrderBy(d => d.CreatedAtUtc)
            .Take(50)
            .ToListAsync(ct);

        var processed = 0;
        foreach (var delivery in pending)
        {
            delivery.Attempts += 1;
            try
            {
                if (string.Equals(delivery.ChannelType, "Webhook", StringComparison.OrdinalIgnoreCase))
                {
                    await SendWebhookWithSsrfProtectionAsync(delivery, ct);
                }
                else if (string.Equals(delivery.ChannelType, "Smtp", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(delivery.ChannelType, "Email", StringComparison.OrdinalIgnoreCase))
                {
                    await SendSmtpAsync(delivery, ct);
                }
                else
                {
                    delivery.Status = "Sent";
                    delivery.SentAtUtc = DateTimeOffset.UtcNow;
                }
                processed++;
            }
            catch (SsrfBlockedException ssrfEx)
            {
                delivery.Status = "Blocked";
                delivery.ErrorMessage = ssrfEx.Message;
                logger.LogWarning("Webhook bloqueado por proteção anti-SSRF: {Target} ({Reason})", delivery.Target, ssrfEx.Message);
            }
            catch (Exception ex)
            {
                delivery.ErrorMessage = ex.Message.Length > 480 ? ex.Message[..480] : ex.Message;
                if (delivery.Attempts >= 3)
                    delivery.Status = "Failed";
                logger.LogWarning(ex, "Falha ao enviar notificação {DeliveryId} via {ChannelType}", delivery.Id, delivery.ChannelType);
            }
        }

        if (pending.Count > 0)
            await db.SaveChangesAsync(ct);

        return processed;
    }

    private async Task SendWebhookWithSsrfProtectionAsync(NotificationDelivery delivery, CancellationToken ct)
    {
        if (!Uri.TryCreate(delivery.Target, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            throw new SsrfBlockedException("URL de webhook inválida ou esquema não suportado.");
        }

        if (!_webhook.AllowPrivateNetworks)
        {
            await ValidateHostNotPrivateAsync(uri.Host, ct);
        }

        var client = httpClientFactory.CreateClient("WebhookClient");
        client.Timeout = TimeSpan.FromSeconds(Math.Clamp(_webhook.TimeoutSeconds, 3, 30));

        using var content = new StringContent(delivery.Payload, Encoding.UTF8, "application/json");
        using var response = await client.PostAsync(uri, content, ct);
        response.EnsureSuccessStatusCode();

        delivery.Status = "Sent";
        delivery.SentAtUtc = DateTimeOffset.UtcNow;
        delivery.ErrorMessage = null;
    }

    private async Task SendSmtpAsync(NotificationDelivery delivery, CancellationToken ct)
    {
        if (!_smtp.Enabled || string.IsNullOrWhiteSpace(_smtp.Host))
        {
            delivery.Status = "Failed";
            delivery.ErrorMessage = "SMTP não habilitado ou host não configurado.";
            return;
        }

        using var mail = new MailMessage
        {
            From = new MailAddress(_smtp.FromAddress, _smtp.FromName),
            Subject = $"[InfraWatch] {delivery.Subject}",
            Body = delivery.Payload,
            IsBodyHtml = false
        };
        mail.To.Add(delivery.Target);

        using var client = new SmtpClient(_smtp.Host, _smtp.Port)
        {
            EnableSsl = _smtp.UseTls,
            DeliveryMethod = SmtpDeliveryMethod.Network
        };

        if (!string.IsNullOrWhiteSpace(_smtp.User))
            client.Credentials = new NetworkCredential(_smtp.User, _smtp.Password);

        await client.SendMailAsync(mail, ct);

        delivery.Status = "Sent";
        delivery.SentAtUtc = DateTimeOffset.UtcNow;
        delivery.ErrorMessage = null;
    }

    public static async Task ValidateHostNotPrivateAsync(string host, CancellationToken ct = default)
    {
        if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase) ||
            host.EndsWith(".local", StringComparison.OrdinalIgnoreCase) ||
            host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase))
        {
            throw new SsrfBlockedException($"Host '{host}' bloqueado pela política anti-SSRF.");
        }

        IPAddress[] addresses;
        if (IPAddress.TryParse(host, out var literalIp))
        {
            addresses = new[] { literalIp };
        }
        else
        {
            addresses = await Dns.GetHostAddressesAsync(host, ct);
        }

        foreach (var ip in addresses)
        {
            if (IsPrivateOrReservedIp(ip))
                throw new SsrfBlockedException($"Endereço IP '{ip}' pertence a rede privada/loopback/reservada (anti-SSRF).");
        }
    }

    private static bool IsPrivateOrReservedIp(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6)
            ip = ip.MapToIPv4();

        if (IPAddress.IsLoopback(ip) || ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any))
            return true;

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            return b[0] == 10 ||                                      // 10.0.0.0/8 (RFC1918)
                   (b[0] == 172 && b[1] >= 16 && b[1] <= 31) ||       // 172.16.0.0/12 (RFC1918)
                   (b[0] == 192 && b[1] == 168) ||                    // 192.168.0.0/16 (RFC1918)
                   (b[0] == 169 && b[1] == 254) ||                    // 169.254.0.0/16 (Link-local / Cloud metadata)
                   (b[0] == 100 && b[1] >= 64 && b[1] <= 127) ||      // 100.64.0.0/10 (CGNAT)
                   b[0] == 127 || b[0] == 0;
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            return ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast ||
                   (ip.GetAddressBytes()[0] & 0xfe) == 0xfc; // fc00::/7 Unique Local
        }

        return true;
    }

    public sealed class SsrfBlockedException(string message) : Exception(message);
}
