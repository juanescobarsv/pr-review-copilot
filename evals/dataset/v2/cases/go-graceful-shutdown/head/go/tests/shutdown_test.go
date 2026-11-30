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

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestPoolRecordsInFlightJobOnShutdown(t *testing.T) {
	ctx := context.Background()
	svc := jobs.NewService(newMemStore())
	if _, err := svc.Enqueue(ctx, jobs.NewJob{Queue: "q", Kind: "slow"}); err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	handlers := map[string]worker.Handler{
		"slow": func(ctx context.Context, _ jobs.Job) error {
			close(started)
			<-ctx.Done()
			return nil
		},
	}
	pool := worker.NewPool(svc, "q", "test", 1, handlers, quietLogger())

	runCtx, cancel := context.WithCancel(ctx)
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		pool.Run(runCtx)
	}()

	<-started
	cancel()
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("pool did not stop after cancellation")
	}

	got, err := svc.Get(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != jobs.StatusSucceeded {
		t.Fatalf("status %s, want succeeded", got.Status)
	}
}

func TestPoolStopsWhenIdle(t *testing.T) {
	svc := jobs.NewService(newMemStore())
	pool := worker.NewPool(svc, "q", "test", 2, map[string]worker.Handler{}, quietLogger())

	runCtx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		pool.Run(runCtx)
	}()

	time.Sleep(20 * time.Millisecond)
	cancel()
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("idle pool did not stop after cancellation")
	}
}
