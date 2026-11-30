package tests

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"example.com/jobq/internal/jobs"
	"example.com/jobq/internal/worker"
)

func TestPoolCountsFinishedJobs(t *testing.T) {
	ctx := context.Background()
	svc := jobs.NewService(newMemStore())
	for i := 0; i < 3; i++ {
		if _, err := svc.Enqueue(ctx, jobs.NewJob{Queue: "q", Kind: "noop"}); err != nil {
			t.Fatal(err)
		}
	}
	handlers := map[string]worker.Handler{
		"noop": func(context.Context, jobs.Job) error { return nil },
	}
	pool := worker.NewPool(svc, "q", "test", 1, handlers, slog.New(slog.NewTextHandler(io.Discard, nil)))

	runCtx, cancel := context.WithCancel(ctx)
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		pool.Run(runCtx)
	}()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if done, _ := svc.List(ctx, jobs.ListFilter{Status: jobs.StatusSucceeded}); len(done) == 3 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	<-stopped

	stats := pool.Stats()
	if stats.Succeeded["noop"] != 3 || len(stats.Failed) != 0 {
		t.Fatalf("unexpected stats: %+v", stats)
	}
}
