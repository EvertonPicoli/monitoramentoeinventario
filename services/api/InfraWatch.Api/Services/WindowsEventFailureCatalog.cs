using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Services;

public sealed record WindowsEventAnalysis(
    string Title,
    string Explanation,
    string RecommendedAction);

public static class WindowsEventFailureCatalog
{
    private static readonly HashSet<int> ServiceFailureCodes = [7000, 7001, 7009, 7023, 7024, 7031, 7034];

    public static WindowsEventAnalysis Analyze(
        string? source,
        int? eventCode,
        string? category,
        AlertSeverity severity)
    {
        var src = source?.Trim() ?? string.Empty;
        var cat = category?.Trim() ?? string.Empty;

        // 1. Kernel-Power #41
        if (MatchesSource(src, "Kernel-Power") && eventCode == 41)
        {
            return new WindowsEventAnalysis(
                "Reinicialização / Desligamento Inesperado",
                "O sistema operacional foi reiniciado sem um desligamento limpo prévio (Kernel-Power 41). Isso geralmente ocorre por perda súbita de energia, travamento crítico, superaquecimento ou reinicialização forçada.",
                "Verificar fonte de alimentação (PSU/nobreak), temperaturas e risco de superaquecimento, ocorrência de BSOD anterior ou queda de energia.");
        }

        // 2. WER-SystemErrorReporting #1001 / BugCheck
        if ((MatchesSource(src, "WER-SystemErrorReporting") && eventCode == 1001) ||
            MatchesSource(src, "BugCheck"))
        {
            return new WindowsEventAnalysis(
                "Tela Azul (BSOD / BugCheck)",
                "O Windows sofreu uma parada crítica de kernel (Tela Azul / BugCheck) e registrou um despejo de erro para proteção da integridade do sistema.",
                "Analisar o arquivo de despejo em C:\\Windows\\Minidump, atualizar drivers de GPU/chipset e executar teste de memória RAM.");
        }

        // 3. WHEA-Logger
        if (MatchesSource(src, "WHEA-Logger") || MatchesSource(src, "WHEA"))
        {
            return new WindowsEventAnalysis(
                "Erro de Hardware (CPU / Memória / Barramento PCIe)",
                "A arquitetura de detecção de erros de hardware do Windows (WHEA) reportou falha corrigida ou fatal em processador, memória RAM ou barramento PCIe.",
                "Verificar temperaturas, desativar overclock/XMP temporariamente, conferir tensões de alimentação e testar a integridade de CPU e memória RAM.");
        }

        // 4. Disk / Ntfs / Microsoft-Windows-Ntfs
        if (IsDiskOrNtfsSource(src))
        {
            return new WindowsEventAnalysis(
                "Falha de Disco ou Sistema de Arquivos",
                "Foram detectados erros de leitura/escrita em blocos do disco, falhas de comunicação da controladora de armazenamento ou inconsistências no sistema de arquivos NTFS.",
                "Verificar a aba Armazenamento (SMART e Bad Blocks), inspecionar cabo ou slot SATA/NVMe, garantir backup imediato e executar chkdsk.");
        }

        // 5. Service Control Manager (#7000, #7001, #7009, #7023, #7024, #7031, #7034)
        if (MatchesSource(src, "Service Control Manager") &&
            eventCode.HasValue &&
            ServiceFailureCodes.Contains(eventCode.Value))
        {
            var codeDetail = eventCode.Value switch
            {
                7000 => "Falha ao iniciar o serviço do Windows (código #7000).",
                7001 => "Serviço não pôde iniciar devido à falha de um serviço dependente (código #7001).",
                7009 => "Tempo limite excedido aguardando resposta na inicialização do serviço (código #7009).",
                7023 => "Serviço encerrado com código de erro específico do sistema (código #7023).",
                7024 => "Serviço encerrado com erro específico do aplicativo (código #7024).",
                7031 => "Serviço encerrado inesperadamente e configurado para tentativa de recuperação (código #7031).",
                7034 => "Serviço encerrado inesperadamente sem recuperação automática imediata (código #7034).",
                _ => "Falha ou timeout durante execução/inicialização de serviço do Windows."
            };

            return new WindowsEventAnalysis(
                "Falha ou Timeout de Serviço do Windows",
                codeDetail,
                "Inspecionar dependências do serviço, validar conta de logon/permissões e analisar os logs do aplicativo correspondente.");
        }

        // 6. Application Error #1000 / Application Hang #1002
        if ((MatchesSource(src, "Application Error") && (eventCode == 1000 || !eventCode.HasValue)) ||
            (MatchesSource(src, "Application Hang") && (eventCode == 1002 || !eventCode.HasValue)) ||
            MatchesSource(src, "Application Error") ||
            MatchesSource(src, "Application Hang"))
        {
            var explanation = MatchesSource(src, "Application Hang") || eventCode == 1002
                ? "Um aplicativo parou de responder às interações do Windows (Application Hang), causando travamento da interface ou encerramento forçado."
                : "Um aplicativo foi encerrado inesperadamente devido a uma exceção não tratada ou falha em módulo/biblioteca (Application Error).";

            return new WindowsEventAnalysis(
                "Travamento ou Encerramento Inesperado de Aplicativo",
                explanation,
                "Verificar o módulo com falha descrito na mensagem do evento, aplicar atualizações do software e reparar bibliotecas runtime (Visual C++ / .NET).");
        }

        // 7. WindowsUpdateClient
        if (MatchesSource(src, "WindowsUpdateClient"))
        {
            return new WindowsEventAnalysis(
                "Falha no Windows Update",
                "O cliente do Windows Update encontrou um erro ao baixar, validar ou instalar atualizações do sistema operacional.",
                "Verificar espaço livre em disco, conectividade com servidores de atualização/WSUS e a integridade do cache do Windows Update.");
        }

        // 8. Fallback inteligente por categoria
        if (cat.Equals("Crash", StringComparison.OrdinalIgnoreCase))
        {
            return new WindowsEventAnalysis(
                "Falha Crítica / Reinicialização do Sistema",
                "Evento classificado como falha crítica ou encerramento abrupto que impactou a estabilidade do equipamento.",
                "Correlacionar com eventos de Kernel-Power, BugCheck e temperatura no mesmo horário, além de verificar drivers recentes e logs de dump.");
        }

        if (cat.Equals("Hardware", StringComparison.OrdinalIgnoreCase))
        {
            return new WindowsEventAnalysis(
                "Alerta de Hardware",
                "O sistema operacional registrou um comportamento anômalo relacionado a componentes físicos ou drivers de hardware.",
                "Verificar temperaturas, sensores de hardware, integridade de memória/CPU e disponibilidade de atualizações de BIOS e drivers.");
        }

        if (cat.Equals("Storage", StringComparison.OrdinalIgnoreCase))
        {
            return new WindowsEventAnalysis(
                "Alerta de Armazenamento / Disco",
                "Evento relacionado a operações de disco, volumes ou sistema de arquivos que pode indicar degradação de mídia ou erro de E/S.",
                "Conferir a saúde SMART e Bad Blocks na aba Armazenamento, validar espaço livre e executar verificação de integridade do volume.");
        }

        if (cat.Equals("Service", StringComparison.OrdinalIgnoreCase))
        {
            return new WindowsEventAnalysis(
                "Ocorrência em Serviço do Windows",
                "Evento registrado pelo subsistema de serviços do Windows indicando alteração de estado, lentidão ou falha operacional.",
                "Revisar o status e as dependências do serviço afetado em services.msc e consultar os logs detalhados da aplicação associada.");
        }

        if (cat.Equals("Security", StringComparison.OrdinalIgnoreCase))
        {
            return new WindowsEventAnalysis(
                "Evento de Segurança e Auditoria",
                "Registro relacionado a autenticação, políticas de acesso, proteção do endpoint ou integridade de segurança do Windows.",
                "Validar a origem da ação, verificar tentativas de acesso indevidas e revisar a postura de segurança do equipamento.");
        }

        if (cat.Equals("Network", StringComparison.OrdinalIgnoreCase))
        {
            return new WindowsEventAnalysis(
                "Evento de Rede / Conectividade",
                "O Windows reportou instabilidade de interface de rede, resolução DNS, DHCP ou perda temporária de conectividade.",
                "Verificar cabeamento/Wi-Fi, driver do adaptador de rede, configurações de DNS/DHCP e disponibilidade do gateway.");
        }

        // 9. Fallback inteligente por severidade
        return severity switch
        {
            AlertSeverity.Critical => new WindowsEventAnalysis(
                "Evento Crítico do Sistema",
                "Falha de alta gravidade registrada no Log de Eventos do Windows com potencial impacto direto na disponibilidade do equipamento.",
                "Investigar imediatamente a mensagem do evento, correlacionar com alertas ativos e verificar se há recorrência no equipamento."),
            AlertSeverity.Warning => new WindowsEventAnalysis(
                "Alerta / Erro Operacional do Windows",
                "Erro ou aviso relevante registrado no Log de Eventos do Windows que merece acompanhamento técnico preventivo.",
                "Analisar os detalhes da mensagem, monitorar a frequência de ocorrência e aplicar correções no componente ou serviço envolvido."),
            AlertSeverity.Attention => new WindowsEventAnalysis(
                "Evento de Atenção do Windows",
                "Ocorrência que indica condição fora do padrão habitual, ainda sem impacto crítico imediato.",
                "Acompanhar a evolução das ocorrências e validar configurações caso o padrão se repita."),
            _ => new WindowsEventAnalysis(
                "Evento Informativo do Windows",
                "Registro informativo de operação normal ou auditoria coletado do Log de Eventos do Windows.",
                "Nenhuma ação corretiva imediata necessária; manter apenas para histórico e correlação operacional.")
        };
    }

    public static bool IsCrashEvent(string? source, int? eventCode, string? category)
    {
        if (string.Equals(category?.Trim(), "Crash", StringComparison.OrdinalIgnoreCase))
            return true;

        var src = source?.Trim() ?? string.Empty;
        return (MatchesSource(src, "Kernel-Power") && eventCode == 41)
            || MatchesSource(src, "BugCheck")
            || (MatchesSource(src, "WER-SystemErrorReporting") && eventCode == 1001);
    }

    public static bool IsHardwareErrorEvent(string? source, int? eventCode, string? category)
    {
        if (string.Equals(category?.Trim(), "Hardware", StringComparison.OrdinalIgnoreCase))
            return true;

        var src = source?.Trim() ?? string.Empty;
        return MatchesSource(src, "WHEA-Logger") || MatchesSource(src, "WHEA");
    }

    public static bool IsStorageErrorEvent(string? source, int? eventCode, string? category)
    {
        if (string.Equals(category?.Trim(), "Storage", StringComparison.OrdinalIgnoreCase))
            return true;

        return IsDiskOrNtfsSource(source?.Trim() ?? string.Empty);
    }

    public static bool IsServiceFailureEvent(string? source, int? eventCode, string? category)
    {
        if (string.Equals(category?.Trim(), "Service", StringComparison.OrdinalIgnoreCase))
            return true;

        var src = source?.Trim() ?? string.Empty;
        return MatchesSource(src, "Service Control Manager");
    }

    public static bool IsAppCrashEvent(string? source, int? eventCode, string? category)
    {
        var src = source?.Trim() ?? string.Empty;
        return MatchesSource(src, "Application Error")
            || MatchesSource(src, "Application Hang");
    }

    private static bool IsDiskOrNtfsSource(string src)
    {
        if (string.IsNullOrEmpty(src)) return false;
        return src.Equals("Disk", StringComparison.OrdinalIgnoreCase)
            || src.Equals("Ntfs", StringComparison.OrdinalIgnoreCase)
            || MatchesSource(src, "Microsoft-Windows-Ntfs")
            || MatchesSource(src, "Ntfs")
            || MatchesSource(src, "Disk");
    }

    private static bool MatchesSource(string source, string token)
        => !string.IsNullOrEmpty(source) &&
           source.Contains(token, StringComparison.OrdinalIgnoreCase);
}
