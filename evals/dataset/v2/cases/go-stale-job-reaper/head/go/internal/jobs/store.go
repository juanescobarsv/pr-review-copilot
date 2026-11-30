package jobs

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// Store is the persistence port used by the service.
type Store interface {
	Insert(ctx context.Context, n NewJob) (Job, error)
	Get(ctx context.Context, id int64) (Job, error)
	List(ctx context.Context, f ListFilter) ([]Job, error)
	// Claim moves the oldest runnable job of the queue to running, or returns ErrNoJob.
	Claim(ctx context.Context, queue, worker string) (Job, error)
	Complete(ctx context.Context, id int64) error
	Retry(ctx context.Context, id int64, runAt time.Time, cause string) error
	Bury(ctx context.Context, id int64, cause string) error
	RequeueStale(ctx context.Context, cutoff time.Time) (int, error)
}

// SQLStore implements Store on top of database/sql (Postgres).
type SQLStore struct {
	db *sql.DB
}

// NewSQLStore wraps an open database handle.
func NewSQLStore(db *sql.DB) *SQLStore {
	return &SQLStore{db: db}
}

const jobColumns = `id, queue, kind, payload, status, attempts, max_attempts, run_at,
	COALESCE(locked_by, ''), last_error, created_at, updated_at`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanJob(row rowScanner) (Job, error) {
	var j Job
	var payload []byte
	err := row.Scan(&j.ID, &j.Queue, &j.Kind, &payload, &j.Status, &j.Attempts, &j.MaxAttempts,
		&j.RunAt, &j.LockedBy, &j.LastError, &j.CreatedAt, &j.UpdatedAt)
	if err != nil {
		return Job{}, err
	}
	j.Payload = json.RawMessage(payload)
	return j, nil
}

func (s *SQLStore) Insert(ctx context.Context, n NewJob) (Job, error) {
	runAt := n.RunAt
	if runAt.IsZero() {
		runAt = time.Now().UTC()
	}
	row := s.db.QueryRowContext(ctx,
		`INSERT INTO jobs (queue, kind, payload, max_attempts, run_at)
		 VALUES ($1, $2, $3, $4, $5)
		 RETURNING `+jobColumns,
		n.Queue, n.Kind, []byte(n.Payload), n.MaxAttempts, runAt)
	j, err := scanJob(row)
	if err != nil {
		return Job{}, fmt.Errorf("insert job: %w", err)
	}
	return j, nil
}

func (s *SQLStore) Get(ctx context.Context, id int64) (Job, error) {
	row := s.db.QueryRowContext(ctx, `SELECT `+jobColumns+` FROM jobs WHERE id = $1`, id)
	j, err := scanJob(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Job{}, ErrNotFound
	}
	if err != nil {
		return Job{}, fmt.Errorf("get job %d: %w", id, err)
	}
	return j, nil
}

func (s *SQLStore) List(ctx context.Context, f ListFilter) ([]Job, error) {
	limit := f.Limit
	if limit <= 0 || limit > MaxListLimit {
		limit = DefaultListLimit
	}
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+jobColumns+` FROM jobs
		 WHERE ($1 = '' OR queue = $1) AND ($2 = '' OR status = $2)
		 ORDER BY id DESC
		 LIMIT $3`,
		f.Queue, string(f.Status), limit)
	if err != nil {
		return nil, fmt.Errorf("list jobs: %w", err)
	}
	defer rows.Close()

	out := make([]Job, 0, limit)
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, fmt.Errorf("scan job: %w", err)
		}
		out = append(out, j)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list jobs: %w", err)
	}
	return out, nil
}

func (s *SQLStore) Claim(ctx context.Context, queue, worker string) (Job, error) {
	row := s.db.QueryRowContext(ctx,
		`UPDATE jobs
		 SET status = 'running', attempts = attempts + 1, locked_by = $2,
		     locked_at = now(), updated_at = now()
		 WHERE id = (
		     SELECT id FROM jobs
		     WHERE queue = $1 AND status = 'queued' AND run_at <= now()
		     ORDER BY run_at, id
		     FOR UPDATE SKIP LOCKED
		     LIMIT 1
		 )
		 RETURNING `+jobColumns,
		queue, worker)
	j, err := scanJob(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Job{}, ErrNoJob
	}
	if err != nil {
		return Job{}, fmt.Errorf("claim job: %w", err)
	}
	return j, nil
}

func (s *SQLStore) Complete(ctx context.Context, id int64) error {
	return s.updateRunning(ctx,
		`UPDATE jobs SET status = 'succeeded', locked_by = NULL, locked_at = NULL, updated_at = now()
		 WHERE id = $1 AND status = 'running'`, id)
}

func (s *SQLStore) Retry(ctx context.Context, id int64, runAt time.Time, cause string) error {
	return s.updateRunning(ctx,
		`UPDATE jobs SET status = 'queued', run_at = $2, last_error = $3,
		     locked_by = NULL, locked_at = NULL, updated_at = now()
		 WHERE id = $1 AND status = 'running'`, id, runAt, cause)
}

func (s *SQLStore) Bury(ctx context.Context, id int64, cause string) error {
	return s.updateRunning(ctx,
		`UPDATE jobs SET status = 'dead', last_error = $2,
		     locked_by = NULL, locked_at = NULL, updated_at = now()
		 WHERE id = $1 AND status = 'running'`, id, cause)
}

// RequeueStale puts running jobs locked before cutoff back in the queue and returns how many.
func (s *SQLStore) RequeueStale(ctx context.Context, cutoff time.Time) (int, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id FROM jobs WHERE status = 'running' AND locked_at < $1`, cutoff)
	if err != nil {
		return 0, fmt.Errorf("find stale jobs: %w", err)
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, fmt.Errorf("scan stale job: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, fmt.Errorf("find stale jobs: %w", err)
	}
	if err := rows.Close(); err != nil {
		return 0, fmt.Errorf("find stale jobs: %w", err)
	}

	for _, id := range ids {
		if _, err := s.db.ExecContext(ctx,
			`UPDATE jobs SET status = 'queued', locked_by = NULL, locked_at = NULL, updated_at = now()
			 WHERE id = $1`, id); err != nil {
			return 0, fmt.Errorf("requeue job %d: %w", id, err)
		}
	}
	return len(ids), nil
}

// updateRunning runs a transition that only applies to a running job.
func (s *SQLStore) updateRunning(ctx context.Context, query string, args ...any) error {
	res, err := s.db.ExecContext(ctx, query, args...)
	if err != nil {
		return fmt.Errorf("update job: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("update job: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}
