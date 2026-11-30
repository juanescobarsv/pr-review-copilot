package jobs

import (
	"context"
	"fmt"
	"strings"
	"time"
)

const (
	maxBackoff    = 10 * time.Minute
	maxCauseBytes = 500
	maxSearchLen  = 100
)

// Service owns the rules around a job's lifecycle; the Store only persists state.
type Service struct {
	store Store
	now   func() time.Time
}

// NewService builds a service on top of a store.
func NewService(store Store) *Service {
	return &Service{store: store, now: time.Now}
}

// Enqueue validates and stores a new job.
func (s *Service) Enqueue(ctx context.Context, n NewJob) (Job, error) {
	if err := n.Validate(); err != nil {
		return Job{}, err
	}
	return s.store.Insert(ctx, n)
}

func (s *Service) Get(ctx context.Context, id int64) (Job, error) {
	return s.store.Get(ctx, id)
}

func (s *Service) List(ctx context.Context, f ListFilter) ([]Job, error) {
	return s.store.List(ctx, f)
}

// Search finds jobs of a queue whose kind or last error contains q.
func (s *Service) Search(ctx context.Context, queue, q string, limit int) ([]Job, error) {
	q = strings.TrimSpace(q)
	if q == "" || len(q) > maxSearchLen {
		return nil, fmt.Errorf("%w: q must be 1 to %d characters", ErrInvalid, maxSearchLen)
	}
	return s.store.Search(ctx, queue, q, limit)
}

func (s *Service) Claim(ctx context.Context, queue, worker string) (Job, error) {
	return s.store.Claim(ctx, queue, worker)
}

func (s *Service) Complete(ctx context.Context, id int64) error {
	return s.store.Complete(ctx, id)
}

// Fail schedules a retry with backoff, or buries the job once its attempts are used up.
// j must be the job as returned by Claim, so j.Attempts already counts the failed run.
func (s *Service) Fail(ctx context.Context, j Job, cause error) error {
	msg := truncate(cause.Error(), maxCauseBytes)
	if j.Attempts >= j.MaxAttempts {
		return s.store.Bury(ctx, j.ID, msg)
	}
	return s.store.Retry(ctx, j.ID, s.now().Add(Backoff(j.Attempts)), msg)
}

// Backoff returns the delay before attempt n+1: 2s, 4s, 8s, ... capped at ten minutes.
func Backoff(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	if attempt > 10 {
		attempt = 10
	}
	d := time.Second << attempt
	if d > maxBackoff {
		return maxBackoff
	}
	return d
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
