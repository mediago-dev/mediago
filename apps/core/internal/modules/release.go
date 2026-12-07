package modules

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	openpgp "github.com/ProtonMail/go-crypto/openpgp/v2"
)

// yt-dlp's release key, fingerprint AC0CBBE6848D6A873464AF4E57CF65933B5A7581.
//
//go:embed yt-dlp-release-key.asc
var releaseKey string

var releaseTag = regexp.MustCompile(`^[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]{1,6})?$`)

func validTag(tag string) bool {
	if !releaseTag.MatchString(tag) {
		return false
	}
	_, err := time.Parse("2006.01.02", tag[:10])
	return err == nil
}

func newer(tag, current string) bool {
	if !validTag(tag) {
		return false
	}
	if !validTag(current) {
		return true
	}
	if tag[:10] != current[:10] {
		return tag[:10] > current[:10]
	}
	revision := func(version string) int {
		n, _ := strconv.Atoi(strings.TrimPrefix(version[10:], "."))
		return n
	}
	return revision(tag) > revision(current)
}

func assetName() string {
	return map[string]string{
		"darwin/amd64": "yt-dlp_macos", "darwin/arm64": "yt-dlp_macos",
		"linux/amd64": "yt-dlp_linux", "linux/arm64": "yt-dlp_linux_aarch64",
		"windows/amd64": "yt-dlp.exe", "windows/arm64": "yt-dlp_arm64.exe",
	}[runtime.GOOS+"/"+runtime.GOARCH]
}

const releasesURL = "https://github.com/yt-dlp/yt-dlp/releases/download/"

type httpStatusError int

func (s httpStatusError) Error() string {
	return fmt.Sprintf("module release server returned HTTP %d", int(s))
}

type githubRateLimitError struct {
	retryAt  time.Time
	fallback bool
}

func (e *githubRateLimitError) Error() string {
	return "GitHub release request limit reached. Retry after " + e.retryAt.UTC().Format(time.RFC3339)
}

func githubRateLimit(resp *http.Response, now time.Time) *githubRateLimitError {
	if resp.StatusCode != http.StatusTooManyRequests && resp.StatusCode != http.StatusForbidden {
		return nil
	}
	exhausted := resp.Header.Get("X-RateLimit-Remaining") == "0"
	retryAfter := resp.Header.Get("Retry-After")
	if resp.StatusCode == http.StatusForbidden && !exhausted && retryAfter == "" {
		// A secondary limit can be reported only in the API error message.
		var problem struct {
			Message string `json:"message"`
		}
		if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<10)).Decode(&problem); err != nil {
			return nil
		}
		message := strings.ToLower(problem.Message)
		if !strings.Contains(message, "secondary rate limit") && !strings.Contains(message, "api rate limit exceeded") && !strings.Contains(message, "abuse detection mechanism") {
			return nil
		}
	}
	var retryAt time.Time
	if exhausted {
		if reset, err := strconv.ParseInt(resp.Header.Get("X-RateLimit-Reset"), 10, 64); err == nil {
			retryAt = time.Unix(reset, 0)
		}
	}
	var retryAfterTime time.Time
	if seconds, err := strconv.ParseUint(retryAfter, 10, 32); err == nil {
		retryAfterTime = now.Add(time.Duration(seconds) * time.Second)
	} else if date, err := http.ParseTime(retryAfter); err == nil {
		retryAfterTime = date
	}
	if retryAfterTime.After(retryAt) {
		retryAt = retryAfterTime
	}
	if retryAt.After(now) {
		return &githubRateLimitError{retryAt: retryAt}
	}
	return &githubRateLimitError{retryAt: now.Add(time.Minute), fallback: true}
}

func fetch(ctx context.Context, client *http.Client, url string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "MediaGo-Module-Updater")
	req.Header.Set("Accept-Encoding", "identity")
	resp, err := client.Do(req)
	if err != nil {
		// The final redirect can contain a short-lived signed asset URL.
		return nil, fmt.Errorf("could not reach the module release server: %w", networkCause(err))
	}
	if resp.StatusCode != http.StatusOK {
		defer resp.Body.Close()
		if limit := githubRateLimit(resp, time.Now()); limit != nil {
			return nil, limit
		}
		return nil, httpStatusError(resp.StatusCode)
	}
	return resp, nil
}

func networkCause(err error) error {
	if inner := errors.Unwrap(err); inner != nil {
		return inner
	}
	return err
}

func fetchSmall(ctx context.Context, client *http.Client, url string, limit int64) ([]byte, error) {
	resp, err := fetch(ctx, client, url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	return limitedBytes(resp.Body, limit)
}

func limitedBytes(r io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	if int64(len(data)) > limit {
		return nil, errors.New("release metadata exceeds its size limit")
	}
	return data, err
}

func (m *Manager) latestYtDlpRelease() (string, error) {
	release, err := m.githubLatestRelease("yt-dlp/yt-dlp")
	if err != nil {
		return "", err
	}
	if !validTag(release.Tag) {
		return "", errors.New("invalid yt-dlp stable release metadata")
	}
	return release.Tag, nil
}

func fetchReceipt(ctx context.Context, client *http.Client, base, version string) (installation, error) {
	receipt := installation{Version: version}
	var err error
	receipt.Sums, err = fetchSmall(ctx, client, base+"SHA2-256SUMS", 128<<10)
	if err != nil {
		return receipt, err
	}
	receipt.Signature, err = fetchSmall(ctx, client, base+"SHA2-256SUMS.sig", 16<<10)
	return receipt, err
}

func (receipt installation) checksum(asset string) (string, error) {
	keys, err := openpgp.ReadArmoredKeyRing(strings.NewReader(releaseKey))
	if err != nil {
		return "", err
	}
	if _, _, err := openpgp.VerifyDetachedSignature(keys, bytes.NewReader(receipt.Sums), bytes.NewReader(receipt.Signature), nil); err != nil {
		return "", errors.New("invalid yt-dlp release signature")
	}
	for _, line := range strings.Split(string(receipt.Sums), "\n") {
		fields := strings.Fields(line)
		if len(fields) == 2 && fields[1] == asset && len(fields[0]) == sha256.Size*2 {
			if _, err := hex.DecodeString(fields[0]); err == nil {
				return strings.ToLower(fields[0]), nil
			}
		}
	}
	return "", fmt.Errorf("signed release has no checksum for %s", asset)
}

type progressReader struct {
	io.Reader
	total, received int64
	update          func(int)
}

func (r *progressReader) Read(p []byte) (int, error) {
	n, err := r.Reader.Read(p)
	r.received += int64(n)
	if r.total > 0 {
		r.update(int(min(r.received*100/r.total, 99)))
	}
	return n, err
}

func downloadArtifact(ctx context.Context, client *http.Client, url, path, expectedSHA string, expectedSize, limit int64, update func(int)) (string, error) {
	resp, err := fetch(ctx, client, url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.ContentLength > limit || (expectedSize > 0 && resp.ContentLength >= 0 && resp.ContentLength != expectedSize) {
		return "", errors.New("unexpected upstream release asset size")
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}
	hash := sha256.New()
	total := resp.ContentLength
	if expectedSize > 0 {
		total, limit = expectedSize, expectedSize
	}
	reader := &progressReader{Reader: resp.Body, total: total, update: update}
	n, err := io.Copy(io.MultiWriter(f, hash), io.LimitReader(reader, limit+1))
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return "", errors.Join(err, closeErr)
	}
	if n == 0 || n > limit || (expectedSize > 0 && n != expectedSize) {
		return "", errors.New("incomplete or oversized upstream release asset")
	}
	sum := hex.EncodeToString(hash.Sum(nil))
	if expectedSHA != "" && sum != expectedSHA {
		return "", errors.New("upstream release asset failed SHA-256 verification")
	}
	return sum, nil
}
