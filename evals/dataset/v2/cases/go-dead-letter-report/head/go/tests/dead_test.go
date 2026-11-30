package tests

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"testing"
	"time"

	"example.com/jobq/internal/httpapi"
	"example.com/jobq/internal/jobs"
)

func (m *memStore) DeadSince(_ context.Context, queue string, since time.Time) ([]jobs.Job, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []jobs.Job
	for _, j := range m.rows {
		if j.Queue == queue && j.Status == jobs.StatusDead && !j.UpdatedAt.Before(since) {
			out = append(out, j)
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].ID > out[b].ID })
	return out, nil
}

func TestDeadReportListsBuriedJobs(t *testing.T) {
	ctx := context.Background()
	svc := jobs.NewService(newMemStore())
	h := httpapi.New(svc, slog.New(slog.NewTextHandler(io.Discard, nil)), testKey)

	for i := 0; i < 2; i++ {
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
	}

	rec := do(h, http.MethodGet, "/jobs/dead?queue=q", "", testKey)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"count":2`) {
		t.Fatalf("dead report: %d %s", rec.Code, rec.Body)
	}
}

func TestDeadReportRejectsBadSince(t *testing.T) {
	rec := do(newAPI(t), http.MethodGet, "/jobs/dead?queue=q&since=yesterday", "", testKey)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad since: %d", rec.Code)
	}
}
