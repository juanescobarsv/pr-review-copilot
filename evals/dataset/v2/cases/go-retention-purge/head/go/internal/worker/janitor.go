package worker

import (
	"context"
	"log/slog"
	"time"

	"example.com/jobq/internal/jobs"
)

// RunJanitor deletes finished jobs older than retention every interval until ctx is cancelled.
func RunJanitor(ctx context.Context, svc *jobs.Service, every, retention time.Duration, log *slog.Logger) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			n, err := svc.Purge(ctx, retention)
			switch {
			case err != nil:
				log.Error("purge old jobs", "err", err)
			case n > 0:
				log.Info("purged old jobs", "count", n)
			}
		}
	}
}
