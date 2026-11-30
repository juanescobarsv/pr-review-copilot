// Package jobs holds the job model, its validation, the SQL store and the retry policy.
package jobs

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"time"
)

// Status is the lifecycle state of a job.
type Status string

const (
	StatusQueued    Status = "queued"
	StatusRunning   Status = "running"
	StatusSucceeded Status = "succeeded"
	StatusFailed    Status = "failed"
	StatusDead      Status = "dead"
)

const (
	DefaultMaxAttempts = 5
	MaxMaxAttempts     = 20
	MaxPayloadBytes    = 64 << 10
	DefaultListLimit   = 50
	MaxListLimit       = 200
)

var (
	ErrNotFound = errors.New("jobs: not found")
	ErrNoJob    = errors.New("jobs: no job available")
	ErrInvalid  = errors.New("jobs: invalid input")
)

var namePattern = regexp.MustCompile(`^[a-z][a-z0-9_.-]{0,62}$`)

// Job is one row of the jobs table.
type Job struct {
	ID          int64           `json:"id"`
	Queue       string          `json:"queue"`
	Kind        string          `json:"kind"`
	Payload     json.RawMessage `json:"payload"`
	Status      Status          `json:"status"`
	Attempts    int             `json:"attempts"`
	MaxAttempts int             `json:"max_attempts"`
	RunAt       time.Time       `json:"run_at"`
	LockedBy    string          `json:"locked_by,omitempty"`
	LastError   string          `json:"last_error,omitempty"`
	CallbackURL string          `json:"callback_url,omitempty"`
	CreatedAt   time.Time       `json:"created_at"`
	UpdatedAt   time.Time       `json:"updated_at"`
}

// NewJob is the client-supplied part of a job.
type NewJob struct {
	Queue       string          `json:"queue"`
	Kind        string          `json:"kind"`
	Payload     json.RawMessage `json:"payload"`
	MaxAttempts int             `json:"max_attempts"`
	RunAt       time.Time       `json:"run_at"`
	CallbackURL string          `json:"callback_url"`
}

// ListFilter narrows a listing. Empty fields match everything.
type ListFilter struct {
	Queue  string
	Status Status
	Limit  int
}

// Validate checks the job and fills in defaults.
func (n *NewJob) Validate() error {
	if !namePattern.MatchString(n.Queue) {
		return fmt.Errorf("%w: queue must match %s", ErrInvalid, namePattern)
	}
	if !namePattern.MatchString(n.Kind) {
		return fmt.Errorf("%w: kind must match %s", ErrInvalid, namePattern)
	}
	if len(n.Payload) == 0 {
		n.Payload = json.RawMessage(`{}`)
	}
	if len(n.Payload) > MaxPayloadBytes {
		return fmt.Errorf("%w: payload is larger than %d bytes", ErrInvalid, MaxPayloadBytes)
	}
	if !json.Valid(n.Payload) {
		return fmt.Errorf("%w: payload is not valid JSON", ErrInvalid)
	}
	if n.MaxAttempts == 0 {
		n.MaxAttempts = DefaultMaxAttempts
	}
	if n.MaxAttempts < 1 || n.MaxAttempts > MaxMaxAttempts {
		return fmt.Errorf("%w: max_attempts must be from 1 to %d", ErrInvalid, MaxMaxAttempts)
	}
	if n.CallbackURL != "" {
		u, err := url.Parse(n.CallbackURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("%w: callback_url must be an absolute http(s) URL", ErrInvalid)
		}
	}
	return nil
}

// Valid reports whether s is a known status.
func (s Status) Valid() bool {
	switch s {
	case StatusQueued, StatusRunning, StatusSucceeded, StatusFailed, StatusDead:
		return true
	}
	return false
}
