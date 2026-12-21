using System.Net;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using InfraWatch.Contracts.Processes;

namespace InfraWatch.Agent.Collectors.Processes;

[SupportedOSPlatform("windows")]
public static class WindowsNetworkConnectionsCollector
{
    private const int AfInet = 2;
    private const int AfInet6 = 23;
    private const int TcpTableOwnerPidAll = 5;
    private const int UdpTableOwnerPid = 1;
    private const uint NoError = 0;
    private const uint ErrorInsufficientBuffer = 122;
    private const int MaxConnectionsToSend = 500;

    public static List<NetworkConnectionDto> Collect(
        IReadOnlyDictionary<int, (string Name, string? ExecutablePath)> processMap)
    {
        var connections = new List<NetworkConnectionDto>(128);

        CollectTcpV4(connections, processMap);
        CollectTcpV6(connections, processMap);
        CollectUdpV4(connections, processMap);
        CollectUdpV6(connections, processMap);

        return connections
            .OrderBy(c => GetStatePriority(c.State))
            .ThenBy(c => c.LocalPort)
            .ThenBy(c => c.Pid)
            .Take(MaxConnectionsToSend)
            .ToList();
    }

    private static int GetStatePriority(string state) => state switch
    {
        "LISTENING" => 0,
        "ESTABLISHED" => 1,
        "UDP" => 3,
        _ => 2
    };

    private static void CollectTcpV4(
        List<NetworkConnectionDto> target,
        IReadOnlyDictionary<int, (string Name, string? ExecutablePath)> processMap)
    {
        try
        {
            var rows = ReadTable<MibTcpRowOwnerPid>(
                (IntPtr ptr, ref int size) => GetExtendedTcpTable(ptr, ref size, true, AfInet, TcpTableOwnerPidAll, 0));

            foreach (var row in rows)
            {
                var pid = unchecked((int)row.OwningPid);
                var (procName, execPath) = ResolveProcess(pid, processMap);
                var localAddr = new IPAddress(row.LocalAddr).ToString();
                var remoteAddr = new IPAddress(row.RemoteAddr).ToString();
                var localPort = ConvertPort(row.LocalPort);
                var remotePort = ConvertPort(row.RemotePort);
                var state = MapTcpState(row.State);

                target.Add(new NetworkConnectionDto
                {
                    Protocol = "TCP",
                    LocalAddress = localAddr,
                    LocalPort = localPort,
                    RemoteAddress = remoteAddr,
                    RemotePort = remotePort,
                    State = state,
                    Pid = pid,
                    ProcessName = procName,
                    ExecutablePath = execPath
                });
            }
        }
        catch
        {
            // Mantém a coleta resiliente caso a tabela TCPv4 não esteja acessível
        }
    }

    private static void CollectTcpV6(
        List<NetworkConnectionDto> target,
        IReadOnlyDictionary<int, (string Name, string? ExecutablePath)> processMap)
    {
        try
        {
            var rows = ReadTable<MibTcp6RowOwnerPid>(
                (IntPtr ptr, ref int size) => GetExtendedTcpTable(ptr, ref size, true, AfInet6, TcpTableOwnerPidAll, 0));

            foreach (var row in rows)
            {
                var pid = unchecked((int)row.OwningPid);
                var (procName, execPath) = ResolveProcess(pid, processMap);
                var localAddr = row.LocalAddr is { Length: 16 }
                    ? new IPAddress(row.LocalAddr).ToString()
                    : "::";
                var remoteAddr = row.RemoteAddr is { Length: 16 }
                    ? new IPAddress(row.RemoteAddr).ToString()
                    : "::";
                var localPort = ConvertPort(row.LocalPort);
                var remotePort = ConvertPort(row.RemotePort);
                var state = MapTcpState(row.State);

                target.Add(new NetworkConnectionDto
                {
                    Protocol = "TCP",
                    LocalAddress = localAddr,
                    LocalPort = localPort,
                    RemoteAddress = remoteAddr,
                    RemotePort = remotePort,
                    State = state,
                    Pid = pid,
                    ProcessName = procName,
                    ExecutablePath = execPath
                });
            }
        }
        catch
        {
            // Mantém a coleta resiliente caso IPv6 esteja desabilitado ou indisponível
        }
    }

    private static void CollectUdpV4(
        List<NetworkConnectionDto> target,
        IReadOnlyDictionary<int, (string Name, string? ExecutablePath)> processMap)
    {
        try
        {
            var rows = ReadTable<MibUdpRowOwnerPid>(
                (IntPtr ptr, ref int size) => GetExtendedUdpTable(ptr, ref size, true, AfInet, UdpTableOwnerPid, 0));

            foreach (var row in rows)
            {
                var pid = unchecked((int)row.OwningPid);
                var (procName, execPath) = ResolveProcess(pid, processMap);
                var localAddr = new IPAddress(row.LocalAddr).ToString();
                var localPort = ConvertPort(row.LocalPort);

                target.Add(new NetworkConnectionDto
                {
                    Protocol = "UDP",
                    LocalAddress = localAddr,
                    LocalPort = localPort,
                    RemoteAddress = null,
                    RemotePort = null,
                    State = "UDP",
                    Pid = pid,
                    ProcessName = procName,
                    ExecutablePath = execPath
                });
            }
        }
        catch
        {
            // Mantém a coleta resiliente caso a tabela UDPv4 não esteja acessível
        }
    }

    private static void CollectUdpV6(
        List<NetworkConnectionDto> target,
        IReadOnlyDictionary<int, (string Name, string? ExecutablePath)> processMap)
    {
        try
        {
            var rows = ReadTable<MibUdp6RowOwnerPid>(
                (IntPtr ptr, ref int size) => GetExtendedUdpTable(ptr, ref size, true, AfInet6, UdpTableOwnerPid, 0));

            foreach (var row in rows)
            {
                var pid = unchecked((int)row.OwningPid);
                var (procName, execPath) = ResolveProcess(pid, processMap);
                var localAddr = row.LocalAddr is { Length: 16 }
                    ? new IPAddress(row.LocalAddr).ToString()
                    : "::";
                var localPort = ConvertPort(row.LocalPort);

                target.Add(new NetworkConnectionDto
                {
                    Protocol = "UDP",
                    LocalAddress = localAddr,
                    LocalPort = localPort,
                    RemoteAddress = null,
                    RemotePort = null,
                    State = "UDP",
                    Pid = pid,
                    ProcessName = procName,
                    ExecutablePath = execPath
                });
            }
        }
        catch
        {
            // Mantém a coleta resiliente caso IPv6 esteja desabilitado ou indisponível
        }
    }

    private delegate uint TableReader(IntPtr buffer, ref int bufferSize);

    private static List<TRow> ReadTable<TRow>(TableReader reader) where TRow : struct
    {
        var result = new List<TRow>();
        int bufferSize = 0;

        uint ret = reader(IntPtr.Zero, ref bufferSize);
        if (ret != ErrorInsufficientBuffer && ret != NoError)
        {
            return result;
        }

        if (bufferSize <= sizeof(int))
        {
            return result;
        }

        IntPtr buffer = IntPtr.Zero;
        try
        {
            buffer = Marshal.AllocHGlobal(bufferSize);
            ret = reader(buffer, ref bufferSize);

            if (ret == ErrorInsufficientBuffer && bufferSize > sizeof(int))
            {
                Marshal.FreeHGlobal(buffer);
                buffer = IntPtr.Zero;
                buffer = Marshal.AllocHGlobal(bufferSize);
                ret = reader(buffer, ref bufferSize);
            }

            if (ret != NoError)
            {
                return result;
            }

            int numEntries = Marshal.ReadInt32(buffer);
            if (numEntries <= 0)
            {
                return result;
            }

            int rowSize = Marshal.SizeOf<TRow>();
            int maxPossibleEntries = (bufferSize - sizeof(int)) / rowSize;
            int count = Math.Min(numEntries, maxPossibleEntries);

            IntPtr rowPtr = IntPtr.Add(buffer, sizeof(int));
            for (int i = 0; i < count; i++)
            {
                result.Add(Marshal.PtrToStructure<TRow>(rowPtr));
                rowPtr = IntPtr.Add(rowPtr, rowSize);
            }
        }
        finally
        {
            if (buffer != IntPtr.Zero)
            {
                Marshal.FreeHGlobal(buffer);
            }
        }

        return result;
    }

    private static (string Name, string? ExecutablePath) ResolveProcess(
        int pid,
        IReadOnlyDictionary<int, (string Name, string? ExecutablePath)> processMap)
    {
        if (processMap.TryGetValue(pid, out var info))
        {
            return info;
        }

        return pid switch
        {
            0 => ("System Idle Process", null),
            4 => ("System", null),
            _ => ($"PID {pid}", null)
        };
    }

    private static int ConvertPort(uint rawPort)
    {
        return (int)(((rawPort & 0xFF) << 8) | ((rawPort >> 8) & 0xFF));
    }

    private static string MapTcpState(uint state) => state switch
    {
        1 => "CLOSED",
        2 => "LISTENING",
        3 => "SYN_SENT",
        4 => "SYN_RCVD",
        5 => "ESTABLISHED",
        6 => "FIN_WAIT1",
        7 => "FIN_WAIT2",
        8 => "CLOSE_WAIT",
        9 => "CLOSING",
        10 => "LAST_ACK",
        11 => "TIME_WAIT",
        12 => "DELETE_TCB",
        _ => "UNKNOWN"
    };

    [DllImport("iphlpapi.dll", SetLastError = true)]
    private static extern uint GetExtendedTcpTable(
        IntPtr pTcpTable,
        ref int pdwSize,
        bool bOrder,
        int ulAf,
        int tableClass,
        uint reserved);

    [DllImport("iphlpapi.dll", SetLastError = true)]
    private static extern uint GetExtendedUdpTable(
        IntPtr pUdpTable,
        ref int pdwSize,
        bool bOrder,
        int ulAf,
        int tableClass,
        uint reserved);

    [StructLayout(LayoutKind.Sequential)]
    private struct MibTcpRowOwnerPid
    {
        public uint State;
        public uint LocalAddr;
        public uint LocalPort;
        public uint RemoteAddr;
        public uint RemotePort;
        public uint OwningPid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MibTcp6RowOwnerPid
    {
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 16)]
        public byte[] LocalAddr;
        public uint LocalScopeId;
        public uint LocalPort;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 16)]
        public byte[] RemoteAddr;
        public uint RemoteScopeId;
        public uint RemotePort;
        public uint State;
        public uint OwningPid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MibUdpRowOwnerPid
    {
        public uint LocalAddr;
        public uint LocalPort;
        public uint OwningPid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MibUdp6RowOwnerPid
    {
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 16)]
        public byte[] LocalAddr;
        public uint LocalScopeId;
        public uint LocalPort;
        public uint OwningPid;
    }
}
