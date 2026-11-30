// Package worker runs a pool of goroutines that claim and execute jobs.
package worker

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"example.com/jobq/internal/jobs"
)

// Handler executes one job. A nil return completes it; an error schedules a retry.
type Handler func(ctx context.Context, j jobs.Job) error

// Pool polls one queue with a fixed number of workers.
type Pool struct {
	svc         *jobs.Service
	queue       string
	id          string
	handlers    map[string]Handler
	concurrency int
	poll        time.Duration
	log         *slog.Logger
	succeeded   map[string]int
	failed      map[string]int
}

// NewPool builds a pool. The handlers map is read-only after this call.
func NewPool(svc *jobs.Service, queue, id string, concurrency int, handlers map[string]Handler, log *slog.Logger) *Pool {
	return &Pool{
		svc:         svc,
		queue:       queue,
		id:          id,
		handlers:    handlers,
		concurrency: concurrency,
		poll:        time.Second,
		log:         log,
		succeeded:   make(map[string]int),
		failed:      make(map[string]int),
	}
}

// Run blocks until ctx is cancelled and every in-flight job has been recorded.
func (p *Pool) Run(ctx context.Context) {
	var wg sync.WaitGroup
	for i := 0; i < p.concurrency; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			p.loop(ctx, fmt.Sprintf("%s-%d", p.id, i))
		}()
	}
	wg.Wait()
}

func (p *Pool) loop(ctx context.Context, name string) {
	for ctx.Err() == nil {
		j, err := p.svc.Claim(ctx, p.queue, name)
		switch {
		case errors.Is(err, jobs.ErrNoJob):
			sleep(ctx, p.poll)
		case err != nil:
			if ctx.Err() == nil {
				p.log.Error("claim failed", "worker", name, "err", err)
			}
			sleep(ctx, p.poll)
		default:
			p.process(ctx, j)
		}
	}
}

func (p *Pool) process(ctx context.Context, j jobs.Job) {
	var err error
	if h, ok := p.handlers[j.Kind]; ok {
		err = safeCall(ctx, h, j)
	} else {
		err = fmt.Errorf("no handler for kind %q", j.Kind)
	}

	p.record(j.Kind, err)

	// Record the outcome even when ctx was cancelled mid-job.
	rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err != nil {
		if ferr := p.svc.Fail(rctx, j, err); ferr != nil {
			p.log.Error("record failure", "job", j.ID, "err", ferr)
		}
		return
	}
	if cerr := p.svc.Complete(rctx, j.ID); cerr != nil {
		p.log.Error("record completion", "job", j.ID, "err", cerr)
	}
}

// Stats counts finished jobs per kind since the pool started.
type Stats struct {
	Succeeded map[string]int `json:"succeeded"`
	Failed    map[string]int `json:"failed"`
}

// Stats returns the current counters.
func (p *Pool) Stats() Stats {
	return Stats{Succeeded: p.succeeded, Failed: p.failed}
}

func (p *Pool) record(kind string, err error) {
	if err != nil {
		p.failed[kind]++
		return
	}
	p.succeeded[kind]++
}

func safeCall(ctx context.Context, h Handler, j jobs.Job) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("handler panic: %v", r)
		}
	}()
	return h(ctx, j)
}

func sleep(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	}
}
