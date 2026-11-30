package tests

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"testing"

	"example.com/jobq/internal/jobs"
)

func (m *memStore) QueueOverview(_ context.Context) ([]jobs.QueueStats, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	by := make(map[string]*jobs.QueueStats)
	for _, j := range m.rows {
		st, ok := by[j.Queue]
		if !ok {
			st = &jobs.QueueStats{Queue: j.Queue, Counts: make(map[jobs.Status]int)}
			by[j.Queue] = st
		}
		st.Counts[j.Status]++
	}
	out := make([]jobs.QueueStats, 0, len(by))
	for _, st := range by {
		out = append(out, *st)
	}
	sort.Slice(out, func(a, b int) bool { return out[a].Queue < out[b].Queue })
	return out, nil
}

func TestQueuesEndpointCountsPerQueue(t *testing.T) {
	h := newAPI(t)
	for _, body := range []string{
		`{"queue":"alpha","kind":"noop"}`,
		`{"queue":"alpha","kind":"noop"}`,
		`{"queue":"beta","kind":"noop"}`,
	} {
		if rec := do(h, http.MethodPost, "/jobs", body, testKey); rec.Code != http.StatusCreated {
			t.Fatalf("create: %d", rec.Code)
		}
	}
	rec := do(h, http.MethodGet, "/queues", "", testKey)
	if rec.Code != http.StatusOK {
		t.Fatalf("queues: %d", rec.Code)
	}
	got := rec.Body.String()
	if !strings.Contains(got, `"queue":"alpha","counts":{"queued":2}`) || !strings.Contains(got, `"queue":"beta","counts":{"queued":1}`) {
		t.Fatalf("unexpected body: %s", got)
	}
}

func TestQueuesRequireKey(t *testing.T) {
	if rec := do(newAPI(t), http.MethodGet, "/queues", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("queues without key: %d", rec.Code)
	}
}
