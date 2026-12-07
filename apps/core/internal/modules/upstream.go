package modules

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const maxBinarySize = 512 << 20
const releaseCacheTTL = 10 * time.Minute

var errPlatform = errors.New("the upstream release has no asset for this platform")

type githubAsset struct {
	Name   string `json:"name"`
	State  string `json:"state"`
	Digest string `json:"digest"`
	Size   int64  `json:"size"`
}

type githubRelease struct {
	Tag        string        `json:"tag_name"`
	Draft      bool          `json:"draft"`
	Prerelease bool          `json:"prerelease"`
	Assets     []githubAsset `json:"assets"`
}

type cachedGitHubRelease struct {
	release   *githubRelease
	expiresAt time.Time
}

type upstreamPackage struct {
	repo, tag, asset string
	size             int64
	archiveSHA       string
	checksumAsset    string
	pinnedBinarySHA  string
}

type release struct {
	version
	upstream *upstreamPackage
}

func repository(tool definition, platform string) string {
	switch tool.id {
	case "N_m3u8DL-RE":
		return "nilaoda/N_m3u8DL-RE"
	case "BBDown":
		return "nilaoda/BBDown"
	case "aria2":
		return "AnInsomniacy/aria2-next"
	case "deno":
		return "denoland/deno"
	case "ffmpeg":
		if strings.HasPrefix(platform, "docker-") {
			return "jellyfin/jellyfin-ffmpeg"
		}
		return "eugeneware/ffmpeg-static"
	case "mediago":
		return "mediago-dev/mediago-core"
	default:
		return ""
	}
}

func upstreamVersion(tool definition, platform, tag string) (version, error) {
	label := strings.TrimPrefix(tag, "v")
	if tool.id == "ffmpeg" && !strings.HasPrefix(platform, "docker-") {
		var ok bool
		label, ok = strings.CutPrefix(tag, "b")
		if !ok {
			return version{}, fmt.Errorf("invalid FFmpeg binary release tag %q", tag)
		}
	}
	v := version{Tag: label}
	if !v.valid() {
		return version{}, fmt.Errorf("invalid %s release tag %q", tool.id, tag)
	}
	return v, nil
}

var assetBuildDate = regexp.MustCompile(`_[0-9]{8}([_.])`)

// Match complete upstream names so a Linux musl, Windows x86 or debug asset
// cannot accidentally be selected for a different build.
func matchesAsset(tool definition, platform, tag, name string) bool {
	host, arch, _ := strings.Cut(strings.TrimPrefix(platform, "docker-"), "-")
	osName := map[string]string{"darwin": "osx", "linux": "linux", "win32": "win"}[host]
	if osName == "" || (arch != "x64" && arch != "arm64") {
		return false
	}
	rid := osName + "-" + arch
	ext := ".tar.gz"
	if host == "win32" {
		ext = ".zip"
	}
	v := strings.TrimPrefix(tag, "v")
	switch tool.id {
	case "N_m3u8DL-RE":
		return assetBuildDate.ReplaceAllString(name, "$1") == "N_m3u8DL-RE_"+tag+"_"+rid+ext
	case "BBDown":
		return assetBuildDate.ReplaceAllString(name, "$1") == "BBDown_"+v+"_"+rid+".zip"
	case "aria2":
		system := map[string]string{"darwin": "macos", "linux": "linux", "win32": "windows"}[host]
		machine := "x86_64"
		if arch == "arm64" {
			machine = "arm64"
			if host == "linux" {
				machine = "aarch64"
			}
		}
		suffix := ""
		if host == "win32" {
			suffix = ".exe"
		}
		return name == "aria2-next-"+v+"-"+system+"-"+machine+suffix
	case "deno":
		target := map[string]string{"darwin": "apple-darwin", "linux": "unknown-linux-gnu", "win32": "pc-windows-msvc"}[host]
		machine := map[string]string{"arm64": "aarch64", "x64": "x86_64"}[arch]
		return name == "deno-"+machine+"-"+target+".zip"
	case "ffmpeg":
		if strings.HasPrefix(platform, "docker-") {
			target := map[string]string{"x64": "linux64", "arm64": "linuxarm64"}[arch]
			return name == "jellyfin-ffmpeg_"+v+"_portable_"+target+"-gpl.tar.xz"
		}
		return name == "ffmpeg-"+platform+".gz"
	case "mediago":
		if host == "win32" {
			host = "windows"
		}
		if arch == "x64" {
			arch = "amd64"
		}
		return name == "mediago-"+tag+"-"+host+"-"+arch+ext
	default:
		return false
	}
}

func expectedFiles(tool definition, platform string) []string {
	if tool.id == "ffmpeg" && strings.HasPrefix(platform, "docker-") {
		return []string{"ffmpeg", "ffprobe"}
	}
	return []string{tool.binary}
}

func validDigest(sum string) bool {
	if len(sum) != sha256.Size*2 {
		return false
	}
	_, err := hex.DecodeString(sum)
	return err == nil
}

func (m *Manager) githubLatestRelease(repo string) (*githubRelease, error) {
	// Serialize REST lookups so a rate limit on one repository also stops
	// queued checks. Downloads and local status reads use independent paths.
	ctx, cancel := context.WithTimeout(m.ctx, 30*time.Second)
	defer cancel()
	select {
	case m.releaseGate <- struct{}{}:
		defer func() { <-m.releaseGate }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	now := time.Now()
	if cached, ok := m.releaseCache[repo]; ok && now.Before(cached.expiresAt) {
		return cached.release, nil
	}
	if now.Before(m.releaseRetryAt) {
		return nil, &githubRateLimitError{retryAt: m.releaseRetryAt}
	}

	raw, err := fetchSmall(ctx, m.client, "https://api.github.com/repos/"+repo+"/releases/latest", 2<<20)
	if err != nil {
		var limit *githubRateLimitError
		if errors.As(err, &limit) {
			if limit.fallback {
				m.releaseBackoff = min(time.Hour, max(time.Minute, 2*m.releaseBackoff))
				limit.retryAt = time.Now().Add(m.releaseBackoff)
			} else {
				m.releaseBackoff = 0
			}
			m.releaseRetryAt = limit.retryAt
		}
		return nil, err
	}
	var latest githubRelease
	if err := json.Unmarshal(raw, &latest); err != nil || latest.Tag == "" || latest.Draft || latest.Prerelease {
		return nil, fmt.Errorf("invalid upstream release for %s", repo)
	}
	m.releaseRetryAt, m.releaseBackoff = time.Time{}, 0
	m.releaseCache[repo] = cachedGitHubRelease{release: &latest, expiresAt: time.Now().Add(releaseCacheTTL)}
	return &latest, nil
}

func (m *Manager) latestUpstream(tool definition) (*release, error) {
	platform := m.platform(tool)
	repo := repository(tool, platform)
	if repo == "" {
		return nil, errPlatform
	}
	latest, err := m.githubLatestRelease(repo)
	if err != nil {
		return nil, err
	}
	v, err := upstreamVersion(tool, platform, latest.Tag)
	if err != nil {
		return nil, err
	}
	var selected *githubAsset
	for i := range latest.Assets {
		a := &latest.Assets[i]
		if a.State != "uploaded" || !matchesAsset(tool, platform, latest.Tag, a.Name) {
			continue
		}
		// Multiple dated builds can belong to the same release.
		if selected == nil || a.Name > selected.Name {
			selected = a
		}
	}
	if selected == nil {
		return nil, errPlatform
	}
	if selected.Size <= 0 || selected.Size > maxBinarySize {
		return nil, fmt.Errorf("invalid download size for %s", selected.Name)
	}
	pkg := &upstreamPackage{repo: repo, tag: latest.Tag, asset: selected.Name, size: selected.Size}
	if selected.Digest != "" {
		sum, ok := strings.CutPrefix(selected.Digest, "sha256:")
		if !ok || !validDigest(sum) {
			return nil, fmt.Errorf("invalid upstream SHA-256 for %s", selected.Name)
		}
		pkg.archiveSHA = strings.ToLower(sum)
	} else {
		// Older GitHub uploads have no archive digest. Prefer an upstream
		// checksum file, or the exact executable pin shipped by MediaGo.
		for _, a := range latest.Assets {
			if a.State == "uploaded" && (a.Name == selected.Name+".sha256sum" ||
				a.Name == "aria2-next-"+v.Tag+"-checksums.sha256" || a.Name == "checksums.txt" || a.Name == "SHA256SUMS") {
				pkg.checksumAsset = a.Name
				break
			}
		}
		pkg.pinnedBinarySHA = m.pins[tool.id].binaryChecksum(platform, latest.Tag, selected.Name)
	}
	return &release{version: v, upstream: pkg}, nil
}

func (p *upstreamPackage) url(name string) string {
	return "https://github.com/" + p.repo + "/releases/download/" + url.PathEscape(p.tag) + "/" + url.PathEscape(name)
}

func (p *upstreamPackage) archiveChecksum(ctx context.Context, client *http.Client) (string, error) {
	if p.archiveSHA != "" {
		return p.archiveSHA, nil
	}
	if p.checksumAsset != "" {
		data, err := fetchSmall(ctx, client, p.url(p.checksumAsset), 512<<10)
		if err != nil {
			return "", err
		}
		for line := range strings.SplitSeq(string(data), "\n") {
			fields := strings.Fields(line)
			if len(fields) == 0 || !validDigest(fields[0]) {
				continue
			}
			if (len(fields) == 1 && p.checksumAsset == p.asset+".sha256sum") ||
				(len(fields) == 2 && strings.TrimPrefix(strings.TrimPrefix(fields[1], "*"), "./") == p.asset) {
				return strings.ToLower(fields[0]), nil
			}
		}
		return "", fmt.Errorf("upstream checksum file has no SHA-256 for %s", p.asset)
	}
	if p.pinnedBinarySHA == "" {
		return "", fmt.Errorf("no upstream SHA-256 or bundled checksum is available for %s", p.asset)
	}
	return "", nil
}
