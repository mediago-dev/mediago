package modules

import (
	"context"
	"crypto/sha256"
	"debug/buildinfo"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	goversion "go/version"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

// Version, Sums and Signature preserve the original yt-dlp receipt format.
type installation struct {
	Version   string           `json:"version"`
	Sums      []byte           `json:"sums,omitempty"`
	Signature []byte           `json:"signature,omitempty"`
	Upstream  *upstreamReceipt `json:"upstream,omitempty"`
	Directory string           `json:"directory,omitempty"`
}

type upstreamReceipt struct {
	Repo          string            `json:"repo"`
	Tag           string            `json:"tag"`
	Asset         string            `json:"asset"`
	ArchiveSHA256 string            `json:"archiveSha256"`
	Files         map[string]string `json:"files"`
}

type installed struct {
	version
	files          map[string]string
	path, reported string
}

func executableFile(path string) bool {
	info, err := os.Lstat(path)
	return err == nil && info.Mode().IsRegular() && (runtime.GOOS == "windows" || info.Mode().Perm()&0o111 != 0)
}

func matchesFiles(dir string, files map[string]string) bool {
	for name, sum := range files {
		path := filepath.Join(dir, filename(name))
		if !executableFile(path) {
			return false
		}
		file, err := os.Open(path)
		if err != nil {
			return false
		}
		hash := sha256.New()
		_, err = io.Copy(hash, file)
		file.Close()
		if err != nil || hex.EncodeToString(hash.Sum(nil)) != sum {
			return false
		}
	}
	return true
}

func (record *installation) fileChecksums(tool definition, platform string) (map[string]string, error) {
	if tool.id == "yt-dlp" {
		if !validTag(record.Version) {
			return nil, ErrVersion
		}
		sum, err := record.checksum(assetName())
		if err != nil {
			return nil, err
		}
		return map[string]string{tool.binary: sum}, nil
	}
	source := record.Upstream
	if source == nil || source.Repo != repository(tool, platform) || !validDigest(source.ArchiveSHA256) {
		return nil, errors.New("invalid upstream installation receipt")
	}
	v, err := upstreamVersion(tool, platform, source.Tag)
	if err != nil || v.Tag != record.Version || !matchesAsset(tool, platform, source.Tag, source.Asset) {
		return nil, ErrVersion
	}
	expected := expectedFiles(tool, platform)
	if len(source.Files) != len(expected) {
		return nil, errors.New("incomplete upstream installation receipt")
	}
	for _, name := range expected {
		if !validDigest(source.Files[name]) {
			return nil, fmt.Errorf("invalid installed checksum for %s", name)
		}
	}
	return source.Files, nil
}

var installationDirectory = regexp.MustCompile(`^[0-9a-f]{64}(?:-[0-9]{1,20})?$`)

func (m *Manager) savedInstallation(tool definition, bundled version) *installed {
	file, err := os.Open(m.recordPath(tool))
	if err != nil {
		return nil
	}
	defer file.Close()
	raw, err := limitedBytes(file, 256<<10)
	var record installation
	if err != nil || json.Unmarshal(raw, &record) != nil {
		return nil
	}
	v := version{Tag: record.Version}
	if !v.newerThan(tool, bundled) {
		return nil
	}
	files, err := record.fileChecksums(tool, m.platform(tool))
	if err != nil {
		return nil
	}
	dir := record.Directory
	if dir == "" && tool.id == "yt-dlp" {
		dir = record.Version // legacy yt-dlp installations were stored by release tag
	} else if !installationDirectory.MatchString(dir) {
		return nil
	}
	path := filepath.Join(m.toolRoot(tool), dir)
	if !matchesFiles(path, files) {
		return nil
	}
	reported, err := m.probeInstallation(m.ctx, tool, v, path)
	if err != nil {
		return nil
	}
	return &installed{version: v, files: files, path: path, reported: reported}
}

// An upstream engine must retain the bundled engine's Go security fixes.
func checkEngineToolchain(binary, bundled string) error {
	info, err := buildinfo.ReadFile(binary)
	if err != nil || !goversion.IsValid(info.GoVersion) {
		return errors.New("could not identify the upstream MediaGo engine build")
	}
	if info.Path != "github.com/caorushizi/mediago-core/cmd/mediago" && info.Path != "github.com/mediago-dev/mediago-core/cmd/mediago" {
		return errors.New("upstream package does not contain the MediaGo download engine")
	}
	current, err := buildinfo.ReadFile(bundled)
	if err == nil && goversion.IsValid(current.GoVersion) && goversion.Compare(info.GoVersion, current.GoVersion) < 0 {
		return fmt.Errorf("upstream MediaGo engine uses %s; bundled engine uses %s", info.GoVersion, current.GoVersion)
	}
	return nil
}

func (m *Manager) probeInstallation(ctx context.Context, tool definition, v version, dir string) (string, error) {
	path := filepath.Join(dir, filename(tool.binary))
	if tool.id == "mediago" {
		if err := checkEngineToolchain(path, filepath.Join(m.bundle, filename(tool.binary))); err != nil {
			return "", err
		}
	}
	reported := probeVersion(ctx, path, tool.flag)
	// ffmpeg-static groups builds from several providers under one release
	// tag. Individual providers may identify the binary by its Git revision.
	staticFFmpeg := tool.id == "ffmpeg" && m.jellyfinVersion == ""
	if reported == "" || (!staticFFmpeg && !matchesBanner(tool, reported, v.Tag)) {
		return "", fmt.Errorf("%s version check failed (expected %s, reported %q)", tool.id, v.Tag, reported)
	}
	if tool.id == "ffmpeg" && m.jellyfinVersion != "" {
		actual := probeVersion(ctx, filepath.Join(dir, filename("ffprobe")), "-version")
		if !matchesBanner(tool, actual, v.Tag) {
			return "", fmt.Errorf("ffprobe version check failed (expected %s, reported %q)", v.Tag, actual)
		}
	}
	return reported, nil
}

func (m *Manager) prepareInstallation(ctx context.Context, tool definition, checked *release, stage, payload string, progress func(int)) (installation, map[string]string, error) {
	if tool.id == "yt-dlp" {
		base := releasesURL + checked.Tag + "/"
		record, err := fetchReceipt(ctx, m.client, base, checked.Tag)
		if err != nil {
			return record, nil, err
		}
		sum, err := record.checksum(assetName())
		if err != nil {
			return record, nil, err
		}
		path := filepath.Join(payload, filename(tool.binary))
		if _, err := downloadArtifact(ctx, m.client, base+assetName(), path, sum, 0, 256<<20, progress); err != nil {
			return record, nil, err
		}
		return record, map[string]string{tool.binary: sum}, os.Chmod(path, 0o755)
	}
	record := installation{Version: checked.Tag}
	pkg := checked.upstream
	expected, err := pkg.archiveChecksum(ctx, m.client)
	if err != nil {
		return record, nil, err
	}
	archive := filepath.Join(stage, "download")
	sum, err := downloadArtifact(ctx, m.client, pkg.url(pkg.asset), archive, expected, pkg.size, maxBinarySize, progress)
	if err != nil {
		return record, nil, err
	}
	files, err := unpack(pkg, archive, payload, expectedFiles(tool, m.platform(tool)))
	if err != nil {
		return record, nil, err
	}
	record.Upstream = &upstreamReceipt{Repo: pkg.repo, Tag: pkg.tag, Asset: pkg.asset, ArchiveSHA256: sum, Files: files}
	return record, files, nil
}

func (m *Manager) install(tool definition, checked *release, progress func(int)) (*installed, error) {
	ctx, cancel := context.WithTimeout(m.ctx, 10*time.Minute)
	defer cancel()
	root := m.toolRoot(tool)
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, err
	}
	stage, err := os.MkdirTemp(root, ".install-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(stage)
	payload := filepath.Join(stage, "payload")
	if err := os.Mkdir(payload, 0o700); err != nil {
		return nil, err
	}
	record, files, err := m.prepareInstallation(ctx, tool, checked, stage, payload, progress)
	if err != nil {
		return nil, err
	}
	reported, err := m.probeInstallation(ctx, tool, checked.version, payload)
	if err != nil {
		return nil, err
	}
	// Hash the full set, including ffprobe when paired. Go sorts JSON map keys.
	data, err := json.Marshal(files)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(data)
	record.Directory = hex.EncodeToString(sum[:])
	dest := filepath.Join(root, record.Directory)
	if !matchesFiles(dest, files) {
		if _, err := os.Lstat(dest); err == nil {
			// Existing jobs may still hold this directory.
			record.Directory += "-" + strings.TrimPrefix(filepath.Base(stage), ".install-")
			dest = filepath.Join(root, record.Directory)
		}
		if err := os.Rename(payload, dest); err != nil {
			return nil, err
		}
	}
	raw, err := json.Marshal(&record)
	if err != nil {
		return nil, err
	}
	stateFile := filepath.Join(stage, "active.json")
	if err := os.WriteFile(stateFile, raw, 0o600); err != nil {
		return nil, err
	}
	if err := os.Rename(stateFile, m.recordPath(tool)); err != nil {
		return nil, err
	}
	return &installed{version: checked.version, files: files, path: dest, reported: reported}, nil
}
