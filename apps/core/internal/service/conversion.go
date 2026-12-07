package service

import (
	"fmt"
	"sync"

	"caorushizi.cn/mediago/internal/api/sse"
	"caorushizi.cn/mediago/internal/db"
	"caorushizi.cn/mediago/internal/db/repo"
	"caorushizi.cn/mediago/internal/logger"
)

const maxConcurrentConversions = 2

// ConversionService is the business logic layer for conversion records.
type ConversionService struct {
	repo         *repo.ConversionRepository
	converter    *Converter
	hub          *sse.Hub
	confinedRoot func() string

	mu      sync.Mutex
	running map[int64]bool
	stopped map[int64]bool
	sem     chan struct{}
}

// NewConversionService creates a ConversionService.
// When confinedRoot returns a non-empty directory (server/Docker mode),
// conversion inputs are strictly confined to that root.
func NewConversionService(repo *repo.ConversionRepository, converter *Converter, hub *sse.Hub, confinedRoot func() string) *ConversionService {
	return &ConversionService{
		repo:         repo,
		converter:    converter,
		hub:          hub,
		confinedRoot: confinedRoot,
		running:      make(map[int64]bool),
		stopped:      make(map[int64]bool),
		sem:          make(chan struct{}, maxConcurrentConversions),
	}
}

func (s *ConversionService) rootDir() string {
	if s.confinedRoot == nil {
		return ""
	}
	return s.confinedRoot()
}

// Close cancels all running conversions.
func (s *ConversionService) Close() {
	if s.converter != nil {
		s.converter.StopAll()
	}
}

// AddConversionInput holds the input for adding a conversion record.
type AddConversionInput struct {
	Name         *string `json:"name"`
	Path         string  `json:"path"`
	OutputFormat string  `json:"outputFormat"`
	Quality      string  `json:"quality"`
}

// ConversionPaginatedResult holds the paginated result.
type ConversionPaginatedResult struct {
	Total int64            `json:"total"`
	List  []*db.Conversion `json:"list"`
}

// GetConversions retrieves conversion records with pagination.
func (s *ConversionService) GetConversions(current, pageSize int) (*ConversionPaginatedResult, error) {
	result, err := s.repo.FindWithPagination(current, pageSize)
	if err != nil {
		return nil, err
	}
	return &ConversionPaginatedResult{
		Total: result.Total,
		List:  result.Items,
	}, nil
}

// AddConversion adds a conversion record after validating path, format, and quality.
func (s *ConversionService) AddConversion(input *AddConversionInput) (*db.Conversion, error) {
	validatedPath, validatedFormat, validatedQuality, err := ValidateConversionRequest(
		input.Path,
		input.OutputFormat,
		input.Quality,
		s.rootDir(),
	)
	if err != nil {
		return nil, err
	}
	conv := &db.Conversion{
		Name:         input.Name,
		Path:         validatedPath,
		OutputFormat: validatedFormat,
		Quality:      validatedQuality,
		Status:       "pending",
	}
	return s.repo.Create(conv)
}

// DeleteConversion stops any active conversion and removes the record.
func (s *ConversionService) DeleteConversion(id int64) error {
	s.mu.Lock()
	if s.running[id] {
		s.stopped[id] = true
	}
	s.mu.Unlock()
	s.converter.Stop(id)
	return s.repo.Delete(id)
}

// FindByIDOrFail looks up a conversion record by ID, returning an error if not found.
func (s *ConversionService) FindByIDOrFail(id int64) (*db.Conversion, error) {
	return s.repo.FindByIDOrFail(id)
}

// StartConversion begins an ffmpeg conversion for the given record.
func (s *ConversionService) StartConversion(id int64) error {
	s.mu.Lock()
	if s.running[id] {
		s.mu.Unlock()
		return fmt.Errorf("conversion %d is already running", id)
	}
	conv, err := s.repo.FindByIDOrFail(id)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	if conv.Status != "pending" && conv.Status != "failed" {
		s.mu.Unlock()
		return fmt.Errorf("conversion %d is not in a startable state (status: %s)", id, conv.Status)
	}

	if err := s.repo.UpdateStatus(id, "converting", 0, "", nil); err != nil {
		s.mu.Unlock()
		return err
	}
	s.running[id] = true
	delete(s.stopped, id)
	s.mu.Unlock()

	s.hub.Broadcast("conversion-start", map[string]any{"id": id})

	go func() {
		s.sem <- struct{}{}
		defer func() {
			<-s.sem
			s.mu.Lock()
			delete(s.running, id)
			delete(s.stopped, id)
			s.mu.Unlock()
		}()

		s.mu.Lock()
		wasStopped := s.stopped[id]
		s.mu.Unlock()
		if wasStopped {
			return
		}

		lastPct := -1
		outputPath, convErr := s.converter.Start(id, conv.Path, conv.OutputFormat, conv.Quality, s.rootDir(), func(progress int) {
			if progress == lastPct {
				return
			}
			lastPct = progress
			_ = s.repo.UpdateStatus(id, "converting", progress, "", nil)
			s.hub.Broadcast("conversion-progress", map[string]any{"id": id, "progress": progress})
		})

		s.mu.Lock()
		userStopped := s.stopped[id]
		s.mu.Unlock()
		if userStopped {
			return
		}

		if convErr != nil {
			errMsg := convErr.Error()
			_ = s.repo.UpdateStatus(id, "failed", 0, "", &errMsg)
			s.hub.Broadcast("conversion-failed", map[string]any{"id": id, "error": errMsg})
			logger.Errorf("Conversion %d failed: %v", id, convErr)
			return
		}

		_ = s.repo.UpdateStatus(id, "done", 100, outputPath, nil)
		s.hub.Broadcast("conversion-success", map[string]any{"id": id, "outputPath": outputPath})
		logger.Infof("Conversion %d completed: %s", id, outputPath)
	}()

	return nil
}

// StopConversion cancels a running conversion.
func (s *ConversionService) StopConversion(id int64) error {
	s.mu.Lock()
	s.stopped[id] = true
	s.mu.Unlock()
	s.converter.Stop(id)
	errMsg := "cancelled by user"
	if err := s.repo.UpdateStatus(id, "failed", 0, "", &errMsg); err != nil {
		return err
	}
	s.hub.Broadcast("conversion-stop", map[string]any{"id": id})
	return nil
}
