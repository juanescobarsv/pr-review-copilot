package tests

import (
	"context"
	"testing"
	"time"

	"example.com/jobq/internal/jobs"
)

func (m *memStore) RequeueStale(_ context.Context, cutoff time.Time) (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	n := 0
	for id, j := range m.rows {
		if j.Status == jobs.StatusRunning && j.UpdatedAt.Before(cutoff) {
			j.Status, j.LockedBy = jobs.StatusQueued, ""
			m.rows[id] = j
			n++
		}
	}
	return n, nil
}

func TestRequeueStaleRecoversRunningJob(t *testing.T) {
	ctx := context.Background()
	svc := jobs.NewService(newMemStore())
	for i := 0; i < 2; i++ {
		if _, err := svc.Enqueue(ctx, jobs.NewJob{Queue: "q", Kind: "noop"}); err != nil {
			t.Fatal(err)
		}
	}
	claimed, err := svc.Claim(ctx, "q", "w1")
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(5 * time.Millisecond)

	if n, err := svc.RequeueStale(ctx, time.Hour); err != nil || n != 0 {
		t.Fatalf("a recent job must stay running, got n=%d err=%v", n, err)
	}
	if n, err := svc.RequeueStale(ctx, 0); err != nil || n != 1 {
		t.Fatalf("want 1 requeued, got n=%d err=%v", n, err)
	}
	got, _ := svc.Get(ctx, claimed.ID)
	if got.Status != jobs.StatusQueued {
		t.Fatalf("status %s, want queued", got.Status)
	}
}
