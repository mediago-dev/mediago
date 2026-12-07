package modules

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"golang.org/x/mod/semver"
)

type version struct {
	Tag string `json:"version"`
}

type bundlePin struct {
	version
	Assets map[string]string `json:"assets"`
	SHA256 map[string]string `json:"sha256"`
}

func (p bundlePin) binaryChecksum(platform, tag, asset string) string {
	if p.Tag == tag && p.Assets[platform] == asset && validDigest(p.SHA256[platform]) {
		return strings.ToLower(p.SHA256[platform])
	}
	return ""
}

var versionNumber = regexp.MustCompile(`[0-9]+(?:\.[0-9]+)+(?:[-+][[:alnum:].-]+)?`)
var numberPrefix = regexp.MustCompile(`^[0-9]+(?:\.[0-9]+)*`)

func (v version) valid() bool {
	return v.Tag != "" && len(v.Tag) <= 96 && semver.IsValid("v"+v.Tag)
}

func (v version) newerThan(tool definition, current version) bool {
	if tool.id == "yt-dlp" {
		return newer(v.Tag, current.Tag)
	}
	if !v.valid() {
		return false
	}
	if !current.valid() {
		return true
	}
	next, previous := v.Tag, current.Tag
	if tool.id == "ffmpeg" {
		// Jellyfin's numeric suffix is a distribution revision, after the
		// corresponding FFmpeg version (not a SemVer prerelease).
		next, previous = numberPrefix.FindString(next), numberPrefix.FindString(previous)
	}
	if cmp := semver.Compare("v"+next, "v"+previous); cmp != 0 {
		return cmp > 0
	}
	if tool.id == "ffmpeg" {
		revision := func(tag, base string) int {
			n, _ := strconv.Atoi(strings.TrimPrefix(strings.TrimPrefix(tag, base), "-"))
			return n
		}
		a, b := revision(v.Tag, next), revision(current.Tag, previous)
		if a != b {
			return a > b
		}
	}
	return false
}

func probeVersion(ctx context.Context, binary, flag string) string {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, binary, flag).Output()
	if err != nil {
		return ""
	}
	first, _, _ := strings.Cut(strings.TrimSpace(string(out)), "\n")
	if flag == "-version" {
		fields := strings.Fields(first)
		name := strings.TrimSuffix(filepath.Base(binary), ".exe")
		if len(fields) < 3 || fields[0] != name || fields[1] != "version" {
			return ""
		}
		return fields[2]
	}
	return versionNumber.FindString(first)
}

func matchesBanner(tool definition, reported, tag string) bool {
	if tool.id == "yt-dlp" {
		return reported == tag && validTag(tag)
	}
	base := numberPrefix.FindString(strings.TrimPrefix(reported, "n"))
	return base != "" && semver.Compare("v"+base, "v"+numberPrefix.FindString(tag)) == 0
}

func bundledJellyfinVersion(bundle string) string {
	if runtime.GOOS != "linux" {
		return ""
	}
	data, err := os.ReadFile(filepath.Join(bundle, "..", "licenses", "ffmpeg", "BUILD-INFO"))
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(data), "\n") {
		if value, ok := strings.CutPrefix(line, "Jellyfin FFmpeg: "); ok {
			tag := strings.TrimSpace(value)
			if (version{Tag: tag}).valid() {
				return tag
			}
		}
	}
	return ""
}

func (m *Manager) bundlePins() map[string]bundlePin {
	var pins map[string]bundlePin
	if raw, err := os.ReadFile(filepath.Join(m.bundle, "runtime-deps.json")); err == nil && json.Unmarshal(raw, &pins) == nil {
		return pins
	}
	// Development trees produced by deps:download already record the tag.
	var saved struct {
		Tools map[string]struct {
			version
			Asset  string `json:"asset"`
			SHA256 string `json:"sha256"`
		} `json:"tools"`
	}
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(m.bundle), ".state", filepath.Base(m.bundle)+".json"))
	if err != nil || json.Unmarshal(raw, &saved) != nil {
		return nil
	}
	pins = make(map[string]bundlePin, len(saved.Tools))
	platform := filepath.Base(m.bundle)
	for name, record := range saved.Tools {
		pins[name] = bundlePin{version: record.version, Assets: map[string]string{platform: record.Asset}, SHA256: map[string]string{platform: record.SHA256}}
	}
	return pins
}

func (m *Manager) bundleVersion(tool definition, reported string) version {
	if reported == "" {
		return version{}
	}
	if tool.id == "yt-dlp" {
		return version{Tag: reported}
	}
	pin := m.pins[tool.id]
	pinned := version{Tag: strings.TrimPrefix(strings.TrimPrefix(pin.Tag, "b"), "v")}
	if tool.id == "ffmpeg" && m.jellyfinVersion != "" {
		pinned = version{Tag: m.jellyfinVersion}
	}
	if pinned.valid() && matchesBanner(tool, reported, pinned.Tag) {
		return pinned
	}
	if tool.id == "ffmpeg" && m.jellyfinVersion == "" && pinned.valid() {
		sum := pin.SHA256[m.platform(tool)]
		if validDigest(sum) && matchesFiles(m.bundle, map[string]string{tool.binary: sum}) {
			return pinned
		}
	}
	if v := (version{Tag: reported}); v.valid() {
		return v
	}
	return version{Tag: numberPrefix.FindString(reported)}
}
