package tests

import (
	"context"
	"errors"
	"testing"
	"time"

	"example.com/jobq/internal/jobs"
)

func (m *memStore) Purge(_ context.Context, olderThan time.Time) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var n int64
	for id, j := range m.rows {
		finished := j.Status == jobs.StatusSucceeded || j.Status == jobs.StatusDead
		if finished && j.CreatedAt.Before(olderThan) {
			delete(m.rows, id)
			n++
		}
	}
	return n, nil
}

func (m *memStore) age(id int64, d time.Duration) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j := m.rows[id]
	j.CreatedAt = j.CreatedAt.Add(-d)
	m.rows[id] = j
}

func TestPurgeRemovesOnlyFinishedJobs(t *testing.T) {
	ctx := context.Background()
	store := newMemStore()
	svc := jobs.NewService(store)
	for _, n := range []jobs.NewJob{
		{Queue: "q", Kind: "noop"},
		{Queue: "q", Kind: "noop", MaxAttempts: 1},
		{Queue: "q", Kind: "noop"},
	} {
		if _, err := svc.Enqueue(ctx, n); err != nil {
			t.Fatal(err)
		}
	}
	first, _ := svc.Claim(ctx, "q", "w1")
	if err := svc.Complete(ctx, first.ID); err != nil {
		t.Fatal(err)
	}
	second, _ := svc.Claim(ctx, "q", "w1")
	if err := svc.Fail(ctx, second, errors.New("boom")); err != nil {
		t.Fatal(err)
	}
	for id := int64(1); id <= 3; id++ {
		store.age(id, 48*time.Hour)
	}

	n, err := svc.Purge(ctx, 24*time.Hour)
	if err != nil || n != 2 {
		t.Fatalf("purge: n=%d err=%v, want 2", n, err)
	}
	if _, err := svc.Get(ctx, 3); err != nil {
		t.Fatalf("the queued job must survive: %v", err)
	}
}

func TestPurgeRejectsShortRetention(t *testing.T) {
	svc := jobs.NewService(newMemStore())
	if _, err := svc.Purge(context.Background(), time.Hour); !errors.Is(err, jobs.ErrInvalid) {
		t.Fatalf("want ErrInvalid, got %v", err)
	}
}
