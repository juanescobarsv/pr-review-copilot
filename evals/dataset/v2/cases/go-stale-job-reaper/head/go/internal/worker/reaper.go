package worker

import (
	"context"
	"log/slog"
	"time"

	"example.com/jobq/internal/jobs"
)

// RunReaper requeues jobs stuck in running state (their worker died) until ctx is cancelled.
func RunReaper(ctx context.Context, svc *jobs.Service, every, staleAfter time.Duration, log *slog.Logger) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			n, err := svc.RequeueStale(ctx, staleAfter)
			switch {
			case err != nil:
				log.Error("requeue stale jobs", "err", err)
			case n > 0:
				log.Warn("requeued stale jobs", "count", n)
			}
		}
	}
}
