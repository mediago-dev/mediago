package modules

import (
	"errors"
	"fmt"
	"sync"

	"caorushizi.cn/mediago/internal/logger"
)

// Both components use their own upstream releases and existing installation
// records. The job and its progress belong to the visible yt-dlp entry.
func (m *Manager) runYtDlp(primary, dependency *state, action string) {
	type componentRelease struct {
		component *state
		release   *release
		err       error
	}
	// Both actions check the same upstreams. An update installs the runtime first.
	checked := []componentRelease{{component: dependency}, {component: primary}}
	var checks sync.WaitGroup
	for i := range checked {
		entry := &checked[i]
		checks.Go(func() { entry.release, entry.err = m.check(entry.component.tool) })
	}
	checks.Wait()
	var pending []componentRelease
	var failures []error
	for _, entry := range checked {
		if entry.err != nil {
			failures = append(failures, fmt.Errorf("%s: %w", entry.component.tool.id, entry.err))
			continue
		}
		m.mu.Lock()
		entry.component.latest = entry.release
		newer := entry.release.version.newerThan(entry.component.tool, m.currentLocked(entry.component))
		m.mu.Unlock()
		if newer {
			pending = append(pending, entry)
		}
	}

	installedCount := 0
	if action == "update" {
		for i, entry := range pending {
			reportProgress := func(n int) {
				m.mu.Lock()
				defer m.mu.Unlock()
				primary.phase = "installing"
				primary.progress = (i*100 + n) / len(pending)
			}
			reportProgress(0)
			active, err := m.install(entry.component.tool, entry.release, reportProgress)
			if err != nil {
				failures = append(failures, fmt.Errorf("%s: %w", entry.component.tool.id, err))
				continue
			}
			m.mu.Lock()
			entry.component.active = active
			m.mu.Unlock()
			installedCount++
		}
	}

	err := errors.Join(failures...)
	if err != nil {
		logger.Warnf("yt-dlp %s: %v", action, err)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.ytDlpAction = ""
	primary.phase = "idle"
	if err != nil {
		primary.phase, primary.lastError = "error", err
		if action == "check" {
			primary.updateResult = "checkFailed"
		} else if installedCount > 0 {
			primary.updateResult = "partial"
		}
	} else if installedCount > 0 {
		primary.progress, primary.updateResult = 100, "updated"
	} else if len(pending) == 0 {
		primary.updateResult = "current"
	}
}
