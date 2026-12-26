using System.Text.Json.Serialization;

namespace InfraWatch.Contracts.Remote;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum RemoteSessionStatus
{
    Pending,
    Active,
    Ended,
    Failed,
    Rejected
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum RemoteInputType
{
    MouseMove,
    MouseDown,
    MouseUp,
    MouseWheel,
    KeyDown,
    KeyUp,
    SpecialKey
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum RemoteMouseButton
{
    Left,
    Right,
    Middle
}

public sealed record RemoteStreamSettingsDto(
    int Quality = 65,
    int MaxFps = 10,
    int ScalePercent = 85,
    int MonitorIndex = 0
);

public sealed record RemoteMonitorInfoDto(
    int Index,
    string DeviceName,
    int Width,
    int Height,
    bool IsPrimary
);

public sealed record RemoteFrameDto(
    Guid SessionId,
    int Width,
    int Height,
    int MonitorIndex,
    string Format,
    int Quality,
    string ImageBase64,
    DateTimeOffset TimestampUtc,
    long SequenceNumber
);

public sealed record RemoteInputEventDto(
    Guid SessionId,
    RemoteInputType InputType,
    double NormalizedX = 0,
    double NormalizedY = 0,
    RemoteMouseButton Button = RemoteMouseButton.Left,
    int WheelDelta = 0,
    int VirtualKeyCode = 0,
    string? Key = null,
    bool Ctrl = false,
    bool Alt = false,
    bool Shift = false,
    bool Meta = false
);

public sealed record RemoteSessionStartResultDto(
    Guid SessionId,
    Guid DeviceId,
    string DeviceHostname,
    RemoteSessionStatus Status,
    DateTimeOffset StartedAtUtc,
    string? Message = null
);

public sealed record RemoteSessionSummaryDto(
    Guid Id,
    Guid DeviceId,
    string DeviceHostname,
    Guid InitiatedByUserId,
    string InitiatedByUserName,
    RemoteSessionStatus Status,
    DateTimeOffset StartedAtUtc,
    DateTimeOffset? EndedAtUtc,
    string? ClientIpAddress,
    string? EndReason,
    long FramesRelayed,
    long InputEventsRelayed
);

public sealed record RemoteDeviceAvailabilityDto(
    Guid DeviceId,
    bool IsRemoteOnline,
    DateTimeOffset? ConnectedAtUtc,
    int ActiveSessionsCount
);

public sealed record RemoteFileEntryDto(
    string Name,
    string FullPath,
    bool IsDirectory,
    long SizeBytes,
    DateTimeOffset LastModifiedUtc
);

public sealed record RemoteFileListResponseDto(
    Guid SessionId,
    string CurrentPath,
    string? ParentPath,
    List<RemoteFileEntryDto> Entries,
    string? Error = null
);

public sealed record RemoteFileChunkDto(
    Guid SessionId,
    string TransferId,
    string FileName,
    string? RemoteDirectory,
    int ChunkIndex,
    int TotalChunks,
    long TotalSizeBytes,
    string DataBase64
);

public sealed record RemoteFileTransferResultDto(
    Guid SessionId,
    string TransferId,
    string Direction,
    string FileName,
    string? RemotePath,
    bool Success,
    string? Message = null
);

public sealed record WebRtcIceServerDto(
    string[] Urls,
    string? Username = null,
    string? Credential = null
);

public sealed record WebRtcSignalDto(
    Guid SessionId,
    string Type,
    string? Sdp = null,
    string? Candidate = null,
    string? SdpMid = null,
    int? SdpMLineIndex = null
);
