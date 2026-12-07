// Package modules selects the executables used by each download and installs
// verified releases in the Core's writable configuration directory.
package modules

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

type definition struct{ id, binary, flag string }

var tools = []definition{
	{"yt-dlp", "yt-dlp", "--version"},
	{"N_m3u8DL-RE", "N_m3u8DL-RE", "--version"},
	{"BBDown", "BBDown", "--help"},
	{"aria2", "aria2c", "--version"},
	{"deno", "deno", "--version"},
	{"ffmpeg", "ffmpeg", "-version"},
	{"mediago", "mediago", "--version"},
}

func Known(id string) bool {
	for _, tool := range tools {
		if tool.id == id {
			return true
		}
	}
	return false
}

type Module struct {
	ID                 string `json:"id"`
	Version            string `json:"version"`
	PackageVersion     string `json:"packageVersion,omitempty"`
	Source             string `json:"source"`
	CanUpdate          bool   `json:"canUpdate"`
	CanRestore         bool   `json:"canRestore,omitempty"`
	ChecksDependencies bool   `json:"checksDependencies,omitempty"`
	UpdateResult       string `json:"updateResult,omitempty"`
	LatestVersion      string `json:"latestVersion,omitempty"`
	UpdateAvailable    bool   `json:"updateAvailable"`
	Phase              string `json:"phase"`
	Progress           int    `json:"progress"`
	Error              string `json:"error,omitempty"`
	RetryAt            int64  `json:"retryAt,omitempty"`
	Availability       string `json:"availability,omitempty"`
}

type Status struct {
	Modules []Module `json:"modules"`
}

type state struct {
	tool                definition
	bundled             version
	reported            string
	active              *installed
	latest              *release
	phase, availability string
	lastError           error
	updateResult        string
	progress            int
}

type Manager struct {
	bundle, root    string
	jellyfinVersion string
	client          *http.Client
	ctx             context.Context
	cancel          context.CancelFunc
	wg              sync.WaitGroup
	loadVersions    sync.Once
	pins            map[string]bundlePin
	mu              sync.Mutex
	states          map[string]*state
	ytDlpAction     string
	releaseGate     chan struct{}
	releaseCache    map[string]cachedGitHubRelease
	releaseRetryAt  time.Time
	releaseBackoff  time.Duration
}

func New(bundle, config string) *Manager {
	ctx, cancel := context.WithCancel(context.Background())
	bundle, _ = filepath.Abs(bundle)
	root, _ := filepath.Abs(filepath.Join(config, "runtime-deps"))
	m := &Manager{
		bundle: bundle, root: root, ctx: ctx, cancel: cancel,
		states:          make(map[string]*state),
		releaseGate:     make(chan struct{}, 1),
		releaseCache:    make(map[string]cachedGitHubRelease),
		jellyfinVersion: bundledJellyfinVersion(bundle),
		client:          &http.Client{CheckRedirect: allowReleaseRedirect},
	}
	for _, tool := range tools {
		m.states[tool.id] = &state{tool: tool, phase: "idle"}
	}
	// A clean installation need not launch seven tools until Settings is opened.
	for _, tool := range tools {
		if _, err := os.Stat(m.recordPath(tool)); err == nil {
			m.ensureVersions()
			break
		}
	}
	return m
}

func allowReleaseRedirect(req *http.Request, via []*http.Request) error {
	host := req.URL.Hostname()
	if len(via) >= 8 || req.URL.Scheme != "https" || (host != "api.github.com" && host != "github.com" && !strings.HasSuffix(host, ".githubusercontent.com")) {
		return errors.New("unexpected release download redirect")
	}
	return nil
}

func (m *Manager) Close() {
	m.mu.Lock()
	m.cancel()
	m.mu.Unlock()
	m.wg.Wait()
}

func filename(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

func (m *Manager) toolRoot(tool definition) string {
	return filepath.Join(m.root, tool.id, runtime.GOOS+"-"+runtime.GOARCH)
}

func (m *Manager) recordPath(tool definition) string {
	return filepath.Join(m.toolRoot(tool), "active.json")
}

func (m *Manager) ensureVersions() {
	m.loadVersions.Do(func() {
		m.pins = m.bundlePins()
		var wg sync.WaitGroup
		for _, tool := range tools {
			wg.Go(func() {
				reported := probeVersion(m.ctx, filepath.Join(m.bundle, filename(tool.binary)), tool.flag)
				bundled := m.bundleVersion(tool, reported)
				active := m.savedInstallation(tool, bundled)
				m.mu.Lock()
				defer m.mu.Unlock()
				s := m.states[tool.id]
				s.bundled, s.reported, s.active = bundled, reported, active
			})
		}
		wg.Wait()
	})
}

// Each path is immutable for the lifetime of a job, including after restore.
func (m *Manager) Path(name string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, s := range m.states {
		if s.tool.binary != name && !(s.tool.id == "ffmpeg" && name == "ffprobe") {
			continue
		}
		if active := m.activeLocked(s); active != nil {
			if _, ok := active.files[name]; ok {
				return filepath.Join(active.path, filename(name))
			}
		}
		break
	}
	return filepath.Join(m.bundle, filename(name))
}

func (m *Manager) activeLocked(s *state) *installed {
	if s.active != nil {
		for name := range s.active.files {
			if !executableFile(filepath.Join(s.active.path, filename(name))) {
				s.active = nil
				break
			}
		}
	}
	return s.active
}

func (m *Manager) currentLocked(s *state) version {
	if active := m.activeLocked(s); active != nil {
		return active.version
	}
	return s.bundled
}

func (s *state) busy() bool {
	return s.phase == "checking" || s.phase == "installing"
}

func (m *Manager) Status(writable bool) Status {
	m.ensureVersions()
	m.mu.Lock()
	defer m.mu.Unlock()
	status := Status{Modules: make([]Module, 0, len(tools))}
	canUpdate := writable && assetName() != ""
	for _, tool := range tools {
		if tool.id == "deno" {
			continue // yt-dlp manages its JavaScript runtime.
		}
		s := m.states[tool.id]
		current := s.bundled
		item := Module{
			ID: tool.id, Version: s.reported, Source: "bundled", CanUpdate: canUpdate,
			Phase: s.phase, Progress: s.progress, Availability: s.availability,
		}
		if s.lastError != nil {
			item.Error = s.lastError.Error()
			var limit *githubRateLimitError
			if errors.As(s.lastError, &limit) {
				item.RetryAt = limit.retryAt.UnixMilli()
			}
		}
		if active := m.activeLocked(s); active != nil {
			current, item.Version, item.Source = active.version, active.reported, "manual"
		}
		if s.latest != nil {
			item.LatestVersion = s.latest.Tag
			item.UpdateAvailable = s.latest.version.newerThan(tool, current)
		}
		if tool.id == "yt-dlp" {
			dep := m.states["deno"]
			item.CanRestore = item.Source == "manual" || m.activeLocked(dep) != nil
			item.ChecksDependencies = true
			item.UpdateResult = s.updateResult
			if dep.latest != nil && dep.latest.version.newerThan(dep.tool, m.currentLocked(dep)) {
				item.UpdateAvailable = true
			}
			if m.ytDlpAction == "" && !s.busy() && dep.busy() {
				item.Phase, item.Progress = dep.phase, dep.progress
			}
		}
		if current.Tag != item.Version {
			item.PackageVersion = current.Tag
		}
		status.Modules = append(status.Modules, item)
	}
	return status
}

var ErrBusy = errors.New("another operation on this module is in progress")
var ErrVersion = errors.New("check for an available module release before installing it")

func (m *Manager) Start(id, action, requested string) error {
	m.ensureVersions()
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.states[id]
	if s == nil || m.ctx.Err() != nil || assetName() == "" {
		return errors.New("module updates are unavailable on this host")
	}
	if m.ytDlpAction != "" && (id == "yt-dlp" || id == "deno") {
		if id == "yt-dlp" && action == m.ytDlpAction {
			return nil
		}
		return ErrBusy
	}
	if s.busy() {
		if (action == "check" && s.phase == "checking") || (action == "install" && s.phase == "installing" && s.latest != nil && requested == s.latest.Tag) {
			return nil
		}
		return ErrBusy
	}
	if id == "yt-dlp" && (action == "check" || action == "update" || action == "restore") {
		dependency := m.states["deno"]
		if dependency.busy() {
			return ErrBusy
		}
		if action == "restore" {
			return errors.Join(m.restoreLocked(s), m.restoreLocked(dependency))
		}
		m.ytDlpAction = action
		dependency.latest = nil
		s.phase, s.latest, s.progress = "checking", nil, 0
		s.availability, s.lastError, s.updateResult = "", nil, ""
		m.wg.Go(func() { m.runYtDlp(s, dependency, action) })
		return nil
	}
	switch action {
	case "restore":
		return m.restoreLocked(s)
	case "check":
		s.phase, s.latest, s.availability = "checking", nil, ""
	case "install":
		if s.latest == nil || requested != s.latest.Tag {
			return ErrVersion
		}
		current := m.currentLocked(s)
		if !s.latest.version.newerThan(s.tool, current) {
			if current == s.latest.version {
				return nil
			}
			return ErrVersion
		}
		s.phase = "installing"
	default:
		return errors.New("unknown module operation")
	}
	s.lastError, s.updateResult, s.progress = nil, "", 0
	candidate := s.latest
	m.wg.Go(func() { m.run(s, action, candidate) })
	return nil
}

func (m *Manager) restoreLocked(s *state) error {
	if err := os.Remove(m.recordPath(s.tool)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	s.active, s.phase, s.lastError, s.updateResult, s.progress = nil, "idle", nil, "", 0
	return nil
}

func (m *Manager) run(s *state, action string, candidate *release) {
	var err error
	var active *installed
	if action == "check" {
		candidate, err = m.check(s.tool)
	} else {
		active, err = m.install(s.tool, candidate, func(n int) { m.mu.Lock(); s.progress = n; m.mu.Unlock() })
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	s.phase = "idle"
	switch {
	case errors.Is(err, errPlatform):
		s.availability = "unsupported"
	case err != nil:
		s.phase, s.lastError = "error", err
	case action == "check":
		s.latest = candidate
	default:
		s.active, s.progress = active, 100
	}
}

func (m *Manager) check(tool definition) (*release, error) {
	if tool.id == "yt-dlp" {
		tag, err := m.latestYtDlpRelease()
		if err != nil {
			return nil, err
		}
		return &release{version: version{Tag: tag}}, nil
	}
	return m.latestUpstream(tool)
}

func (m *Manager) platform(tool definition) string {
	osName, arch := runtime.GOOS, runtime.GOARCH
	if arch == "amd64" {
		arch = "x64"
	}
	if osName == "windows" {
		osName = "win32"
	}
	if tool.id == "ffmpeg" && m.jellyfinVersion != "" {
		return "docker-" + osName + "-" + arch
	}
	return fmt.Sprintf("%s-%s", osName, arch)
}
