namespace InfraWatch.Contracts.Api;

public sealed record PagedResult<T>
{
    public IReadOnlyList<T> Items { get; init; } = Array.Empty<T>();
    public int Page { get; init; } = 1;
    public int PageSize { get; init; } = 25;
    public int TotalCount { get; init; }
    public int TotalPages => PageSize <= 0 ? 0 : (int)Math.Ceiling((double)TotalCount / PageSize);
    public bool HasPreviousPage => Page > 1;
    public bool HasNextPage => Page < TotalPages;
}

public sealed record ApiErrorResponse
{
    public string Code { get; init; } = "INTERNAL_ERROR";
    public string Message { get; init; } = "Ocorreu um erro inesperado.";
    public int StatusCode { get; init; } = 500;
    public string? TraceId { get; init; }
    public DateTimeOffset TimestampUtc { get; init; } = DateTimeOffset.UtcNow;
    public Dictionary<string, string[]>? ValidationErrors { get; init; }
}
