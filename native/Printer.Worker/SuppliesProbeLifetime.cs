namespace Printer.Worker;

// This watchdog belongs to the helper itself. A parent worker killed during a
// synchronous vendor call cannot run its normal child-process cleanup.
internal sealed class SuppliesProbeLifetime : IDisposable
{
    internal static readonly TimeSpan MaximumLifetime = TimeSpan.FromMilliseconds(9500);
    internal const int TimeoutExitCode = 124;
    private readonly IDisposable alarm;
    private int finished;

    internal SuppliesProbeLifetime(Action terminate, Func<TimeSpan, Action, IDisposable>? schedule = null)
    {
        alarm = (schedule ?? Schedule)(MaximumLifetime, () =>
        {
            if (Interlocked.CompareExchange(ref finished, 1, 0) == 0) terminate();
        });
    }

    private static IDisposable Schedule(TimeSpan due, Action expire)
        => new System.Threading.Timer(_ => expire(), null, due, Timeout.InfiniteTimeSpan);

    public void Dispose()
    {
        Interlocked.Exchange(ref finished, 1);
        alarm.Dispose();
    }
}
