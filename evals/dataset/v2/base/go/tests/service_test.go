package tests

import (
	"context"
	"errors"
	"sort"
	"sync"
	"testing"
	"time"

	"example.com/jobq/internal/jobs"
)

// memStore is an in-memory jobs.Store with the same transition rules as SQLStore.
type memStore struct {
	mu   sync.Mutex
	next int64
	rows map[int64]jobs.Job
}

func newMemStore() *memStore {
	return &memStore{rows: make(map[int64]jobs.Job)}
}

func (m *memStore) Insert(_ context.Context, n jobs.NewJob) (jobs.Job, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.next++
	runAt := n.RunAt
	if runAt.IsZero() {
		runAt = time.Now().UTC()
	}
	j := jobs.Job{
		ID: m.next, Queue: n.Queue, Kind: n.Kind, Payload: n.Payload,
		Status: jobs.StatusQueued, MaxAttempts: n.MaxAttempts, RunAt: runAt,
		CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	}
	m.rows[j.ID] = j
	return j, nil
}

func (m *memStore) Get(_ context.Context, id int64) (jobs.Job, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.rows[id]
	if !ok {
		return jobs.Job{}, jobs.ErrNotFound
	}
	return j, nil
}

func (m *memStore) List(_ context.Context, f jobs.ListFilter) ([]jobs.Job, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []jobs.Job
	for _, j := range m.rows {
		if (f.Queue == "" || j.Queue == f.Queue) && (f.Status == "" || j.Status == f.Status) {
			out = append(out, j)
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].ID > out[b].ID })
	return out, nil
}

func (m *memStore) Claim(_ context.Context, queue, worker string) (jobs.Job, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var best *jobs.Job
	for _, j := range m.rows {
		j := j
		if j.Queue == queue && j.Status == jobs.StatusQueued && !j.RunAt.After(time.Now()) {
			if best == nil || j.ID < best.ID {
				best = &j
			}
		}
	}
	if best == nil {
		return jobs.Job{}, jobs.ErrNoJob
	}
	best.Status = jobs.StatusRunning
	best.Attempts++
	best.LockedBy = worker
	m.rows[best.ID] = *best
	return *best, nil
}

func (m *memStore) transition(id int64, to jobs.Status, runAt time.Time, cause string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.rows[id]
	if !ok || j.Status != jobs.StatusRunning {
		return jobs.ErrNotFound
	}
	j.Status, j.LockedBy, j.LastError = to, "", cause
	if !runAt.IsZero() {
		j.RunAt = runAt
	}
	m.rows[id] = j
	return nil
}

func (m *memStore) Complete(_ context.Context, id int64) error {
	return m.transition(id, jobs.StatusSucceeded, time.Time{}, "")
}

func (m *memStore) Retry(_ context.Context, id int64, runAt time.Time, cause string) error {
	return m.transition(id, jobs.StatusQueued, runAt, cause)
}

func (m *memStore) Bury(_ context.Context, id int64, cause string) error {
	return m.transition(id, jobs.StatusDead, time.Time{}, cause)
}

func TestEnqueueFillsDefaults(t *testing.T) {
	svc := jobs.NewService(newMemStore())
	j, err := svc.Enqueue(context.Background(), jobs.NewJob{Queue: "default", Kind: "noop"})
	if err != nil {
		t.Fatal(err)
	}
	if j.MaxAttempts != jobs.DefaultMaxAttempts || string(j.Payload) != "{}" {
		t.Fatalf("defaults not applied: %+v", j)
	}
}

func TestEnqueueRejectsBadKind(t *testing.T) {
	svc := jobs.NewService(newMemStore())
	_, err := svc.Enqueue(context.Background(), jobs.NewJob{Queue: "default", Kind: "Bad Kind"})
	if !errors.Is(err, jobs.ErrInvalid) {
		t.Fatalf("want ErrInvalid, got %v", err)
	}
}

func TestFailRetriesThenBuries(t *testing.T) {
	ctx := context.Background()
	svc := jobs.NewService(newMemStore())
	if _, err := svc.Enqueue(ctx, jobs.NewJob{Queue: "q", Kind: "noop", MaxAttempts: 2}); err != nil {
		t.Fatal(err)
	}
	for attempt := 1; attempt <= 2; attempt++ {
		j, err := svc.Claim(ctx, "q", "w1")
		if err != nil {
			t.Fatalf("attempt %d: %v", attempt, err)
		}
		if err := svc.Fail(ctx, j, errors.New("boom")); err != nil {
			t.Fatal(err)
		}
		got, _ := svc.Get(ctx, j.ID)
		want := jobs.StatusQueued
		if attempt == 2 {
			want = jobs.StatusDead
		}
		if got.Status != want {
			t.Fatalf("attempt %d: status %s, want %s", attempt, got.Status, want)
		}
	}
}

func TestBackoffGrowsAndCaps(t *testing.T) {
	if jobs.Backoff(1) != 2*time.Second || jobs.Backoff(2) != 4*time.Second {
		t.Fatalf("unexpected early backoff: %v %v", jobs.Backoff(1), jobs.Backoff(2))
	}
	if got := jobs.Backoff(50); got != 10*time.Minute {
		t.Fatalf("backoff must cap at ten minutes, got %v", got)
	}
}
