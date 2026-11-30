package tests

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"

	"example.com/jobq/internal/httpapi"
	"example.com/jobq/internal/jobs"
)

func (m *memStore) RequeueDead(_ context.Context, ids []int64) (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	n := 0
	for _, id := range ids {
		if j, ok := m.rows[id]; ok && j.Status == jobs.StatusDead {
			j.Status, j.Attempts, j.LastError = jobs.StatusQueued, 0, ""
			m.rows[id] = j
			n++
		}
	}
	return n, nil
}

func TestRequeueDeadJob(t *testing.T) {
	ctx := context.Background()
	svc := jobs.NewService(newMemStore())
	h := httpapi.New(svc, slog.New(slog.NewTextHandler(io.Discard, nil)), testKey)

	if _, err := svc.Enqueue(ctx, jobs.NewJob{Queue: "q", Kind: "noop", MaxAttempts: 1}); err != nil {
		t.Fatal(err)
	}
	j, err := svc.Claim(ctx, "q", "w1")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.Fail(ctx, j, errors.New("boom")); err != nil {
		t.Fatal(err)
	}

	rec := do(h, http.MethodPost, "/jobs/requeue", `{"ids":[1]}`, testKey)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"requeued":1`) {
		t.Fatalf("requeue: %d %s", rec.Code, rec.Body)
	}
	if got, _ := svc.Get(ctx, 1); got.Status != jobs.StatusQueued || got.Attempts != 0 {
		t.Fatalf("job after requeue: %+v", got)
	}
}

func TestRequeueNeedsIDs(t *testing.T) {
	rec := do(newAPI(t), http.MethodPost, "/jobs/requeue", `{"ids":[]}`, testKey)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("empty ids: %d", rec.Code)
	}
}
