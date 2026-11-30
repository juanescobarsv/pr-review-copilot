package tests

import (
	"context"
	"errors"
	"testing"

	"example.com/jobq/internal/jobs"
)

func failOnce(t *testing.T, svc *jobs.Service, n jobs.NewJob) jobs.Job {
	t.Helper()
	ctx := context.Background()
	if _, err := svc.Enqueue(ctx, n); err != nil {
		t.Fatal(err)
	}
	j, err := svc.Claim(ctx, n.Queue, "w1")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.Fail(ctx, j, errors.New("boom")); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Get(ctx, j.ID)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestKindLimitDoesNotAffectOtherKinds(t *testing.T) {
	svc := jobs.NewService(newMemStore()).WithKindLimits(map[string]int{"email.send": 1})
	got := failOnce(t, svc, jobs.NewJob{Queue: "q", Kind: "report.build", MaxAttempts: 2})
	if got.Status != jobs.StatusQueued {
		t.Fatalf("report.build has two attempts, got status %s after the first failure", got.Status)
	}
}

func TestJobBelowKindLimitStaysQueued(t *testing.T) {
	svc := jobs.NewService(newMemStore()).WithKindLimits(map[string]int{"report.build": 3})
	got := failOnce(t, svc, jobs.NewJob{Queue: "q", Kind: "report.build", MaxAttempts: 5})
	if got.Status != jobs.StatusQueued {
		t.Fatalf("status %s, want queued", got.Status)
	}
}
